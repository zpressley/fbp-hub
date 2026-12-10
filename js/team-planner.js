/* ════════════════════════════════════════════════════════════════════════
   FBP TEAM PLANNER — Core Logic
   Replaces Team Builder. Open planner: pick any team, add any real player,
   pick, or prospect from anywhere in the league (not just what that team
   currently owns), see the $ and draft-pick-tax impact live.
   ════════════════════════════════════════════════════════════════════════ */

// ── Canonical contract/tax tables (match kap.js / fbp-trade-bot exactly) ───
const KEEPER_SALARIES = {
    'TC-R': 5, 'TC-BC-1': 5, 'TC-BC-2': 5,
    'TC-1': 15, 'TC-2': 25,
    'VC-1': 35, 'VC-2': 55,
    'FC-1': 85, 'FC-2+': 125
};
const IL_DISCOUNTS = { TC: 10, VC: 15, FC: 35 };
const RAT_REDUCTION = { 'FC-1': 'VC-2', 'FC-2+': 'VC-2', 'VC-2': 'VC-1', 'VC-1': null };
const TAX_BRACKETS = [
    { min: 421, max: 435, rounds: [4, 5, 6, 7, 8] },
    { min: 401, max: 420, rounds: [5, 6, 7] },
    { min: 376, max: 400, rounds: [6, 7, 8] },
    { min: 351, max: 375, rounds: [7, 8, 9] },
    { min: 326, max: 350, rounds: [8, 9, 10] },
    { min: 0, max: 325, rounds: [] }
];
const BUYIN_COSTS = { 1: 55, 2: 35, 3: 10 };
const PROSPECT_COSTS = { DC: 5, PC: 10, BC: 20 };
const MAX_TAXABLE_SPEND = 435;
// Constitution Article 4 §04.4: a Blue-Chip prospect who maintains Top 100 status on
// MLB Pipeline's rankings on November 1st retains BC status at the following PAD for
// free (no repurchase/reassignment cost). There's no live Pipeline feed wired in, so
// this is a manual per-prospect flag (see toggleProspectTop100 / prospectCost below).
const BRACKET_ALLOTMENTS = {
    // PAD base is set by *last* year's finish bracket (Art. 1 §02.1.1); KAP is a flat
    // $375 for everyone. Only Consolation and Elimination carry a seasonal-finish WB
    // bonus on top of the base -- Consolation's bonus lands in KAP, Elimination's in
    // PAD, and Championship gets no WB bonus at all (its reward is Champions Purse
    // cash + draft position instead). See Art. 1 §02.3 and Art. 6 §02-04.
    championship: { padBase: 100, kapBase: 375, padBonus: [], kapBonus: [] },
    consolation: { padBase: 120, kapBase: 375, padBonus: [], kapBonus: [{ label: 'Runner-up', amt: 25 }, { label: 'Bracket champion', amt: 50 }] },
    elimination: { padBase: 140, kapBase: 375, padBonus: [{ label: 'Runner-up', amt: 10 }, { label: 'Top team', amt: 20 }], kapBonus: [] }
};
// Next year's keeper draft hasn't happened yet, so there's no real pick-order/ownership
// file to read (data/draft_order_2026.json is *last* year's already-executed draft, built
// from the prior season's final standings — see docs/TRADE_PLANNER_PLAN.md). Until that
// exists for next season, every team defaults to one natural pick per round; use "Add pick"
// / the drop (×) control to model a hypothetical trade. 29 = deepest round currently used
// league-wide in the keeper draft.
const KEEPER_DRAFT_ROUNDS = 29;

// ── State ────────────────────────────────────────────────────────────────
let TP_STATE = {
    team: null,
    mode: 'kap', // 'kap' | 'pad'
    keepers: [],    // {upid,name,pos,team,contract,il,rat,dropped,added,fromTeam}
    prospects: [],  // {upid,name,pos,team,tier,dropped,added,fromTeam}
    picks: [],      // {round,originalOwner,currentOwner,buyinRequired,buyinCost,buyinChecked,dropped,added}
    wbAdjust: 0,
    dcSlots: 0,
    bcSlots: 0,
    projectedBracket: null, // 'championship' | 'consolation' | 'elimination' | null -- next season's projected finish, for the PAD/KAP potential-allotment preview
    picker: { kind: null, selected: new Set() } // kind: 'keeper' | 'prospect' | 'pick'
};

// ── Contract normalization (data has mixed "TC 1" / "TC-1" / "FC 2" forms) ─
function normalizeContract(raw) {
    if (!raw) return null;
    let s = String(raw).trim().toUpperCase().replace(/\s+/g, '-').replace(/-+/g, '-');
    if (s === 'FC-2') s = 'FC-2+';
    if (KEEPER_SALARIES[s] !== undefined) return s;
    return null;
}

function prospectTierFor(p) {
    const ct = String(p.contract_type || '').toLowerCase();
    if (ct.includes('blue') && ct.includes('chip')) return 'BC';
    if (ct.includes('purchased')) return 'PC';
    if (ct.includes('development')) return 'DC';
    return 'DC';
}

// A BC prospect flagged as Top 100 (Nov 1) retains BC for free next PAD -- see the
// BRACKET_ALLOTMENTS comment above for the constitution citation.
function prospectCost(p) {
    if (p.dropped) return 0;
    if (p.tier === 'BC' && p.top100) return 0;
    return PROSPECT_COSTS[p.tier] || 0;
}

function tierGroup(tier) { return tier.split('-')[0]; }
function effectiveTier(k) { return k.rat ? RAT_REDUCTION[k.contract] : k.contract; }

function playerCost(k) {
    if (k.dropped) return 0;
    const t = effectiveTier(k);
    let cost = KEEPER_SALARIES[t] || 0;
    if (k.il) cost -= IL_DISCOUNTS[tierGroup(k.contract)] || 0;
    return Math.max(0, cost);
}

function canILTag(k) {
    if (k.dropped) return false;
    if (k.contract === 'TC-R' || k.contract.startsWith('TC-BC')) return false;
    return true;
}

function canRaT(k) {
    if (k.dropped) return false;
    if (k.rat) return true;
    const target = RAT_REDUCTION[k.contract];
    return target !== undefined && target !== null;
}

function getBracket(spend) {
    for (const b of TAX_BRACKETS) { if (spend >= b.min && spend <= b.max) return b; }
    return { min: 0, max: 325, rounds: [] };
}

function badgeClass(tier) {
    if (!tier) return 'ct-tc';
    if (tier.startsWith('TC-BC')) return 'ct-bc';
    if (tier.startsWith('TC')) return 'ct-tc';
    if (tier.startsWith('VC')) return 'ct-vc';
    if (tier.startsWith('FC')) return 'ct-fc';
    if (tier === 'BC') return 'ct-bc';
    if (tier === 'PC') return 'ct-pc';
    if (tier === 'DC') return 'ct-dc';
    return 'ct-tc';
}

// ── Data loading ─────────────────────────────────────────────────────────
function waitForHubReady() {
    if (window.FBPHub?.cache?.lastUpdate) return Promise.resolve();
    return new Promise((resolve) => {
        if (window.FBPHub?.on) FBPHub.on('ready', resolve);
        else resolve();
    });
}

function getTeamName(abbr) {
    const meta = FBPHub.data.managers?.teams?.[abbr];
    return meta?.name || abbr;
}

function getTeamOptions() {
    const teams = FBPHub.data.managers?.teams || {};
    return Object.keys(teams).sort().map(abbr => ({ abbr, name: teams[abbr].name || abbr }));
}

function getWizbucksBalance(abbr) {
    const wiz = FBPHub.data.wizbucks || {};
    const name = getTeamName(abbr);
    if (Object.prototype.hasOwnProperty.call(wiz, name)) return wiz[name];
    if (Object.prototype.hasOwnProperty.call(wiz, abbr)) return wiz[abbr];
    return 0;
}

function getPadAllotment(abbr) {
    const meta = FBPHub.data.managers?.teams?.[abbr];
    const alloc = meta?.wizbucks?.['2026']?.allotments?.PAD;
    return alloc ? { total: alloc.total, base: alloc.base, bonus: alloc.bonus, bracket: meta.wizbucks['2026'].meta?.finishBracket } : null;
}

async function loadTeamPlan(abbr) {
    TP_STATE.team = abbr;
    TP_STATE.keepers = [];
    TP_STATE.prospects = [];

    const players = FBPHub.data.players || [];
    const teamName = getTeamName(abbr);
    const teamPlayers = players.filter(p => p.FBP_Team === abbr || p.manager === abbr || p.manager === teamName);

    teamPlayers.forEach(p => {
        if (p.player_type === 'MLB') {
            const contract = normalizeContract(p.years_simple);
            if (!contract) return;
            TP_STATE.keepers.push({
                upid: String(p.upid || ''), name: p.name, pos: p.position || '?', team: p.team || '',
                contract, il: false, rat: false, dropped: false, added: false, fromTeam: null
            });
        } else if (p.player_type === 'Farm') {
            TP_STATE.prospects.push({
                upid: String(p.upid || ''), name: p.name, pos: p.position || '?', team: p.team || '',
                tier: prospectTierFor(p), dropped: false, added: false, fromTeam: null, top100: false
            });
        }
    });

    TP_STATE.keepers.sort((a, b) => (KEEPER_SALARIES[b.contract] || 0) - (KEEPER_SALARIES[a.contract] || 0));

    // Next year's picks: no real trade ledger exists yet (see KEEPER_DRAFT_ROUNDS above),
    // so default every team to one natural pick per round. Model a trade by dropping one
    // of these (×) and/or adding a hypothetical incoming one via the picker.
    TP_STATE.picks = [];
    for (let r = 1; r <= KEEPER_DRAFT_ROUNDS; r++) {
        TP_STATE.picks.push({
            round: r, originalOwner: abbr, currentOwner: abbr,
            buyinRequired: !!BUYIN_COSTS[r], buyinCost: BUYIN_COSTS[r] || 0,
            buyinChecked: false, dropped: false, added: false
        });
    }
}

// ── Rendering ────────────────────────────────────────────────────────────
function renderAll() {
    renderKeepers();
    renderProspects();
    renderPicks();
    renderSummary();
    renderPad();
    renderWbProjection();
}

function keeperRowHtml(k) {
    const eff = effectiveTier(k);
    const il = canILTag(k), rat = canRaT(k);
    return `<tr class="${k.dropped ? 'dropped' : ''}${k.added ? ' added' : ''}">
        <td><span class="td-pos">${k.pos}</span></td>
        <td class="td-name">${playerLinkHTML(k)}${k.added ? ' <span class="badge b-new">NEW</span>' : ''}
            ${k.fromTeam ? `<span class="from-tag">via ${k.fromTeam}</span>` : ''}</td>
        <td>${k.team || ''}</td>
        <td><span class="badge ${badgeClass(eff)}">${eff}</span>${k.rat ? ' <span class="badge rat-mark">RaT</span>' : ''}</td>
        <td class="cost">$${playerCost(k)}</td>
        <td class="c"><button class="tool-btn ${k.il ? 'on' : ''}" ${il ? '' : 'disabled'} onclick="toggleIL('${k.upid}')" title="IL Tag">IL</button></td>
        <td class="c"><button class="tool-btn ${k.rat ? 'on rat' : ''}" ${rat ? '' : 'disabled'} onclick="toggleRat('${k.upid}')" title="Reduce a Tier">RaT</button></td>
        <td class="c">${k.dropped
            ? `<span class="link-x" onclick="toggleDrop('${k.upid}')" title="Undo"><i class="fas fa-rotate-left"></i></span>`
            : `<span class="link-x" onclick="toggleDrop('${k.upid}')" title="Drop"><i class="fas fa-xmark"></i></span>`}</td>
    </tr>`;
}
function keeperCardHtml(k) {
    const eff = effectiveTier(k);
    const il = canILTag(k), rat = canRaT(k);
    return `<div class="crow ${k.dropped ? 'dropped' : ''}${k.added ? ' added' : ''}">
        <div class="crow-main">
            <div class="crow-name">${playerLinkHTML(k)}${k.added ? ' <span class="badge b-new">NEW</span>' : ''}</div>
            <div class="crow-meta">
                <span class="crow-pos">${k.pos}</span>
                <span class="badge ${badgeClass(eff)}">${eff}</span>${k.rat ? ' <span class="badge rat-mark">RaT</span>' : ''}
                <span class="crow-team">${k.team || ''}${k.fromTeam ? ' · via ' + k.fromTeam : ''}</span>
            </div>
        </div>
        <span class="crow-cost">$${playerCost(k)}</span>
        <div class="crow-tools">
            <button class="mini-tool ${k.il ? 'on' : ''}" ${il ? '' : 'disabled'} onclick="toggleIL('${k.upid}')" title="IL Tag" aria-pressed="${k.il ? 'true' : 'false'}">IL</button>
            <button class="mini-tool ${k.rat ? 'on rat' : ''}" ${rat ? '' : 'disabled'} onclick="toggleRat('${k.upid}')" title="Reduce a Tier" aria-pressed="${k.rat ? 'true' : 'false'}">RaT</button>
            <button class="mini-tool drop${k.dropped ? ' is-undo' : ''}" onclick="toggleDrop('${k.upid}')" aria-label="${k.dropped ? 'Undo drop' : 'Drop'}"><i class="fas fa-${k.dropped ? 'rotate-left' : 'xmark'}"></i></button>
        </div>
    </div>`;
}
function renderKeepers() {
    const tbody = document.getElementById('keeperBody');
    const cards = document.getElementById('keeperCards');
    if (!tbody && !cards) return;
    if (!TP_STATE.keepers.length) {
        if (tbody) tbody.innerHTML = `<tr class="empty-row"><td colspan="8">No keeper-contract players yet — select a team, or use "Add real player" to start building a plan from scratch.</td></tr>`;
        if (cards) cards.innerHTML = `<div class="empty-row">No keeper-contract players yet — select a team, or use "Add real player" to start.</div>`;
    } else {
        if (tbody) tbody.innerHTML = TP_STATE.keepers.map(keeperRowHtml).join('');
        if (cards) cards.innerHTML = TP_STATE.keepers.map(keeperCardHtml).join('');
    }
    const count = document.getElementById('keeperCount');
    if (count) count.textContent = TP_STATE.keepers.filter(k => !k.dropped).length;
}

function prospectRowHtml(p) {
    const isBC = p.tier === 'BC';
    const isFree = isBC && p.top100 && !p.dropped;
    const top100Btn = (isBC && !p.dropped)
        ? `<button class="tool-btn top100-btn ${p.top100 ? 'on' : ''}" onclick="toggleProspectTop100('${p.upid}')" title="MLB Pipeline Top 100 on Nov 1 — keeps Blue-Chip status free at next PAD">T100</button>`
        : '';
    return `<tr class="${p.dropped ? 'dropped' : ''}${p.added ? ' added' : ''}">
        <td><span class="td-pos">${p.pos}</span></td>
        <td class="td-name">${playerLinkHTML(p)}${p.added ? ' <span class="badge b-new">NEW</span>' : ''}
            ${p.fromTeam ? `<span class="from-tag">via ${p.fromTeam}</span>` : ''}</td>
        <td>${p.team || ''}</td>
        <td><span class="badge ${badgeClass(p.tier)}">${p.tier}</span>${isFree ? ' <span class="badge free-badge" title="Top 100 on Nov 1 — free keep">FREE KEEP</span>' : ''}</td>
        <td class="cost">${isFree ? '<span class="free-cost">FREE</span>' : '$' + prospectCost(p)}</td>
        <td class="c">${top100Btn}${p.dropped
            ? `<span class="link-x" onclick="toggleProspectDrop('${p.upid}')" title="Undo"><i class="fas fa-rotate-left"></i></span>`
            : `<span class="link-x" onclick="toggleProspectDrop('${p.upid}')" title="Drop"><i class="fas fa-xmark"></i></span>`}</td>
    </tr>`;
}
function prospectCardHtml(p) {
    const isBC = p.tier === 'BC';
    const isFree = isBC && p.top100 && !p.dropped;
    const top100Btn = (isBC && !p.dropped)
        ? `<button class="mini-tool top100 ${p.top100 ? 'on' : ''}" onclick="toggleProspectTop100('${p.upid}')" title="Top 100 on Nov 1 — free BC keep">T100</button>`
        : '';
    return `<div class="crow ${p.dropped ? 'dropped' : ''}${p.added ? ' added' : ''}">
        <div class="crow-main">
            <div class="crow-name">${playerLinkHTML(p)}${p.added ? ' <span class="badge b-new">NEW</span>' : ''}</div>
            <div class="crow-meta">
                <span class="crow-pos">${p.pos}</span>
                <span class="badge ${badgeClass(p.tier)}">${p.tier}</span>${isFree ? ' <span class="badge free-badge">FREE</span>' : ''}
                <span class="crow-team">${p.team || ''}${p.fromTeam ? ' · via ' + p.fromTeam : ''}</span>
            </div>
        </div>
        <span class="crow-cost">${isFree ? '<span class="free-cost">FREE</span>' : '$' + prospectCost(p)}</span>
        <div class="crow-tools">
            ${top100Btn}
            <button class="mini-tool drop${p.dropped ? ' is-undo' : ''}" onclick="toggleProspectDrop('${p.upid}')" aria-label="${p.dropped ? 'Undo drop' : 'Drop'}"><i class="fas fa-${p.dropped ? 'rotate-left' : 'xmark'}"></i></button>
        </div>
    </div>`;
}
function renderProspects() {
    const tbody = document.getElementById('prospectBody');
    const cards = document.getElementById('prospectCards');
    if (!tbody && !cards) return;
    if (!TP_STATE.prospects.length) {
        if (tbody) tbody.innerHTML = `<tr class="empty-row"><td colspan="6">No farm-system players yet.</td></tr>`;
        if (cards) cards.innerHTML = `<div class="empty-row">No farm-system players yet.</div>`;
    } else {
        if (tbody) tbody.innerHTML = TP_STATE.prospects.map(prospectRowHtml).join('');
        if (cards) cards.innerHTML = TP_STATE.prospects.map(prospectCardHtml).join('');
    }
    const count = document.getElementById('prospectCount');
    if (count) count.textContent = TP_STATE.prospects.filter(p => !p.dropped).length;
}

function renderPicks() {
    const grid = document.getElementById('picksGrid');
    if (!grid) return;
    if (!TP_STATE.picks.length) {
        grid.innerHTML = `<div class="empty-row">Select a team to see next year's projected picks.</div>`;
        return;
    }
    const bracket = getBracket(computeTaxable());
    const taxedCount = TP_STATE.picks.filter(p => !p.dropped && bracket.rounds.includes(p.round)).length;
    const activeCount = TP_STATE.picks.filter(p => !p.dropped).length;
    setText('picksSummaryBadge', `${activeCount}${taxedCount ? ' · ' + taxedCount + ' taxed' : ''}`);
    grid.innerHTML = TP_STATE.picks.map((pk, i) => {
        const taxed = !pk.dropped && bracket.rounds.includes(pk.round);
        let buyinHtml = '';
        if (!pk.dropped && pk.buyinRequired) {
            buyinHtml = `<label><input type="checkbox" ${pk.buyinChecked ? 'checked' : ''} onchange="togglePickBuyin(${i})"> Buy in ($${pk.buyinCost})</label>`;
        }
        const fromLabel = pk.added ? `hypothetically via ${pk.originalOwner}` : 'your pick';
        return `<div class="pick-chip ${taxed ? 'taxed' : ''} ${pk.added ? 'new' : ''} ${pk.dropped ? 'dropped' : ''}">
            <div class="rd">RD${pk.round}</div>
            ${taxed ? '<div class="taxflag">TAXED</div>' : ''}
            <div class="from-tag">${pk.dropped ? 'traded away' : fromLabel}</div>
            ${buyinHtml}
            ${pk.added
                ? `<span class="link-x" onclick="removeAddedPick(${i})" title="Remove"><i class="fas fa-xmark"></i></span>`
                : (pk.dropped
                    ? `<span class="link-x" onclick="togglePickDrop(${i})" title="Undo"><i class="fas fa-rotate-left"></i></span>`
                    : `<span class="link-x" onclick="togglePickDrop(${i})" title="Model trading this away"><i class="fas fa-xmark"></i></span>`)}
        </div>`;
    }).join('');
}

function computeTaxable() {
    const salary = TP_STATE.keepers.reduce((s, k) => s + playerCost(k), 0);
    const buyin = TP_STATE.picks.reduce((s, pk) => s + ((!pk.dropped && pk.buyinRequired && pk.buyinChecked) ? pk.buyinCost : 0), 0);
    return salary + buyin;
}
function computeTaxFree() { return TP_STATE.keepers.filter(k => k.rat && !k.dropped).length * 75; }

function renderSummary() {
    const taxable = computeTaxable();
    const taxfree = computeTaxFree();
    const total = taxable + taxfree + TP_STATE.wbAdjust;
    setText('sumTaxable', '$' + taxable);
    setText('sumTaxfree', '$' + taxfree);
    setText('sumTotal', '$' + total);
    setText('wbAdjustDisplay', (TP_STATE.wbAdjust >= 0 ? '$' : '-$') + Math.abs(TP_STATE.wbAdjust));
    setText('wbAdjustBadge', (TP_STATE.wbAdjust >= 0 ? '$' : '-$') + Math.abs(TP_STATE.wbAdjust));

    const card = document.getElementById('bracketCard');
    const val = document.getElementById('sumBracket');
    if (card && val) {
        card.classList.remove('warn', 'danger', 'ok');
        if (taxable > MAX_TAXABLE_SPEND) {
            val.textContent = 'Over max ($435)';
            card.classList.add('danger');
        } else {
            const b = getBracket(taxable);
            if (!b.rounds.length) { val.textContent = 'None'; card.classList.add('ok'); }
            else { val.textContent = 'RD ' + b.rounds[0] + '–' + b.rounds[b.rounds.length - 1]; card.classList.add('warn'); }
        }
    }
    const wb = getWizbucksBalance(TP_STATE.team);
    setText('sumWbBalance', '$' + wb);
    renderPicks();
}

function renderPad() {
    const prospectSpend = TP_STATE.prospects.reduce((s, p) => s + prospectCost(p), 0);
    const slotSpend = TP_STATE.dcSlots * 5 + TP_STATE.bcSlots * 20;
    const total = prospectSpend + slotSpend;
    const balance = getWizbucksBalance(TP_STATE.team);
    const remaining = balance - total;
    const rollover = Math.min(30, Math.max(0, remaining));

    setText('dcSlotCount', TP_STATE.dcSlots);
    setText('bcSlotCount', TP_STATE.bcSlots);
    setText('slotsSummaryBadge', `DC ${TP_STATE.dcSlots} · BC ${TP_STATE.bcSlots}`);
    setText('padSpend', '$' + total);
    setText('padRemaining', '$' + remaining);
    setText('padRollover', '$' + rollover);
    setText('padBalance', '$' + balance);

    const alloc = getPadAllotment(TP_STATE.team);
    setText('padAllotmentNote', alloc ? `base $${alloc.base}${alloc.bonus ? ` +$${alloc.bonus} bonus` : ''} · ${alloc.bracket || ''} bracket` : '');

    const fill = document.getElementById('padBarFill');
    if (fill) {
        fill.style.width = Math.min(100, balance > 0 ? (total / balance) * 100 : 100) + '%';
        fill.classList.toggle('over', total > balance);
    }
    const status = document.getElementById('padStatus');
    if (status) {
        status.textContent = total > balance ? `Over budget by $${total - balance} — drop a prospect or slot to fit.` : 'Within budget.';
        status.classList.toggle('is-over', total > balance);
    }
}

function setText(id, text) { const el = document.getElementById(id); if (el) el.textContent = text; }

// ── Mutations: keepers ───────────────────────────────────────────────────
function toggleIL(upid) {
    const k = TP_STATE.keepers.find(x => x.upid === upid);
    if (!k || !canILTag(k)) return;
    const grp = tierGroup(k.contract);
    TP_STATE.keepers.forEach(x => { if (x.upid !== upid && tierGroup(x.contract) === grp) x.il = false; });
    k.il = !k.il;
    renderAll();
}
function toggleRat(upid) {
    const k = TP_STATE.keepers.find(x => x.upid === upid);
    if (!k || !canRaT(k)) return;
    k.rat = !k.rat;
    renderAll();
}
function toggleDrop(upid) {
    const k = TP_STATE.keepers.find(x => x.upid === upid);
    if (!k) return;
    if (k.added) { TP_STATE.keepers = TP_STATE.keepers.filter(x => x.upid !== upid); }
    else { k.dropped = !k.dropped; }
    renderAll();
}
function toggleProspectDrop(upid) {
    const p = TP_STATE.prospects.find(x => x.upid === upid);
    if (!p) return;
    if (p.added) { TP_STATE.prospects = TP_STATE.prospects.filter(x => x.upid !== upid); }
    else { p.dropped = !p.dropped; }
    renderAll();
}
function toggleProspectTop100(upid) {
    const p = TP_STATE.prospects.find(x => x.upid === upid);
    if (!p || p.tier !== 'BC' || p.dropped) return;
    p.top100 = !p.top100;
    renderAll();
}
function togglePickBuyin(i) { TP_STATE.picks[i].buyinChecked = !TP_STATE.picks[i].buyinChecked; renderAll(); }
function togglePickDrop(i) {
    const pk = TP_STATE.picks[i];
    if (!pk || pk.added) return;
    pk.dropped = !pk.dropped;
    if (pk.dropped) pk.buyinChecked = false;
    renderAll();
}
function removeAddedPick(i) { TP_STATE.picks.splice(i, 1); renderAll(); }

function adjustWB(delta) { TP_STATE.wbAdjust += delta; renderAll(); }
function adjustSlot(kind, delta) {
    if (kind === 'dc') TP_STATE.dcSlots = Math.max(0, Math.min(15, TP_STATE.dcSlots + delta));
    if (kind === 'bc') TP_STATE.bcSlots = Math.max(0, Math.min(2, TP_STATE.bcSlots + delta));
    renderPad();
}

// ── PAD/KAP potential-allotment preview (next season's finish is unknown until the
// playoffs resolve -- this just previews what each of the 3 finish brackets would be
// worth so a plan can be sanity-checked against a range of outcomes). Purely
// informational: it does NOT feed into wbAdjust or any of the live budget totals.
function setProjectedBracket(bracket) {
    TP_STATE.projectedBracket = TP_STATE.projectedBracket === bracket ? null : bracket;
    renderWbProjection();
}
function renderWbProjection() {
    const picker = document.getElementById('bracketPicker');
    if (picker) {
        picker.querySelectorAll('.bracket-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.bracket === TP_STATE.projectedBracket);
        });
    }
    const out = document.getElementById('wbProjectionResult');
    if (!out) return;
    const b = TP_STATE.projectedBracket && BRACKET_ALLOTMENTS[TP_STATE.projectedBracket];
    if (!b) {
        out.innerHTML = `<div class="hint">Pick a projected finish above to preview next year's potential PAD and KAP allotment.</div>`;
        return;
    }
    const bonusNote = (bonuses, currency) => bonuses.length
        ? bonuses.map(x => `+$${x.amt} ${currency} if ${x.label}`).join(' · ')
        : 'no seasonal WB bonus at this bracket';
    out.innerHTML = `
        <div class="proj-row"><span class="proj-lbl">PAD</span><span class="proj-amt">$${b.padBase}</span><span class="proj-note">${bonusNote(b.padBonus, 'PAD')}</span></div>
        <div class="proj-row"><span class="proj-lbl">KAP</span><span class="proj-amt">$${b.kapBase}</span><span class="proj-note">${bonusNote(b.kapBonus, 'KAP')}</span></div>
    `;
}

// ── Mobile-only accordion sections ────────────────────────────────────────
// Purely a DOM/UI concern (no data implications), so this just flips a class
// rather than touching TP_STATE — desktop CSS ignores the class entirely and
// always shows .acc-content, so this is a no-op above the mobile breakpoint.
function toggleAccSection(id) {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('open');
}

// Keeps the sticky mobile summary strip parked just below the site's own
// sticky/auto-hiding nav, mirroring the established kap.js/pad.js pattern
// (see css/kap.css .kap-sticky-bar) so it never overlaps or hides under it.
function setupStickySummary() {
    const bar = document.querySelector('.summary-bar');
    const nav = document.querySelector('.mobile-nav');
    if (!bar || !nav) return;

    const updateOffset = () => {
        const isNavHidden = nav.classList.contains('nav-hidden');
        const navHeight = isNavHidden ? 0 : (nav.getBoundingClientRect().height || 0);
        bar.style.top = `${navHeight + 8}px`;
    };
    updateOffset();

    const debouncedUpdate = typeof debounce === 'function' ? debounce(updateOffset, 75) : updateOffset;
    window.addEventListener('resize', debouncedUpdate);
    window.addEventListener('scroll', debouncedUpdate);

    if (typeof IntersectionObserver === 'function') {
        const observer = new IntersectionObserver(([entry]) => {
            bar.classList.toggle('is-stuck', !entry.isIntersecting);
        }, { threshold: [1] });
        observer.observe(bar);
    }
}

// ── Mode toggle ──────────────────────────────────────────────────────────
function setMode(mode) {
    TP_STATE.mode = mode;
    const tabKap = document.getElementById('modeTabKap');
    const tabPad = document.getElementById('modeTabPad');
    if (tabKap) tabKap.classList.toggle('active', mode === 'kap');
    if (tabPad) tabPad.classList.toggle('active', mode === 'pad');
    const kapSection = document.getElementById('kapModeSection');
    const padSection = document.getElementById('padModeSection');
    if (kapSection) kapSection.style.display = mode === 'kap' ? 'block' : 'none';
    if (padSection) padSection.style.display = mode === 'pad' ? 'block' : 'none';
    updateSavedMetaFromCache();
}

// ── Player / prospect picker (shared modal, filtered by type) ────────────
function openPlayerPicker(kind) {
    TP_STATE.picker = { kind, selected: new Set() };
    const title = document.getElementById('pickerTitle');
    if (title) title.textContent = kind === 'prospect' ? 'Add projected prospect' : 'Add real player';
    const teamFilter = document.getElementById('pickerTeamFilter');
    if (teamFilter) {
        teamFilter.innerHTML = '<option value="">All teams</option>' + getTeamOptions().map(t => `<option value="${t.abbr}">${t.name} (${t.abbr})</option>`).join('');
    }
    document.getElementById('pickerSearch').value = '';
    document.getElementById('playerPickerModal').classList.add('open');
    filterPlayerPicker();
}
function closePlayerPicker() {
    document.getElementById('playerPickerModal').classList.remove('open');
}
function filterPlayerPicker() {
    const kind = TP_STATE.picker.kind;
    const wantType = kind === 'prospect' ? 'Farm' : 'MLB';
    const q = (document.getElementById('pickerSearch').value || '').toLowerCase();
    const teamFilter = document.getElementById('pickerTeamFilter').value;
    const already = new Set((kind === 'prospect' ? TP_STATE.prospects : TP_STATE.keepers).map(x => x.upid));

    let results = (FBPHub.data.players || []).filter(p => p.player_type === wantType && !already.has(String(p.upid || '')));
    if (teamFilter) results = results.filter(p => p.FBP_Team === teamFilter);
    if (q) results = results.filter(p => String(p.name || '').toLowerCase().includes(q));
    results = results.slice(0, 40);

    const container = document.getElementById('pickerResults');
    if (!results.length) {
        container.innerHTML = '<div class="empty-row">No matches. Try a different search or team filter.</div>';
        return;
    }
    container.innerHTML = results.map(p => {
        const upid = String(p.upid || '');
        const tier = kind === 'prospect' ? prospectTierFor(p) : (normalizeContract(p.years_simple) || 'TC-1');
        const checked = TP_STATE.picker.selected.has(upid);
        return `<div class="picker-row" onclick="togglePickerSelect('${upid}')">
            <label>
                <input type="checkbox" ${checked ? 'checked' : ''} onclick="event.stopPropagation();togglePickerSelect('${upid}')">
                <span>${p.name} <span class="picker-meta">${p.position || ''} · ${p.team || 'FA'} · ${p.FBP_Team || 'unowned'}</span></span>
            </label>
            <span class="badge ${badgeClass(tier)}">${tier}</span>
        </div>`;
    }).join('');
}
function togglePickerSelect(upid) {
    if (TP_STATE.picker.selected.has(upid)) TP_STATE.picker.selected.delete(upid);
    else TP_STATE.picker.selected.add(upid);
    filterPlayerPicker();
}
function confirmPlayerPickerAdd() {
    const kind = TP_STATE.picker.kind;
    const players = FBPHub.data.players || [];
    let added = 0;
    TP_STATE.picker.selected.forEach(upid => {
        const p = players.find(x => String(x.upid) === upid);
        if (!p) return;
        if (kind === 'prospect') {
            TP_STATE.prospects.push({ upid, name: p.name, pos: p.position || '?', team: p.team || '', tier: prospectTierFor(p), dropped: false, added: true, fromTeam: p.FBP_Team || null, top100: false });
        } else {
            const contract = normalizeContract(p.years_simple) || 'TC-1';
            TP_STATE.keepers.push({ upid, name: p.name, pos: p.position || '?', team: p.team || '', contract, il: false, rat: false, dropped: false, added: true, fromTeam: p.FBP_Team || null });
        }
        added++;
    });
    closePlayerPicker();
    renderAll();
    showToast(added ? `Added ${added} ${kind === 'prospect' ? 'prospect' : 'player'}${added === 1 ? '' : 's'}` : 'Nothing selected', added ? 'success' : 'warning');
}

// ── Pick picker ──────────────────────────────────────────────────────────
function openPickPicker() {
    TP_STATE.picker = { kind: 'pick', selected: new Set() };
    const teamFilter = document.getElementById('pickPickerTeamFilter');
    const otherTeams = getTeamOptions().filter(t => t.abbr !== TP_STATE.team);
    if (teamFilter) teamFilter.innerHTML = '<option value="">All teams</option>' + otherTeams.map(t => `<option value="${t.abbr}">${t.name} (${t.abbr})</option>`).join('');
    const roundFilter = document.getElementById('pickPickerRoundFilter');
    if (roundFilter) roundFilter.innerHTML = '<option value="">All rounds</option>' + Array.from({ length: KEEPER_DRAFT_ROUNDS }, (_, i) => i + 1).map(r => `<option value="${r}">RD${r}</option>`).join('');
    document.getElementById('pickPickerModal').classList.add('open');
    filterPickPicker();
}
function closePickPicker() { document.getElementById('pickPickerModal').classList.remove('open'); }
function filterPickPicker() {
    // No real 2027 trade ledger exists yet — this models a *hypothetical* incoming pick
    // (some round, from some other team) purely for trade-evaluation purposes.
    const teamFilter = document.getElementById('pickPickerTeamFilter').value;
    const roundFilter = document.getElementById('pickPickerRoundFilter').value;
    const already = new Set(TP_STATE.picks.filter(p => p.added).map(p => p.round + ':' + p.originalOwner));
    const teams = getTeamOptions().filter(t => t.abbr !== TP_STATE.team && (!teamFilter || t.abbr === teamFilter));

    let results = [];
    for (let r = 1; r <= KEEPER_DRAFT_ROUNDS; r++) {
        if (roundFilter && String(r) !== roundFilter) continue;
        for (const t of teams) {
            const key = r + ':' + t.abbr;
            if (already.has(key)) continue;
            results.push({ round: r, team: t.abbr, teamName: t.name });
        }
    }
    results = results.slice(0, 60);

    const container = document.getElementById('pickPickerResults');
    if (!results.length) {
        container.innerHTML = '<div class="empty-row">No matching hypothetical picks.</div>';
        return;
    }
    container.innerHTML = results.map(r => {
        const key = r.round + ':' + r.team;
        const checked = TP_STATE.picker.selected.has(key);
        return `<div class="picker-row" onclick="togglePickPickerSelect('${key}')">
            <label>
                <input type="checkbox" ${checked ? 'checked' : ''} onclick="event.stopPropagation();togglePickPickerSelect('${key}')">
                <span>RD${r.round} <span class="picker-meta">hypothetically from ${r.teamName} (${r.team})</span></span>
            </label>
        </div>`;
    }).join('');
}
function togglePickPickerSelect(key) {
    if (TP_STATE.picker.selected.has(key)) TP_STATE.picker.selected.delete(key);
    else TP_STATE.picker.selected.add(key);
    filterPickPicker();
}
function confirmPickPickerAdd() {
    let added = 0;
    TP_STATE.picker.selected.forEach(key => {
        const [roundStr, fromTeam] = key.split(':');
        const round = Number(roundStr);
        if (!round || !fromTeam) return;
        TP_STATE.picks.push({
            round, originalOwner: fromTeam, currentOwner: TP_STATE.team,
            buyinRequired: !!BUYIN_COSTS[round], buyinCost: BUYIN_COSTS[round] || 0,
            buyinChecked: false, dropped: false, added: true
        });
        added++;
    });
    closePickPicker();
    renderAll();
    showToast(added ? `Added ${added} hypothetical pick${added === 1 ? '' : 's'}` : 'Nothing selected', added ? 'success' : 'warning');
}

// ── Save / load plan ─────────────────────────────────────────────────────
function localPlanKey() { return `fbp_team_planner_${TP_STATE.team}_${TP_STATE.mode}`; }

function buildPlanPayload() {
    return {
        team: TP_STATE.team,
        mode: TP_STATE.mode,
        plan: {
            keepers_dropped: TP_STATE.keepers.filter(k => k.dropped).map(k => k.upid),
            keepers_added: TP_STATE.keepers.filter(k => k.added).map(k => k.upid),
            il_tags: TP_STATE.keepers.filter(k => k.il).map(k => k.upid),
            rat_applications: TP_STATE.keepers.filter(k => k.rat).map(k => k.upid),
            prospects_dropped: TP_STATE.prospects.filter(p => p.dropped).map(p => p.upid),
            prospects_added: TP_STATE.prospects.filter(p => p.added).map(p => p.upid),
            prospects_top100: TP_STATE.prospects.filter(p => p.tier === 'BC' && p.top100).map(p => p.upid),
            picks_added: TP_STATE.picks.filter(p => p.added).map(p => ({ round: p.round, fromTeam: p.originalOwner })),
            picks_dropped: TP_STATE.picks.filter(p => !p.added && p.dropped).map(p => p.round),
            wb_adjust: TP_STATE.wbAdjust,
            dc_slots: TP_STATE.dcSlots,
            bc_slots: TP_STATE.bcSlots,
            projected_bracket: TP_STATE.projectedBracket || null
        }
    };
}

function applyPlanState(plan) {
    if (!plan) return;
    const players = FBPHub.data.players || [];
    (plan.keepers_dropped || []).forEach(upid => { const k = TP_STATE.keepers.find(x => x.upid === upid); if (k) k.dropped = true; });
    (plan.il_tags || []).forEach(upid => { const k = TP_STATE.keepers.find(x => x.upid === upid); if (k && canILTag(k)) k.il = true; });
    (plan.rat_applications || []).forEach(upid => { const k = TP_STATE.keepers.find(x => x.upid === upid); if (k && canRaT(k)) k.rat = true; });
    (plan.prospects_dropped || []).forEach(upid => { const p = TP_STATE.prospects.find(x => x.upid === upid); if (p) p.dropped = true; });
    (plan.keepers_added || []).forEach(upid => {
        if (TP_STATE.keepers.some(k => k.upid === upid)) return;
        const p = players.find(x => String(x.upid) === upid);
        if (!p) return;
        const contract = normalizeContract(p.years_simple) || 'TC-1';
        TP_STATE.keepers.push({ upid, name: p.name, pos: p.position || '?', team: p.team || '', contract, il: false, rat: false, dropped: false, added: true, fromTeam: p.FBP_Team || null });
    });
    (plan.prospects_added || []).forEach(upid => {
        if (TP_STATE.prospects.some(x => x.upid === upid)) return;
        const p = players.find(x => String(x.upid) === upid);
        if (!p) return;
        TP_STATE.prospects.push({ upid, name: p.name, pos: p.position || '?', team: p.team || '', tier: prospectTierFor(p), dropped: false, added: true, fromTeam: p.FBP_Team || null, top100: false });
    });
    (plan.prospects_top100 || []).forEach(upid => { const p = TP_STATE.prospects.find(x => x.upid === upid); if (p && p.tier === 'BC') p.top100 = true; });
    (plan.picks_dropped || []).forEach(round => {
        const pk = TP_STATE.picks.find(p => !p.added && p.round === round);
        if (pk) pk.dropped = true;
    });
    (plan.picks_added || []).forEach(({ round, fromTeam }) => {
        if (!round || !fromTeam) return;
        if (TP_STATE.picks.some(p => p.added && p.round === round && p.originalOwner === fromTeam)) return;
        TP_STATE.picks.push({
            round, originalOwner: fromTeam, currentOwner: TP_STATE.team,
            buyinRequired: !!BUYIN_COSTS[round], buyinCost: BUYIN_COSTS[round] || 0,
            buyinChecked: false, dropped: false, added: true
        });
    });
    TP_STATE.wbAdjust = plan.wb_adjust || 0;
    TP_STATE.dcSlots = plan.dc_slots || 0;
    TP_STATE.bcSlots = plan.bc_slots || 0;
    TP_STATE.projectedBracket = plan.projected_bracket || null;
}

function updateSavedMeta(text) {
    setText('savedMetaTop', text);
    setText('savedMetaBottom', text);
}
function updateSavedMetaFromCache() {
    try {
        const raw = localStorage.getItem(localPlanKey());
        if (!raw) { updateSavedMeta('Not saved yet'); return; }
        const { savedAt } = JSON.parse(raw);
        updateSavedMeta(savedAt ? 'Last saved ' + new Date(savedAt).toLocaleString() : 'Not saved yet');
    } catch (e) { updateSavedMeta('Not saved yet'); }
}

async function savePlan() {
    if (!TP_STATE.team) { showToast('Select a team first', 'error'); return; }
    const payload = buildPlanPayload();
    const savedAt = Date.now();
    try { localStorage.setItem(localPlanKey(), JSON.stringify({ ...payload, savedAt })); } catch (e) {}

    const apiBase = window.FBPHub?.config?.apiBase;
    if (!apiBase) {
        updateSavedMeta('Saved on this device only (no save server configured)');
        showToast('Saved on this device', 'warning');
        return;
    }
    try {
        const res = await fetch(`${apiBase}/api/team-planner/save`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-API-Key': FBPHub.config.apiKey || '' },
            body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error('save failed: ' + res.status);
        updateSavedMeta('Last saved ' + new Date(savedAt).toLocaleString());
        showToast('Plan saved — available on any device', 'success');
    } catch (e) {
        console.warn('Team Planner: save endpoint unavailable, kept local copy only', e);
        updateSavedMeta('Saved on this device only (could not reach save server)');
        showToast('Saved on this device (sync unavailable)', 'warning');
    }
}

async function loadSavedPlan() {
    const apiBase = window.FBPHub?.config?.apiBase;
    let saved = null;
    if (apiBase && TP_STATE.team) {
        try {
            const res = await fetch(`${apiBase}/api/team-planner/${TP_STATE.team}`, { headers: { 'X-API-Key': FBPHub.config.apiKey || '' } });
            if (res.ok) {
                const data = await res.json();
                saved = data?.[TP_STATE.mode] || null;
            }
        } catch (e) { console.warn('Team Planner: could not reach save server, checking local copy', e); }
    }
    if (!saved) {
        try { const raw = localStorage.getItem(localPlanKey()); if (raw) saved = JSON.parse(raw); } catch (e) {}
    }
    if (saved?.plan) applyPlanState(saved.plan);
    updateSavedMeta(saved?.savedAt ? 'Last saved ' + new Date(saved.savedAt).toLocaleString() : 'Not saved yet');
}

// ── Toast ────────────────────────────────────────────────────────────────
function showToast(msg, type = 'success') {
    if (typeof window.showToast === 'function' && window.showToast !== showToast) { window.showToast(msg, type); return; }
    const t = document.getElementById('tpToast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'tp-toast show ' + type;
    clearTimeout(window._tpToastTimer);
    window._tpToastTimer = setTimeout(() => { t.classList.remove('show'); }, 3200);
}

// ── Team select / init ───────────────────────────────────────────────────
async function onTeamSelect(abbr) {
    if (!abbr) return;
    await loadTeamPlan(abbr);
    await loadSavedPlan();
    renderAll();
    const url = new URL(window.location.href);
    url.searchParams.set('team', abbr);
    window.history.replaceState({}, '', url);
}

function initTeamPlannerPage() {
    setupStickySummary();
    waitForHubReady().then(async () => {
        const teamSelect = document.getElementById('teamSelect');
        const params = new URLSearchParams(window.location.search);
        let defaultTeam = params.get('team');
        let loggedIn = false;
        if (typeof authManager !== 'undefined') {
            try { loggedIn = !!authManager.getTeam?.()?.abbreviation; } catch (e) {}
            if (!defaultTeam && loggedIn) {
                try { defaultTeam = authManager.getTeam().abbreviation; } catch (e) {}
            }
        }
        // The "no login required" note only makes sense to a visitor.
        const noLoginHint = document.getElementById('noLoginHint');
        if (noLoginHint) noLoginHint.hidden = loggedIn;

        if (teamSelect) {
            teamSelect.innerHTML = '<option value="">— Select Team —</option>' +
                getTeamOptions().map(t => `<option value="${t.abbr}">${t.name} (${t.abbr})</option>`).join('');
            teamSelect.addEventListener('change', (e) => onTeamSelect(e.target.value));
            if (defaultTeam) teamSelect.value = defaultTeam;
        }

        if (defaultTeam) {
            await onTeamSelect(defaultTeam);
        } else {
            renderAll();
        }
    });
}

window.initTeamPlannerPage = initTeamPlannerPage;
