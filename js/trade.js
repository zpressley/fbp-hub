/**
 * The trade desk (specs/05_trade_portal.md), on the league database through /api/league/trades.
 *
 * One screen, phones first: pick a team, tap what you give and what you get, review, send.
 * Every rule lives in the API; this page only shows what it says. `TradeCards` (the offer card
 * and the impact panel) is shared with the admin Trades tab.
 */
(function () {
    const esc = (v) => LeagueAPI.esc(v);
    const $ = (id) => document.getElementById(id);
    const OPEN = ['pending', 'accepted'];
    const TABS = [['build', 'Offer a trade'], ['inbox', 'Inbox'], ['sent', 'Sent'], ['history', 'History']];
    const ASSET_TABS = [['mlb', 'MLB'], ['prospects', 'Prospects'], ['picks', 'Picks'], ['wb', 'WizBucks']];

    const S = {
        data: null, me: null, tab: 'build', manual: false,
        left: null, others: [], items: [], drops: [], note: '',
        view: null, assetTabs: {}, searches: {}, asking: null,
        preview: null, previewError: null, review: false, counterOf: null,
        boxes: {}, focus: null, message: null, acceptDrops: {}, accepting: null, token: null,
    };

    // ------------------------------------------------------------------ small helpers

    const team = (abbr) => (S.data ? S.data.teams.find((t) => t.team === abbr) : null);
    const tradeTeams = () => (S.left ? [S.left, ...S.others] : []);
    const chip = (abbr) => `<span class="team-badge" style="${teamChipStyle(abbr)}">${esc(abbr)}</span>`;
    const isMe = (abbr) => abbr === S.me && !S.manual;
    const who = (abbr) => (isMe(abbr) ? 'You' : abbr);
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const attr = (value) => esc(JSON.stringify(value));

    function age(birth) {
        if (!birth) return null;
        const years = (Date.now() - new Date(birth).getTime()) / (365.25 * 24 * 3600 * 1000);
        return Number.isFinite(years) ? Math.floor(years) : null;
    }

    function itemKey(i) {
        if (i.kind === 'player') return `p:${i.upid}`;
        if (i.kind === 'pick') return `k:${i.draft_id}:${i.overall}`;
        return `w:${i.from_team}:${i.to_team}`;
    }

    function playerLine(p) {
        const bits = [p.positions, p.mlb_team];
        if (p.kind === 'prospect') {
            bits.push(p.prospect_type);
            if (p.top100_rank) bits.push(`#${p.top100_rank}`);
            if (p.level) bits.push(p.level);
            const a = age(p.birth_date);
            if (a) bits.push(`age ${a}`);
            if (p.eta) bits.push(`ETA ${p.eta}`);
        } else {
            bits.push((p.tier || '').replace('-', ' '));
            if (p.keeper_cost != null) bits.push(`$${p.keeper_cost} to keep`);
        }
        if (p.slot && p.slot !== 'active' && p.slot !== 'farm') bits.push(p.slot.toUpperCase());
        return bits.filter(Boolean).join(' · ');
    }

    function pickLine(k, owner) {
        const bits = [`Round ${k.round}, pick ${k.pick_in_round}`];
        if (k.original_team !== owner) bits.push(`via ${k.original_team}`);
        if (k.round <= 3) bits.push(k.bought_in ? 'bought in' : 'not bought in');
        return bits.join(' · ');
    }

    function itemLabel(i) {
        if (i.kind === 'wb') return `$${i.amount} WizBucks`;
        const t = team(i.from_team);
        if (i.kind === 'player') {
            const p = t && t.players.find((x) => x.upid === i.upid);
            return p ? p.name : (i.player_name || `Player ${i.upid}`);
        }
        const k = t && t.picks.find((x) => x.draft_id === i.draft_id && x.overall === i.overall);
        return k ? `Keeper pick ${k.label}` : `Keeper pick #${i.overall}`;
    }

    // ------------------------------------------------------------------ shared: impact panel and offer card

    function impactHTML(preview) {
        if (!preview || !preview.teams || preview.source === 'import') return '';
        const rows = preview.teams.map((t) => {
            if (!t.wb) return '';
            const lim = t.roster.limits || {};
            const over = (n, max) => (max != null && n > max ? ' class="over"' : '');
            const r = t.roster.after;
            const tied = t.wb.tied_up ? ` · $${t.wb.tied_up} in other offers` : '';
            const picks = (t.picks || []).map((k) => {
                const short = Object.entries(k.bought_in || {}).filter(([, ok]) => !ok).map(([abbr]) => abbr);
                const note = short.length ? ` (${short.join(', ')} not bought into round ${k.round})` : '';
                return `${k.direction === 'give' ? 'Gives' : 'Gets'} ${k.label}${note}`;
            });
            const drops = (t.drops || []).map((d) => d.name);
            const notes = [
                ...picks.map((p) => `<li>${esc(p)}</li>`),
                drops.length ? `<li>Drops ${esc(drops.join(', '))}</li>` : '',
            ].join('');        // what is over a limit is red in the row and spelled out in the list under the table
            const stat = (label, n, max) => `<span class="impact-stat">${label} <span${over(n, max)}>${n}/${max ?? '–'}</span></span>`;
            return `
                <li>
                    <span class="impact-team">${chip(t.team)}</span>
                    <span class="impact-line num">
                        <span class="impact-stat">WizBucks $${t.wb.now} → $${t.wb.after}${esc(tied)}</span>
                        ${stat('Active', r.active, lim.active_max)}
                        <span class="impact-stat">SP <span${over(r.sp, lim.sp_max_with_swing ?? lim.sp_max)}>${r.sp}/${lim.sp_max ?? '–'}</span></span>
                        ${stat('Pitchers', r.pitchers, lim.pitcher_max)}
                        ${stat('Batters', r.batters, lim.batter_max)}
                        <span class="impact-stat">PC/DC/BC ${t.prospects.PC}/${t.prospects.DC}/${t.prospects.BC}</span>
                    </span>
                    ${notes ? `<ul class="impact-notes">${notes}</ul>` : ''}
                </li>`;
        }).join('');
        return `
            <div class="impact">
                <h4>After the trade</h4>
                <ul class="impact-list">${rows}</ul>
            </div>`;
    }

    function issuesHTML(preview) {
        if (!preview) return '';
        const li = (i, cls) => `<li class="${cls}">${esc(i.message)}</li>`;
        const all = [...(preview.blocks || []).map((i) => li(i, 'over')), ...(preview.warnings || []).map((i) => li(i, 'warn'))];
        return all.length ? `<ul class="trade-issues">${all.join('')}</ul>` : '';
    }

    function trackerHTML(trade) {
        const steps = ['Sent', 'Accepted', 'Admin', 'Done'];
        const at = { pending: 0, accepted: 2, approved: 3 }[trade.status];
        if (at === undefined) {
            const why = trade.close_note ? `: ${esc(trade.close_note)}` : '';
            return `<p class="trade-tracker closed">${esc(trade.status.charAt(0).toUpperCase() + trade.status.slice(1))}${why}</p>`;
        }
        const waiting = trade.status === 'pending'
            ? Object.entries(trade.parties).filter(([, ts]) => !ts).map(([abbr]) => abbr) : [];
        const track = steps.map((s, n) => `<span class="${n <= at ? 'done' : ''}${n === at ? ' now' : ''}">${s}</span>`).join('<span class="sep">→</span>');
        return `<p class="trade-tracker">${track}${waiting.length ? `<span class="trade-waiting">Waiting on ${esc(waiting.join(', '))}</span>` : ''}</p>`;
    }

    /** One stored trade. `viewer` is a team in it (the lists read "You give / You get") or null (admin view). */
    function cardHTML(card, viewer, actions) {
        const t = card.trade;
        const lines = {};           // each team's "receives" lines, with the team that sent each one
        const seen = {};
        t.items.forEach((i) => {
            seen[i.to_team] = (seen[i.to_team] || 0) + 1;
            const text = (card.receives[i.to_team] || [])[seen[i.to_team] - 1] || itemLabel(i);
            (lines[i.to_team] = lines[i.to_team] || []).push({ text, from: i.from_team });
        });
        const list = (rows) => (rows && rows.length
            ? `<ul>${rows.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : '<p class="league-empty">Nothing</p>');
        let sides;
        const inIt = viewer && t.teams.includes(viewer);
        if (inIt) {
            const give = t.teams.filter((x) => x !== viewer).flatMap((x) => (lines[x] || []).filter((r) => r.from === viewer)
                .map((r) => (t.teams.length > 2 ? `${r.text} (to ${x})` : r.text)));
            const get = (lines[viewer] || []).map((r) => r.text);
            sides = `<div class="trade-side"><h4>You give</h4>${list(give)}</div><div class="trade-side"><h4>You get</h4>${list(get)}</div>`;
        } else {
            sides = t.teams.map((x) => `<div class="trade-side"><h4>${chip(x)} gets</h4>${list((lines[x] || []).map((r) => r.text))}</div>`).join('');
        }
        const drops = t.teams.map((x) => {
            const names = (t.drops || []).filter((d) => d.team === x).map((d) => d.player_name);
            return names.length ? `<li>${esc(x === viewer ? 'You drop' : `${x} drops`)} ${esc(names.join(', '))}</li>` : '';
        }).join('');
        const thread = (card.thread || []).map((c) => `
            <li class="${c.kind === 'system' ? 'system' : ''}">
                <span class="trade-by">${c.team_abbr ? esc(c.team_abbr) : 'League office'}</span>
                <span class="trade-said">${esc(c.body)}</span>
                <time>${esc(LeagueAPI.formatET(c.created_at))}</time>
            </li>`).join('');
        const others = t.teams.filter((x) => x !== viewer).map(chip).join(' ');
        const meta = [`Sent by ${t.created_by} ${LeagueAPI.formatET(t.created_at, false)}`];
        if (t.status === 'pending' && t.expires_at) meta.push(`expires ${LeagueAPI.formatET(t.expires_at, false)}`);
        if (t.countered_from) meta.push(`counter to ${t.countered_from}`);
        if (t.approved_by) meta.push(`approved by ${t.approved_by}`);
        return `
            <article class="trade-card" id="trade-${esc(t.trade_id)}">
                <header>
                    <h3>${inIt ? `With ${others}` : t.teams.map(chip).join(' ')} <span class="trade-id">${esc(t.trade_id)}</span></h3>
                    <p class="trade-meta">${esc(meta.join(' · '))}</p>
                </header>
                ${trackerHTML(t)}
                <div class="trade-sides">${sides}</div>
                ${drops ? `<ul class="trade-drops">${drops}</ul>` : ''}
                ${card.preview ? impactHTML(card.preview) + issuesHTML(card.preview) : ''}
                ${thread ? `<ul class="trade-thread">${thread}</ul>` : ''}
                ${actions || ''}
            </article>`;
    }

    window.TradeCards = { cardHTML, impactHTML, issuesHTML, chip };

    // ------------------------------------------------------------------ the builder

    function resetBuilder() {
        S.items = []; S.drops = []; S.note = ''; S.preview = null; S.previewError = null;
        S.review = false; S.counterOf = null; S.asking = null; S.searches = {}; S.others = [];
        S.view = S.left;
    }

    function toggle(i) {
        const at = S.items.findIndex((x) => itemKey(x) === itemKey(i));
        if (at >= 0) S.items.splice(at, 1);
        else S.items.push(i);
        // A simple swap in as few taps as it takes: once you have picked what you want and are giving
        // nothing yet, the list turns to your own side.
        const giving = S.items.some((x) => x.from_team === S.left);
        if (at < 0 && !S.manual && S.others.length === 1 && i.to_team === S.left && !giving) S.view = S.left;
        S.drops = S.drops.filter((d) => !S.items.some((x) => x.kind === 'player' && x.upid === d.upid));
        S.asking = null;
        refreshPreview();
    }

    /** Tap an asset: with two teams it goes to the other one, with three the row asks which. */
    function tap(base) {
        const existing = S.items.find((x) => itemKey(x) === itemKey(base));
        if (existing) return toggle(existing);
        const targets = tradeTeams().filter((x) => x !== base.from_team);
        if (targets.length === 1) return toggle({ ...base, to_team: targets[0] });
        S.asking = S.asking === itemKey(base) ? null : itemKey(base);
        return render();
    }

    function setWB(from, to, amount) {
        S.items = S.items.filter((x) => !(x.kind === 'wb' && x.from_team === from && x.to_team === to));
        if (amount > 0) S.items.push({ kind: 'wb', amount, from_team: from, to_team: to });
        refreshPreview();
    }

    function offerBody() {
        const body = { teams: tradeTeams(), items: S.items, note: S.note || null, season: S.data.season };
        if (S.manual) body.team_drops = S.drops;
        else body.drops = S.drops.filter((d) => d.team === S.left).map((d) => d.upid);
        return body;
    }

    let previewTimer = null;
    function refreshPreview() {
        render();
        clearTimeout(previewTimer);
        if (!S.items.length || !S.others.length) { S.preview = null; S.previewError = null; return; }
        previewTimer = setTimeout(async () => {
            const sent = JSON.stringify(offerBody());
            let out = null;
            let error = null;
            try { out = await LeagueAPI.post('/trades/preview', offerBody()); } catch (err) { error = err.message; }
            if (sent !== JSON.stringify(offerBody())) return;      // the offer changed while this was in the air
            S.preview = out; S.previewError = error;
            render();
        }, 250);
    }

    function assetRows(abbr) {
        const t = team(abbr);
        const q = (S.searches[abbr] || '').trim().toLowerCase();
        const tab = S.assetTabs[abbr] || 'mlb';
        const match = (text) => !q || text.toLowerCase().includes(q);
        const targets = tradeTeams().filter((x) => x !== abbr);
        const row = (base, title, sub) => {
            const key = itemKey(base);
            const on = S.items.find((x) => itemKey(x) === key);
            const ask = S.asking === key ? `<div class="asset-ask">Who gets it? ${targets
                .map((x) => `<button type="button" class="league-btn" data-send="${attr({ ...base, to_team: x })}">${esc(x)}</button>`).join('')}</div>` : '';
            return `<li><button type="button" class="asset${on ? ' picked' : ''}" aria-pressed="${on ? 'true' : 'false'}" data-tap="${attr(base)}">
                        <span class="asset-name">${esc(title)}</span>
                        <span class="asset-sub">${esc(sub)}</span>
                        ${on ? `<span class="asset-to">${targets.length > 1 ? `to ${esc(on.to_team)}` : 'In the trade'}</span>` : ''}
                    </button>${ask}</li>`;
        };
        if (tab === 'wb') {
            const free = t.wb - t.wb_tied_up;
            const step = S.data.wb_step;
            return `<p class="asset-note">${esc(who(abbr))} ${isMe(abbr) ? 'have' : 'has'} <span class="num">$${t.wb}</span>${t.wb_tied_up ? `, with $${t.wb_tied_up} promised in other offers` : ''}.</p>
                ${targets.map((to) => {
                    const cur = (S.items.find((x) => x.kind === 'wb' && x.from_team === abbr && x.to_team === to) || {}).amount || 0;
                    return `<div class="wb-stepper">
                        <span class="wb-to">To ${chip(to)}</span>
                        <button type="button" class="league-btn" data-wb="${attr([abbr, to, Math.max(0, cur - step)])}" aria-label="$${step} less" ${cur ? '' : 'disabled'}>−</button>
                        <span class="slot" aria-live="polite">$${cur}</span>
                        <button type="button" class="league-btn" data-wb="${attr([abbr, to, cur + step])}" aria-label="$${step} more" ${cur + step > free ? 'disabled' : ''}>+</button>
                    </div>`;
                }).join('')}`;
        }
        let rows;
        if (tab === 'picks') {
            if (!S.data.windows.picks) return '<p class="league-empty">Draft picks can only be traded while the KAP window is open.</p>';
            rows = t.picks.filter((k) => match(k.label))
                .map((k) => row({ kind: 'pick', from_team: abbr, draft_id: k.draft_id, overall: k.overall }, k.label, pickLine(k, abbr)));
        } else {
            const kind = tab === 'mlb' ? 'keeper' : 'prospect';
            rows = t.players.filter((p) => p.kind === kind && match(`${p.name} ${p.positions || ''} ${p.mlb_team || ''}`))
                .map((p) => row({ kind: 'player', from_team: abbr, upid: p.upid }, p.name, playerLine(p)));
        }
        return rows.length ? `<ul class="asset-list">${rows.join('')}</ul>` : `<p class="league-empty">${q ? 'No match.' : 'Nothing here.'}</p>`;
    }

    function summaryHTML() {
        const give = S.items.filter((i) => i.from_team === S.left).length;
        const get = S.items.filter((i) => i.to_team === S.left).length;
        const block = S.previewError || (S.preview && S.preview.blocks[0] && S.preview.blocks[0].message);
        const counts = S.manual ? plural(S.items.length, 'item') : `You give ${give} · You get ${get}`;
        return `<div class="trade-summary${block ? ' blocked' : ''}" role="status">
                <span class="trade-summary-text">${esc(counts)}${block ? `<span class="trade-summary-why">${esc(block)}</span>` : ''}</span>
                <button type="button" class="league-btn" id="tradeReview" ${S.items.length ? '' : 'disabled'}>Review</button>
            </div>`;
    }

    function builderHTML() {
        const d = S.data;
        const others = d.teams.filter((t) => t.team !== S.left);
        const chipBtn = (t, on, key) => `<button type="button" class="team-chip${on ? ' on' : ''}" aria-pressed="${on}" data-${key}="${esc(t.team)}" style="${on ? teamChipStyle(t.team) : ''}" title="${esc(t.name)}">${esc(t.team)}</button>`;
        const head = `
            ${S.counterOf ? `<p class="league-msg">Countering ${esc(S.counterOf)}. <button type="button" class="link-btn" id="tradeCancelCounter">Start a new offer instead</button></p>` : ''}
            ${S.manual ? '<p class="league-msg">Entering a trade by hand. It is applied the moment you enter it, and it needs a note saying why.</p>' : ''}
            ${d.windows.trade ? '' : '<p class="league-msg error">The trade window is closed. You can look around, but an offer can\'t be sent until it opens.</p>'}
            ${S.manual ? `<p class="trade-step">First team</p><div class="team-chips">${d.teams.map((t) => chipBtn(t, t.team === S.left, 'left')).join('')}</div>` : ''}
            <p class="trade-step">${S.manual ? 'Trading with' : 'Trade with'}</p>
            <div class="team-chips">${others.map((t) => chipBtn(t, S.others.includes(t.team), 'other')).join('')}</div>
            ${S.others.length === 1 ? '<p class="trade-hint">Tap a second team to make it a three-team trade.</p>' : ''}`;
        if (!S.others.length) return `${head}<p class="league-empty">Pick the team you want to trade with.</p>`;

        const cols = tradeTeams();
        const label = (x) => {
            if (cols.length === 2 && !S.manual) return x === S.left ? 'You give' : 'You get';
            return `${who(x)} ${isMe(x) ? 'give' : 'gives'}`;
        };
        const count = (x) => {
            const n = S.items.filter((i) => i.from_team === x).length;
            return n ? ` ${slotHTML(n, 'slot-sm')}` : '';
        };
        // Phones show one team's list at a time behind this switch; wide screens show them side by side.
        const colTabs = cols.map((x) => `<button type="button" role="tab" aria-selected="${S.view === x}" class="${S.view === x ? 'on' : ''}" data-view="${esc(x)}">${esc(label(x))}${count(x)}</button>`).join('');
        const column = (x) => {
            const tab = S.assetTabs[x] || 'mlb';
            const assetTabs = ASSET_TABS.map(([id, name]) => `<button type="button" role="tab" aria-selected="${tab === id}" class="${tab === id ? 'on' : ''}" data-asset="${id}" data-team="${esc(x)}">${name}</button>`).join('');
            return `<div class="trade-column${S.view === x ? ' on' : ''}">
                <h3 class="trade-col-title">${esc(label(x))}${count(x)} <span class="trade-col-team">${chip(x)}</span></h3>
                <div class="asset-tabs" role="tablist">${assetTabs}</div>
                ${tab === 'wb' ? '' : `<input type="search" class="league-input asset-search" data-search="${esc(x)}" placeholder="Search ${esc(x)}" value="${esc(S.searches[x] || '')}" aria-label="Search ${esc(x)}">`}
                <div data-rows="${esc(x)}">${assetRows(x)}</div>
            </div>`;
        };
        return `${head}
            <div class="trade-viewtabs" role="tablist">${colTabs}</div>
            <div class="trade-columns cols-${cols.length}">${cols.map(column).join('')}</div>
            ${summaryHTML()}`;
    }

    function dropPickerHTML(abbr, chosen) {
        const t = team(abbr);
        if (!t) return '';
        const traded = new Set(S.items.filter((i) => i.kind === 'player').map((i) => i.upid));
        const options = t.players.filter((p) => !traded.has(p.upid) && !chosen.includes(p.upid))
            .map((p) => `<option value="${esc(p.upid)}">${esc(p.name)} (${esc(playerLine(p))})</option>`).join('');
        const list = chosen.map((u) => {
            const p = t.players.find((x) => x.upid === u);
            return `<li>${esc(who(abbr))} ${isMe(abbr) ? 'drop' : 'drops'} ${esc(p ? p.name : u)} <button type="button" class="link-btn" data-undrop="${attr([abbr, u])}">Keep him</button></li>`;
        }).join('');
        return `<div class="drop-picker">
                <label>${isMe(abbr) ? 'Drop a player with this trade to make room' : `A player ${esc(abbr)} drops with this trade`}
                    <select class="league-input" data-drop="${esc(abbr)}"><option value="">Choose a player</option>${options}</select>
                </label>
                ${list ? `<ul class="trade-drops">${list}</ul>` : ''}
            </div>`;
    }

    function reviewHTML() {
        const cols = tradeTeams();
        const sides = cols.map((x) => {
            const gets = S.items.filter((i) => i.to_team === x).map((i) => `${itemLabel(i)}${cols.length > 2 ? ` (from ${i.from_team})` : ''}`);
            return `<div class="trade-side"><h4>${isMe(x) ? 'You get' : `${chip(x)} gets`}</h4>${gets.length
                ? `<ul>${gets.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>` : '<p class="league-empty">Nothing</p>'}</div>`;
        }).join('');
        const blocked = !!(S.previewError || !S.preview || S.preview.blocks.length);
        let verb = S.counterOf ? 'Send counter' : 'Send offer';
        if (S.manual) verb = 'Enter trade';
        let panel = '<p class="league-empty">Checking the rules…</p>';
        if (S.preview) panel = impactHTML(S.preview) + issuesHTML(S.preview);
        else if (S.previewError) panel = `<p class="league-msg error">${esc(S.previewError)}</p>`;
        return `
            <div class="trade-review">
                <h3>Review</h3>
                <div class="trade-sides">${sides}</div>
                ${panel}
                ${(S.manual ? cols : [S.left]).map((x) => dropPickerHTML(x, S.drops.filter((d) => d.team === x).map((d) => d.upid))).join('')}
                <label class="trade-note">${S.manual ? 'Why it is being entered by hand (required)' : 'Note to the other team (optional)'}
                    <textarea class="league-input" id="tradeNote" maxlength="500" rows="2">${esc(S.note)}</textarea>
                </label>
                <div class="trade-actions">
                    <button type="button" class="league-btn" id="tradeSend" ${blocked ? 'disabled' : ''}>${verb}</button>
                    <button type="button" class="link-btn" id="tradeBack">Back to the offer</button>
                </div>
            </div>`;
    }

    // ------------------------------------------------------------------ inbox, sent, history

    function actionsHTML(card, box) {
        const t = card.trade;
        const id = esc(t.trade_id);
        const comment = `<form class="trade-comment" data-comment="${id}">
                <input class="league-input" name="body" maxlength="500" placeholder="Add a comment" aria-label="Comment on ${id}">
                <button class="league-btn" type="submit">Post</button>
            </form>`;
        if (!OPEN.includes(t.status)) return comment;
        let buttons = '';
        if (box === 'inbox' && t.status === 'pending' && !t.parties[S.me]) {
            if (S.accepting === t.trade_id) {
                buttons = `<p class="league-msg ok" role="status">Accepting in a few seconds. <button type="button" class="link-btn" data-undo="${id}">Undo</button></p>`;
            } else {
                const chosen = S.acceptDrops[t.trade_id] || [];
                const traded = new Set(t.items.filter((i) => i.kind === 'player').map((i) => i.upid));
                const mine = team(S.me);
                const options = mine.players.filter((p) => !traded.has(p.upid) && !chosen.includes(p.upid))
                    .map((p) => `<option value="${esc(p.upid)}">${esc(p.name)} (${esc(playerLine(p))})</option>`).join('');
                const list = chosen.map((u) => {
                    const p = mine.players.find((x) => x.upid === u);
                    return `<li>You drop ${esc(p ? p.name : u)} <button type="button" class="link-btn" data-acc-undrop="${attr([t.trade_id, u])}">Keep him</button></li>`;
                }).join('');
                buttons = `
                    <div class="drop-picker">
                        <label>Drop a player with this trade to make room
                            <select class="league-input" data-acc-drop="${id}"><option value="">Choose a player</option>${options}</select>
                        </label>
                        ${list ? `<ul class="trade-drops">${list}</ul>` : ''}
                    </div>
                    <div class="trade-actions">
                        <button type="button" class="league-btn" data-accept="${id}">Accept</button>
                        <button type="button" class="league-btn" data-counter="${id}">Counter</button>
                        <button type="button" class="league-btn danger" data-reject-open="${id}">Reject</button>
                    </div>
                    <form class="trade-reject" data-reject="${id}" hidden>
                        <input class="league-input" name="reason" maxlength="300" placeholder="Why? (required)" aria-label="Reason for rejecting" required>
                        <button class="league-btn danger" type="submit">Reject offer</button>
                    </form>`;
            }
        } else if (box === 'sent' && t.status === 'pending') {
            buttons = `<div class="trade-actions"><button type="button" class="league-btn danger" data-withdraw="${id}">Withdraw</button></div>`;
        }
        return buttons + comment;
    }

    function boxHTML(box) {
        const cards = S.boxes[box];
        if (!cards) return '<p class="league-empty">Loading…</p>';
        let focus = '';
        if (S.focus && box === 'inbox') {
            const f = S.focus.trade;
            focus = cardHTML(S.focus, f.teams.includes(S.me) ? S.me : null, actionsHTML(S.focus, f.created_by === S.me ? 'sent' : 'inbox'));
        }
        const shown = cards.filter((c) => !focus || c.trade.trade_id !== S.focus.trade.trade_id);
        const empty = { inbox: 'No offers are waiting on you.', sent: 'You have no offers out.', history: 'No trades yet.' }[box];
        if (!focus && !shown.length) return `<p class="league-empty">${empty}</p>`;
        return focus + shown.map((c) => cardHTML(c, S.me, actionsHTML(c, box))).join('');
    }

    // ------------------------------------------------------------------ render

    function boardHTML() {
        const mine = team(S.me);
        const needs = (S.boxes.inbox || []).filter((c) => c.trade.status === 'pending' && !c.trade.parties[S.me]).length;
        return scoreboardHTML([
            { label: 'WizBucks', plates: [`$${mine ? mine.wb : 0}`], href: 'wizbucks.html' },
            { label: 'Offers out', plates: [String((S.boxes.sent || []).length)], keys: [`of ${S.data.max_active_offers}`] },
            { label: 'Needs you', plates: [String(needs)] },
        ], { cls: 'trade-board', label: 'Your trade scoreboard' });
    }

    function render() {
        const host = $('tradeDesk');
        if (!host || !S.data) return;
        const typing = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.search : null;
        const tabs = S.manual ? '' : `<div class="trade-tabs" role="tablist">${TABS.map(([id, label]) => `<button type="button" role="tab" aria-selected="${S.tab === id}" class="${S.tab === id ? 'on' : ''}" data-tab="${id}">${label}</button>`).join('')}</div>`;
        let body = boxHTML(S.tab);
        if (S.tab === 'build') body = S.review ? reviewHTML() : builderHTML();
        host.innerHTML = `
            ${S.manual ? '' : boardHTML()}
            ${tabs}
            ${S.message ? `<p class="league-msg ${S.message.error ? 'error' : 'ok'}" role="status">${esc(S.message.text)}</p>` : ''}
            <section class="trade-body">${body}</section>`;
        const input = typing ? [...host.querySelectorAll('[data-search]')].find((el) => el.dataset.search === typing) : null;
        if (input) {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
        }
    }

    // ------------------------------------------------------------------ loading and actions

    async function loadBoxes() {
        const [inbox, sent, history] = await Promise.all(['inbox', 'sent', 'history'].map((b) => LeagueAPI.get(`/trades?box=${b}`)));
        S.boxes = { inbox: inbox.trades, sent: sent.trades, history: history.trades };
    }

    async function reload() {
        S.data = await LeagueAPI.get('/trades/builder');
        if (!S.manual) await loadBoxes();
        if (S.focus) {
            try { S.focus = await LeagueAPI.get(`/trades/${encodeURIComponent(S.focus.trade.trade_id)}`); } catch (err) { S.focus = null; }
        }
    }

    /** Do one thing, then show the desk as the server now has it, with what happened on top. */
    async function act(fn, done) {
        let message = { text: done, error: false };
        try { await fn(); } catch (err) { message = { text: err.message, error: true }; }
        try { await reload(); } catch (err) { /* keep what is on screen */ }
        S.message = message;
        render();
    }

    function startCounter(id) {
        const card = [...(S.boxes.inbox || []), S.focus].filter(Boolean).find((c) => c.trade.trade_id === id);
        if (!card) return;
        resetBuilder();
        S.others = card.trade.teams.filter((x) => x !== S.me);
        S.items = card.trade.items.map((i) => {
            const base = { kind: i.kind, from_team: i.from_team, to_team: i.to_team };
            if (i.kind === 'player') return { ...base, upid: i.upid };
            if (i.kind === 'pick') return { ...base, draft_id: i.draft_id, overall: i.overall };
            return { ...base, amount: i.amount };
        });
        S.counterOf = id; S.tab = 'build'; S.message = null;
        refreshPreview();
        window.scrollTo({ top: 0 });
    }

    function send() {
        const body = offerBody();
        if (S.manual) {
            if (!(S.note || '').trim()) {
                S.message = { text: 'A trade entered by hand needs a note saying why.', error: true };
                return render();
            }
            body.client_token = S.token;
            return act(async () => {
                await LeagueAPI.post('/trades/admin/manual', body);
                S.token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
                resetBuilder();
            }, 'Trade entered and applied.');
        }
        const path = S.counterOf ? `/trades/${encodeURIComponent(S.counterOf)}/counter` : '/trades';
        return act(async () => {
            await LeagueAPI.post(path, body);
            const wasCounter = !!S.counterOf;
            resetBuilder();
            S.tab = 'sent';
            S.focus = wasCounter ? null : S.focus;
        }, S.counterOf ? 'Counter sent.' : 'Offer sent.');
    }

    const acceptTimers = {};
    function accept(id) {
        S.accepting = id;
        S.message = null;
        render();
        acceptTimers[id] = setTimeout(() => {
            S.accepting = null;
            act(() => LeagueAPI.post(`/trades/${encodeURIComponent(id)}/accept`, { drops: S.acceptDrops[id] || [] }), 'Trade accepted.');
        }, 5000);
    }

    function onClick(event) {
        const el = event.target.closest('button');
        if (!el) return undefined;
        const d = el.dataset;
        if (d.tab) { S.tab = d.tab; S.message = null; S.review = false; return render(); }
        if (d.left) { S.left = d.left; resetBuilder(); return render(); }
        if (d.other) {
            if (S.others.includes(d.other)) S.others = S.others.filter((x) => x !== d.other);
            else if (S.others.length < 2) S.others.push(d.other);
            else S.others = [S.others[0], d.other];
            const inTrade = tradeTeams();
            S.items = S.items.filter((i) => inTrade.includes(i.from_team) && inTrade.includes(i.to_team));
            S.drops = S.drops.filter((x) => inTrade.includes(x.team));
            if (!inTrade.includes(S.view)) S.view = S.left;
            if (S.others.length === 1 && !S.items.length) S.view = S.others[0];      // start with what you want
            return refreshPreview();
        }
        if (d.view) { S.view = d.view; S.asking = null; return render(); }
        if (d.asset) { S.assetTabs[d.team] = d.asset; S.asking = null; return render(); }
        if (d.tap) return tap(JSON.parse(d.tap));
        if (d.send) return toggle(JSON.parse(d.send));
        if (d.wb) { const [from, to, amount] = JSON.parse(d.wb); return setWB(from, to, amount); }
        if (el.id === 'tradeReview') { S.review = true; S.message = null; render(); return window.scrollTo({ top: 0 }); }
        if (el.id === 'tradeBack') { S.review = false; return render(); }
        if (el.id === 'tradeSend') return send();
        if (el.id === 'tradeCancelCounter') { resetBuilder(); return render(); }
        if (d.undrop) {
            const [abbr, u] = JSON.parse(d.undrop);
            S.drops = S.drops.filter((x) => !(x.team === abbr && x.upid === u));
            return refreshPreview();
        }
        if (d.accept) return accept(d.accept);
        if (d.undo) { clearTimeout(acceptTimers[d.undo]); S.accepting = null; return render(); }
        if (d.counter) return startCounter(d.counter);
        if (d.rejectOpen) {
            const form = [...document.querySelectorAll('form.trade-reject')].find((f) => f.dataset.reject === d.rejectOpen);
            form.hidden = !form.hidden;
            if (!form.hidden) form.elements.reason.focus();
            return undefined;
        }
        if (d.withdraw) return act(() => LeagueAPI.post(`/trades/${encodeURIComponent(d.withdraw)}/withdraw`), 'Offer withdrawn.');
        if (d.accUndrop) {
            const [id, u] = JSON.parse(d.accUndrop);
            S.acceptDrops[id] = (S.acceptDrops[id] || []).filter((x) => x !== u);
            return render();
        }
        return undefined;
    }

    function onChange(event) {
        const el = event.target;
        if (el.dataset.drop && el.value) {
            S.drops.push({ team: el.dataset.drop, upid: el.value });
            refreshPreview();
        } else if (el.dataset.accDrop && el.value) {
            const id = el.dataset.accDrop;
            S.acceptDrops[id] = [...(S.acceptDrops[id] || []), el.value];
            render();
        }
    }

    function onInput(event) {
        const el = event.target;
        if (el.dataset.search) {
            S.searches[el.dataset.search] = el.value;
            el.parentElement.querySelector('[data-rows]').innerHTML = assetRows(el.dataset.search);
        } else if (event.target.id === 'tradeNote') {
            S.note = event.target.value;
        }
    }

    function onSubmit(event) {
        const form = event.target;
        if (form.dataset.comment) {
            event.preventDefault();
            const body = form.elements.body.value.trim();
            if (body) act(() => LeagueAPI.post(`/trades/${encodeURIComponent(form.dataset.comment)}/comment`, { body }), 'Comment posted.');
        } else if (form.dataset.reject) {
            event.preventDefault();
            act(() => LeagueAPI.post(`/trades/${encodeURIComponent(form.dataset.reject)}/reject`, { reason: form.elements.reason.value }), 'Offer rejected.');
        }
    }

    /** "Trade for" on a player card or roster leaves a note here with the player already chosen. */
    function applyPrefill() {
        let raw = null;
        try { raw = JSON.parse(localStorage.getItem('fbp_trade_prefill_v1') || 'null'); } catch (err) { raw = null; }
        localStorage.removeItem('fbp_trade_prefill_v1');
        if (!raw || !Array.isArray(raw.teams) || !raw.teams.includes(S.me)) return;
        S.others = raw.teams.filter((x) => x !== S.me && team(x)).slice(0, 2);
        const inTrade = tradeTeams();
        S.items = (raw.transfers || []).filter((x) => x.type === 'player' && inTrade.includes(x.from_team) && inTrade.includes(x.to_team))
            .map((x) => ({ kind: 'player', upid: String(x.upid), from_team: x.from_team, to_team: x.to_team }));
    }

    async function initTradePage() {
        const host = $('tradeDesk');
        if (!host) return;
        if (typeof authManager === 'undefined' || !authManager.isAuthenticated() || !authManager.getTeam()) {
            host.innerHTML = '<p class="league-empty">Log in to open the trade desk. <a href="login.html">Log in</a></p>';
            return;
        }
        const params = new URLSearchParams(location.search);
        S.manual = params.get('manual') === '1' && authManager.isAdmin();
        S.token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        host.innerHTML = '<p class="league-empty">Opening the trade desk…</p>';
        try {
            S.data = await LeagueAPI.get('/trades/builder');
            S.me = S.data.me; S.left = S.me; S.view = S.me;
            if (!S.manual) await loadBoxes();
        } catch (err) {
            host.innerHTML = err.status === 503
                ? '<p class="league-empty">The trade desk has not been switched on yet. See the <a href="season-dates.html">league calendar</a>.</p>'
                : `<p class="league-msg error">${esc(err.message)}</p>`;
            return;
        }
        const offer = params.get('offer');
        if (offer && !S.manual) {
            try {
                S.focus = await LeagueAPI.get(`/trades/${encodeURIComponent(offer)}`);
                S.tab = 'inbox';
            } catch (err) {
                S.message = { text: err.message, error: true };
            }
        } else if (!S.manual) {
            applyPrefill();
            const waiting = (S.boxes.inbox || []).some((c) => c.trade.status === 'pending' && !c.trade.parties[S.me]);
            if (!S.items.length && waiting) S.tab = 'inbox';
        }
        host.addEventListener('click', onClick);
        host.addEventListener('change', onChange);
        host.addEventListener('input', onInput);
        host.addEventListener('submit', onSubmit);
        if (S.items.length) refreshPreview(); else render();
    }

    window.initTradePage = initTradePage;
})();
