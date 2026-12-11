/* ════════════════════════════════════════════════════════════════════════
   FBP TEAM BUILDER — Core Logic
   ════════════════════════════════════════════════════════════════════════ */

// ── Contract definitions ──────────────────────────────────────────────────
const CONTRACT_DATA = {
  'TC R':    { cost:5,   tier:'TC', next:'TC 1',    ilDiscount:0,  ratEligible:false, ilEligible:false },
  'TC BC 1': { cost:5,   tier:'TC', next:'TC BC 2', ilDiscount:0,  ratEligible:false, ilEligible:false },
  'TC BC 2': { cost:5,   tier:'TC', next:'TC 1',    ilDiscount:0,  ratEligible:false, ilEligible:false },
  'TC 1':    { cost:15,  tier:'TC', next:'TC 2',    ilDiscount:10, ratEligible:false, ilEligible:true  },
  'TC 2':    { cost:25,  tier:'TC', next:'VC 1',    ilDiscount:10, ratEligible:false, ilEligible:true  },
  'VC 1':    { cost:35,  tier:'VC', next:'VC 2',    ilDiscount:15, ratEligible:true,  ilEligible:true  },
  'VC 2':    { cost:55,  tier:'VC', next:'FC 1',    ilDiscount:15, ratEligible:true,  ilEligible:true  },
  'FC 1':    { cost:85,  tier:'FC', next:'FC 2+',   ilDiscount:35, ratEligible:true,  ilEligible:true  },
  'FC 2+':   { cost:125, tier:'FC', next:'FC 2+',   ilDiscount:35, ratEligible:true,  ilEligible:true  },
};

// RaT reduces one full tier step (cannot go to TC)
const RAT_REDUCE = {
  'FC 2+': 'FC 1',
  'FC 1':  'VC 2',
  'VC 2':  'VC 1',
  'VC 1':  null,   // cannot reduce to TC
};

// The first season shown: the coming KAP. Contracts in combined_players.json
// are what a keeper costs at the next KAP, so column one is that season.
// Worked out from data/season_dates.json in init(); this guess (the next
// calendar year once October comes) covers a failed load.
let BASE_YEAR = (() => { const d = new Date(); return d.getMonth() >= 9 ? d.getFullYear() + 1 : d.getFullYear(); })();

/** The coming season from season_dates.json: its own year until KAP closes, then the next. */
async function resolveBaseYear() {
  try {
    const res = await fetch('./data/season_dates.json', { cache: 'no-store' });
    if (!res.ok) return;
    const sd = await res.json();
    const year = parseInt(sd.season_year, 10);
    if (!year) return;
    const end = sd.kap_end_date ? new Date(sd.kap_end_date + 'T23:59:59') : null;
    BASE_YEAR = (end && !isNaN(end) && Date.now() > end.getTime()) ? year + 1 : year;
  } catch (e) { /* keep the date-based guess */ }
}

/** Write the season years into the tabs, column heads and graduation pickers. */
function applySeasonLabels() {
  document.querySelectorAll('#seasonTabs .s-tab').forEach(t => { t.textContent = BASE_YEAR + parseInt(t.dataset.yr, 10); });
  document.querySelectorAll('[data-yr-label]').forEach(el => {
    el.textContent = `${BASE_YEAR + parseInt(el.dataset.yrLabel, 10)}${el.dataset.yrSuffix || ''}`;
  });
  ['keeperTotalCost', 'keeperTotal1', 'keeperTotal2', 'keeperTotal3'].forEach((id, i) => {
    document.getElementById(id)?.setAttribute('data-label', String(BASE_YEAR + i));
  });
  document.querySelectorAll('[data-grad-opt]').forEach(o => { o.textContent = gradOptionLabel(parseInt(o.dataset.gradOpt, 10)); });
}

function gradOptionLabel(offset) {
  if (offset === 0) return `${BASE_YEAR} (this season)`;
  if (offset === 3) return `${BASE_YEAR + 3} or later`;
  return String(BASE_YEAR + offset);
}

/**
 * The season offset a prospect graduates in, or Infinity when no graduation
 * year is set (he stays a prospect in every season shown). A prospect only
 * joins the keeper count, and KAP spend, once the manager picks a year.
 */
function gradOffset(p) {
  const g = parseInt(p.gradYear, 10);
  return Number.isNaN(g) ? Infinity : g;
}

function contractInfo(c) {
  return CONTRACT_DATA[c] || { cost:0, tier:'?', next:c, ilDiscount:0, ratEligible:false, ilEligible:false };
}

// Apply RaT N times, return effective contract for display (cost only, player still progresses normally)
function applyRaT(contract, ratCount) {
  let c = contract;
  for (let i = 0; i < ratCount; i++) {
    const reduced = RAT_REDUCE[c];
    if (!reduced) break;
    c = reduced;
  }
  return c;
}

// Advance contract one season (what it costs NEXT year if kept, after normal progression)
function advanceContract(contract) {
  return contractInfo(contract).next;
}

// Get contract N seasons in the future (baseline progression, no RaT in future years)
function futureContract(contract, yearsAhead) {
  let c = contract;
  for (let i = 0; i < yearsAhead; i++) c = advanceContract(c);
  return c;
}

// Effective cost this season (with IL and RaT applied)
function effectiveCost(contract, ilOn, ratCount) {
  const info = contractInfo(contract);
  if (!info) return 0;
  const ratContract = applyRaT(contract, ratCount);
  const ratCost = contractInfo(ratContract).cost;
  const ilDisc = (ilOn && info.ilEligible) ? info.ilDiscount : 0;
  return Math.max(0, ratCost - ilDisc);
}

// Contract tier CSS class
function tierClass(contract) {
  if (!contract) return 'ct-tc';
  if (contract.startsWith('FC')) return 'ct-fc';
  if (contract.startsWith('VC')) return 'ct-vc';
  if (contract === 'BC') return 'ct-bc';
  if (contract === 'PC') return 'ct-pc';
  if (contract === 'DC') return 'ct-dc';
  return 'ct-tc';
}

function costColorClass(contract) {
  if (!contract) return 'zero';
  if (contract.startsWith('FC')) return 'fc';
  if (contract.startsWith('VC')) return 'vc';
  if (contract.startsWith('TC')) return 'tc';
  return '';
}

// KAP tax bracket calculation
function getKAPTaxBrackets(taxableSpend) {
  const brackets = [
    { lo:421, hi:435, rounds:[4,5,6,7,8] },
    { lo:401, hi:420, rounds:[5,6,7] },
    { lo:376, hi:400, rounds:[6,7,8] },
    { lo:351, hi:375, rounds:[7,8,9] },
    { lo:326, hi:350, rounds:[8,9,10] },
  ];
  for (const b of brackets) {
    if (taxableSpend >= b.lo) return b.rounds;
  }
  return [];
}

// ── Prospect graduation logic ────────────────────────────────────────────
const PROSPECT_COSTS = { DC:5, PC:10, BC:20 };
const PROSPECT_RENEWAL = { DC:5, PC:10, BC:0 }; // BC free if top100

function prospectGradContract(padChoice) {
  // DC/PC grads → TC R; BC grads → TC BC 1
  return padChoice === 'BC' ? 'TC BC 1' : 'TC R';
}

function prospectAnnualCost(padChoice, isTop100, isDebutYear) {
  const base = PROSPECT_COSTS[padChoice] || 10;
  const debutExtra = (padChoice === 'DC' && isDebutYear) ? 10 : 0; // DC→PC costs $10 extra on debut
  return base + debutExtra;
}

// ── App State ─────────────────────────────────────────────────────────────
let state = {
  team: '',
  viewYear: 0,
  keepers: [],    // { id, name, pos, contract, il, ratCount, dropped, simulated }
  prospects: [],  // { id, name, pos, padChoice, isTop100, gradYear, dropped, simulated, isDebut }
  budget: {
    bracket: 'consolation',
    seasonRollover: 0,
    padRollover: 0,
    consolBonus: 0,
    elimBonus: 0,
    ratBudget: 0,
  }
};

let _id = 1;
function uid() { return _id++; }

// ── Budget computations ──────────────────────────────────────────────────
function getPADBudget(yearOffset = 0) {
  if (yearOffset > 0) {
    // Future years: assume consolation base, no extra bonuses (placeholder)
    return 120 + state.budget.seasonRollover;
  }
  const base = { championship:100, consolation:120, elimination:140 }[state.budget.bracket] || 120;
  return base + state.budget.seasonRollover + state.budget.elimBonus;
}

function getKAPBudget(yearOffset = 0) {
  if (yearOffset > 0) {
    return 375 + state.budget.seasonRollover;
  }
  return 375 + state.budget.seasonRollover + state.budget.padRollover + parseInt(state.budget.consolBonus || 0);
}

function getKAPTaxableSpend(yearOffset = 0) {
  // For projected years, assume same keepers progressed + no RaT
  const keepers = getActiveKeepers();
  let total = 0;
  keepers.forEach(k => {
    const contract = yearOffset === 0 ? k.contract : futureContract(k.contract, yearOffset);
    const cost = yearOffset === 0
      ? effectiveCost(k.contract, k.il, k.ratCount)
      : contractInfo(contract).cost;
    total += cost;
  });
  // Add prospect graduation costs for that year
  getActiveProspects().forEach(p => {
    if (parseInt(p.gradYear) === yearOffset) {
      // graduated prospect doesn't cost KAP in that year, costs TC R KAP next year
    }
    // Prospects that graduated before this year now cost keeper salary
    if (gradOffset(p) < yearOffset && gradOffset(p) >= 0) {
      const seasonsAfterGrad = yearOffset - gradOffset(p);
      const gradContract = prospectGradContract(p.padChoice);
      const contract = futureContract(gradContract, seasonsAfterGrad);
      total += contractInfo(contract).cost;
    }
  });
  // Add RaT cost as tax-free (subtract it back to get taxable only)
  // Taxable = keeper salaries + buy-ins (RaT is tax-free)
  return total;
}

function getActiveKeepers() { return state.keepers.filter(k => !k.dropped); }
function getActiveProspects() { return state.prospects.filter(p => !p.dropped); }

// KAP spend for a given year (taxable portion = salaries + buy-ins, RaT is separate)
function getKAPSpend(yearOffset = 0) {
  let salaries = 0;
  getActiveKeepers().forEach(k => {
    const contract = yearOffset === 0 ? k.contract : futureContract(k.contract, yearOffset);
    const cost = yearOffset === 0
      ? effectiveCost(k.contract, k.il, k.ratCount)
      : contractInfo(contract).cost;
    salaries += cost;
  });
  // Add graduated prospects' keeper costs for years after graduation
  getActiveProspects().forEach(p => {
    const grad = gradOffset(p);
    if (grad >= 0 && grad < yearOffset) {
      const seasonsAfterGrad = yearOffset - grad;
      const gradContract = prospectGradContract(p.padChoice);
      const c = futureContract(gradContract, seasonsAfterGrad);
      salaries += contractInfo(c).cost;
    }
  });
  const ratCost = yearOffset === 0 ? state.budget.ratBudget * 75 : 0;
  return salaries + ratCost;
}

function getPADSpend(yearOffset = 0) {
  let total = 0;
  getActiveProspects().forEach(p => {
    const base = PROSPECT_COSTS[p.padChoice] || 10;
    if (yearOffset === 0) {
      // Current year: pay PAD cost + any debut upgrade
      const debutExtra = (p.padChoice === 'DC' && p.isDebut) ? 10 : 0;
      total += base + debutExtra;
    } else {
      // Future years: renewal cost (BC free if top100, DC/PC renew at same cost)
      const grad = gradOffset(p);
      if (grad > yearOffset) {
        // Still a prospect
        if (p.padChoice === 'BC' && p.isTop100) {
          total += 0; // free renewal
        } else {
          total += base;
        }
      }
    }
  });
  return total;
}

// ── Render ────────────────────────────────────────────────────────────────
function render() {
  if (!state.team) {
    showEmpty('Choose a team', 'Pick a team above to see its keeper salaries, draft tax and prospects, season by season.');
    return;
  }
  hideEmpty();
  renderBudget();
  renderOverviewCards();
  renderKeepers();
  renderProspects();
  saveToLocal();
}

function renderBudget() {
  const yr = state.viewYear;
  const kapBudget = getKAPBudget(yr);
  const padBudget = getPADBudget(yr);
  const kapSpend = getKAPSpend(yr);
  const padSpend = getPADSpend(yr);
  const taxableSpend = kapSpend - (yr === 0 ? state.budget.ratBudget * 75 : 0);
  const taxRounds = getKAPTaxBrackets(taxableSpend);
  const kapLeft = kapBudget - kapSpend;

  document.getElementById('bKapBudget').textContent = `$${kapBudget}`;
  document.getElementById('bKapSub').textContent = yr === 0
    ? `$375 base${state.budget.padRollover > 0 ? ` +$${state.budget.padRollover} PAD roll` : ''}${state.budget.consolBonus > 0 ? ` +$${state.budget.consolBonus} bonus` : ''}${state.budget.seasonRollover > 0 ? ` +$${state.budget.seasonRollover} season roll` : ''}`
    : `projected ${BASE_YEAR + yr}`;

  document.getElementById('bKapSpent').textContent = `$${kapSpend}`;
  document.getElementById('bKapSpentSub').textContent = `${getActiveKeepers().length} keepers${yr === 0 && state.budget.ratBudget > 0 ? ` · $${state.budget.ratBudget * 75} RaT (tax-free)` : ''}`;

  const leftEl = document.getElementById('bKapLeft');
  leftEl.textContent = kapLeft < 0 ? `-$${-kapLeft}` : `$${kapLeft}`;
  leftEl.className = `slot${kapLeft < 0 ? ' is-over' : ''}`;
  const leftSubEl = document.getElementById('bKapLeftSub');
  leftSubEl.textContent = kapLeft < 0 ? 'over budget' : `up to $100 rolls to APA`;
  leftSubEl.classList.toggle('is-over', kapLeft < 0);

  document.getElementById('bPadBudget').textContent = `$${padBudget}`;
  const bracketLabels = { championship:'championship', consolation:'consolation', elimination:'elimination' };
  document.getElementById('bPadSub').textContent = yr === 0
    ? `${bracketLabels[state.budget.bracket]} bracket · $${padSpend} used`
    : `projected ${BASE_YEAR + yr}`;

  // Tax brackets
  const taxEl = document.getElementById('taxBrackets');
  const noneEl = document.getElementById('taxNoneMsg');
  if (taxRounds.length === 0) {
    taxEl.innerHTML = '';
    noneEl.style.display = 'inline';
  } else {
    noneEl.style.display = 'none';
    const allRounds = [4,5,6,7,8,9,10];
    taxEl.innerHTML = allRounds.map(r => {
      const hit = taxRounds.includes(r);
      return `<span class="tax-badge ${hit ? 'hit' : 'safe'}">RD ${r}</span>`;
    }).join('');
  }

  // Meters
  const maxKap = 435;
  const kapPct = Math.min(100, (taxableSpend / maxKap) * 100);
  const padPct = Math.min(100, (padSpend / padBudget) * 100);
  document.getElementById('mKapFill').style.width = kapPct + '%';
  document.getElementById('mKapFill').className = `meter-fill ${taxableSpend > maxKap ? 'over' : 'kap'}`;
  document.getElementById('mKapText').textContent = `$${taxableSpend} taxable / $${maxKap} max`;
  document.getElementById('mPadFill').style.width = padPct + '%';
  document.getElementById('mPadText').textContent = `$${padSpend} / $${padBudget}`;
}

function renderOverviewCards() {
  // Four seasons as a ruled table; tap a row to view that season.
  const el = document.getElementById('overviewCards');
  const rows = [0,1,2,3].map(yr => {
    const kap = getKAPSpend(yr);
    const pad = getPADSpend(yr);
    const budget = getKAPBudget(yr);
    const left = budget - kap;
    const taxable = kap - (yr === 0 ? state.budget.ratBudget * 75 : 0);
    const tax = getKAPTaxBrackets(taxable);
    // Under a keeper contract that season: every keeper (contracts run until
    // the player is let go) plus prospects set to graduate before it.
    const keeperCount = getActiveKeepers().length + getActiveProspects().filter(p => gradOffset(p) < yr).length;
    const isActive = yr === state.viewYear;
    const taxStr = tax.length ? `Rounds ${tax[0]}–${tax[tax.length - 1]}` : 'None';
    const taxCls = tax.length ? 'red' : 'green';
    return `<tr class="ov-row ${isActive ? 'active' : ''}" data-yr="${yr}" onclick="setViewYear(${yr})" tabindex="0" onkeydown="if(event.key==='Enter'){setViewYear(${yr})}"${isActive ? ' aria-current="true"' : ''}>
      <td class="ov-year">${BASE_YEAR + yr}</td>
      <td class="r">$${kap}</td>
      <td class="r">$${left >= 0 ? left : 0}</td>
      <td class="r">$${pad}</td>
      <td class="ov-tax ${taxCls}">${taxStr}</td>
      <td class="r">${keeperCount}</td>
    </tr>`;
  }).join('');
  el.innerHTML = `<table class="ov-table"><thead><tr><th>Season</th><th class="r">KAP</th><th class="r">Left</th><th class="r">PAD</th><th>Tax</th><th class="r">Keepers</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderKeepers() {
  const yr = state.viewYear;
  const tbody = document.getElementById('keeperBody');
  const keepers = state.keepers;

  document.getElementById('keeperCount').textContent = getActiveKeepers().length;

  if (keepers.length === 0) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="9">No keepers yet. Load a team or add players manually.</td></tr>`;
    updateKeeperTotals();
    return;
  }

  tbody.innerHTML = keepers.map(k => {
    const info = contractInfo(k.contract);
    const ratContract = applyRaT(k.contract, k.ratCount);
    const cost = effectiveCost(k.contract, k.il, k.ratCount);
    const ratCost = contractInfo(ratContract).cost;
    const ilDisc = (k.il && info.ilEligible) ? info.ilDiscount : 0;

    // Future costs (no RaT or IL in future, normal progression)
    const future = [1,2,3].map(offset => {
      if (k.dropped) return '—';
      // Contract advances from this season's BASE contract (RaT doesn't affect future progression)
      const fc = futureContract(k.contract, offset);
      return `$${contractInfo(fc).cost}`;
    });

    const tierCls = tierClass(k.contract);
    const costCls = costColorClass(k.contract);
    const dropped = k.dropped;
    const simTag = k.simulated ? `<span class="status-badge sb-sim">+ sim</span>` : '';

    // Tool availability
    const canIL = info.ilEligible;
    const canRaT = info.ratEligible && RAT_REDUCE[k.contract];
    const ratApplied = k.ratCount > 0;
    const ratBtnLabel = ratApplied ? `RaT ×${k.ratCount}` : 'RaT';

    // Cost display with strikethrough if modified
    let costDisplay = '';
    if (k.ratCount > 0 || k.il) {
      const base = info.cost;
      const after = cost;
      costDisplay = `<span class="struck">$${base}</span><span class="effective">$${after}</span>`;
    } else {
      costDisplay = `$${cost}`;
    }

    return `<tr class="${dropped ? 'dropped' : ''} ${k.simulated ? 'simulated' : ''}" data-id="${k.id}">
      <td class="c-pos"><span class="td-pos">${k.pos}</span></td>
      <td class="td-name">${playerLinkHTML(k)} ${simTag}
        ${k.il ? `<small>IL (5wk inactive)</small>` : ''}
        ${k.ratCount > 0 ? `<small>RaT to ${ratContract}</small>` : ''}
      </td>
      <td class="c-con">
        ${k.simulated ? `
          <div class="contract-override-wrap">
            <div class="contract-original">
              ${k.originalContract && k.originalContract !== k.contract
                ? `<span class="orig-label">${k.originalContract}</span> <span class="orig-flag">overridden</span>`
                : `<span>original: ${k.originalContract || k.contract}</span>`}
            </div>
            <select class="contract-inline-sel" onchange="updateKeeperContract(${k.id}, this.value)" ${dropped ? 'disabled' : ''}>
              ${['TC R','TC BC 1','TC BC 2','TC 1','TC 2','VC 1','VC 2','FC 1','FC 2+'].map(c =>
                `<option value="${c}" ${k.contract === c ? 'selected' : ''}>${c}</option>`
              ).join('')}
            </select>
          </div>
        ` : `<span class="td-contract ${tierCls}">${k.contract}</span>`}
      </td>
      <td class="td-cost ${costCls}">${dropped ? '—' : costDisplay}</td>
      <td class="c-tools">
        ${!dropped ? `<div class="tog-wrap">
          ${canIL ? `<button class="tog-btn tog-il ${k.il ? 'on' : ''}" onclick="toggleIL(${k.id})" title="${k.il ? 'Remove IL tag' : 'Apply IL tag'}">
            IL${k.il ? ' -$'+info.ilDiscount : ''}
          </button>` : `<span class="tog-none">no IL</span>`}
          ${canRaT ? `<button class="tog-btn tog-rat ${ratApplied ? 'on' : ''}" onclick="cycleRaT(${k.id})" title="Each click adds one $75 RaT use">
            ${ratBtnLabel}<span class="rat-count">${ratApplied ? ' ×$75' : ''}</span>
          </button>` : ''}
        </div>` : ''}
      </td>
      ${future.map((f, i) => `<td class="td-future ${dropped ? '' : 'highlight'}" data-label="${BASE_YEAR + i + 1}">${dropped ? '—' : f}</td>`).join('')}
      <td class="c c-drop">
        <button class="tog-btn tog-drop ${dropped ? 'on' : ''}" onclick="toggleDrop('keeper',${k.id})" title="${dropped ? 'Restore player' : 'Drop player'}">
          ${dropped ? 'Restore' : 'Drop'}
        </button>
      </td>
    </tr>`;
  }).join('');

  updateKeeperTotals();
}

function updateKeeperTotals() {
  const yr = state.viewYear;
  const active = getActiveKeepers();
  const cur = active.reduce((s, k) => {
    const c = yr === 0 ? effectiveCost(k.contract, k.il, k.ratCount) : contractInfo(futureContract(k.contract, yr)).cost;
    return s + c;
  }, 0);
  const t1 = active.reduce((s,k) => s + contractInfo(futureContract(k.contract, yr+1 > 3 ? 3 : yr+1 === 0 ? 1 : yr+1)).cost, 0);
  const t2 = active.reduce((s,k) => s + contractInfo(futureContract(k.contract, 2)).cost, 0);
  const t3 = active.reduce((s,k) => s + contractInfo(futureContract(k.contract, 3)).cost, 0);

  document.getElementById('keeperTotalCost').textContent = `$${cur}`;
  document.getElementById('keeperTotal1').textContent = `$${t1}`;
  document.getElementById('keeperTotal2').textContent = `$${t2}`;
  document.getElementById('keeperTotal3').textContent = `$${t3}`;
}

function renderProspects() {
  const tbody = document.getElementById('prospectBody');
  const prospects = state.prospects;

  document.getElementById('prospectCount').textContent = getActiveProspects().length;

  if (prospects.length === 0) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="9">No farm system players. Load a team or add prospects manually.</td></tr>`;
    document.getElementById('prospectPadTotal').textContent = '$0';
    return;
  }

  tbody.innerHTML = prospects.map(p => {
    const dropped = p.dropped;
    const padCost = PROSPECT_COSTS[p.padChoice] || 10;
    const debutExtra = (p.padChoice === 'DC' && p.isDebut) ? 10 : 0;
    const totalPadCost = padCost + debutExtra;
    const gradYr = gradOffset(p);
    const gradContract = prospectGradContract(p.padChoice);
    const gradContractCss = tierClass(gradContract);
    const simTag = p.simulated ? `<span class="status-badge sb-sim">+ sim</span>` : '';

    // What KAP cost will this player contribute in their graduation year + beyond
    let kapNote = '';
    if (gradYr === 0) {
      kapNote = `$${contractInfo(gradContract).cost} (${gradContract})`;
    } else if (gradYr <= 3) {
      const fc = futureContract(gradContract, 0);
      kapNote = `$${contractInfo(fc).cost} in ${BASE_YEAR + gradYr}`;
    }

    // BC top100 renewal note
    const bcFree = (p.padChoice === 'BC' && p.isTop100) ? ' (free renewal)' : '';

    return `<tr class="${dropped ? 'dropped' : ''} ${p.simulated ? 'simulated' : ''}" data-id="${p.id}">
      <td class="c-pos"><span class="td-pos">${p.pos}</span></td>
      <td class="td-name">${playerLinkHTML(p)} ${simTag}
        ${p.isDebut && p.padChoice === 'DC' ? `<small class="note-warn">debuts, moves to PC +$10</small>` : ''}
        ${p.padChoice === 'BC' && p.isTop100 ? `<small>Top 100: free renewal</small>` : ''}
      </td>
      <td class="c-con"><span class="td-contract ${tierClass(p.currentStatus || p.padChoice)}">${p.currentStatus || p.padChoice}</span></td>
      <td class="c-pad" data-label="PAD">
        ${!dropped ? `<div class="tog-wrap">
          <select class="pad-sel" onchange="updateProspectPad(${p.id}, this.value)">
            <option value="DC" ${p.padChoice==='DC'?'selected':''}>DC $5</option>
            <option value="PC" ${p.padChoice==='PC'?'selected':''}>PC $10</option>
            <option value="BC" ${p.padChoice==='BC'?'selected':''}>BC $20</option>
          </select>
          ${p.padChoice==='DC' ? `<label class="debut-flag"><input type="checkbox" ${p.isDebut?'checked':''} onchange="updateProspectDebut(${p.id},this.checked)"> Debut?</label>` : ''}
          ${p.padChoice==='BC' ? `<label class="bc-top100"><input type="checkbox" ${p.isTop100?'checked':''} onchange="updateProspectTop100(${p.id},this.checked)"> Top 100</label>` : ''}
        </div>` : '—'}
      </td>
      <td class="td-cost">${dropped ? '—' : `$${totalPadCost}${bcFree}`}</td>
      <td class="c-grad" data-label="Grad">
        ${!dropped ? `<select class="grad-sel" onchange="updateGradYear(${p.id}, this.value)">
          <option value="" ${gradYr===Infinity?'selected':''}>Not yet</option>
          ${[0,1,2,3].map(o => `<option value="${o}" ${gradYr===o?'selected':''}>${gradOptionLabel(o)}</option>`).join('')}
        </select>` : '—'}
      </td>
      <td class="c-becomes" data-label="Becomes">
        ${!dropped ? `<span class="td-contract ${gradContractCss}">${gradContract}</span>` : '—'}
      </td>
      <td class="td-future highlight c-kapnote">
        ${dropped ? '—' : kapNote}
      </td>
      <td class="c c-drop">
        <button class="tog-btn tog-drop ${dropped?'on':''}" onclick="toggleDrop('prospect',${p.id})">
          ${dropped ? 'Restore' : 'Drop'}
        </button>
      </td>
    </tr>`;
  }).join('');

  // PAD total
  const padTotal = getActiveProspects().reduce((s, p) => {
    return s + PROSPECT_COSTS[p.padChoice] + (p.padChoice === 'DC' && p.isDebut ? 10 : 0);
  }, 0);
  document.getElementById('prospectPadTotal').textContent = `$${padTotal}`;
}

// ── State mutations ───────────────────────────────────────────────────────
function toggleIL(id) {
  const k = state.keepers.find(k => k.id === id);
  if (!k) return;
  k.il = !k.il;
  render();
}

function cycleRaT(id) {
  const k = state.keepers.find(k => k.id === id);
  if (!k) return;
  const info = contractInfo(k.contract);
  if (!info.ratEligible) return;
  // Check how many times RaT can be applied
  let maxRaT = 0;
  let c = k.contract;
  while (RAT_REDUCE[c]) { c = RAT_REDUCE[c]; maxRaT++; }
  k.ratCount = (k.ratCount + 1) % (maxRaT + 1);
  render();
}

function toggleDrop(type, id) {
  const arr = type === 'keeper' ? state.keepers : state.prospects;
  const item = arr.find(i => i.id === id);
  if (item) { item.dropped = !item.dropped; render(); }
}

function updateProspectPad(id, val) {
  const p = state.prospects.find(p => p.id === id);
  if (p) { p.padChoice = val; render(); }
}

function updateProspectDebut(id, val) {
  const p = state.prospects.find(p => p.id === id);
  if (p) { p.isDebut = val; render(); }
}

function updateProspectTop100(id, val) {
  const p = state.prospects.find(p => p.id === id);
  if (p) { p.isTop100 = val; render(); }
}

function updateGradYear(id, val) {
  const p = state.prospects.find(p => p.id === id);
  if (p) { p.gradYear = val === '' ? null : parseInt(val, 10); render(); }
}

function setViewYear(yr) {
  state.viewYear = yr;
  document.querySelectorAll('.s-tab').forEach(t => t.classList.toggle('active', parseInt(t.dataset.yr) === yr));
  render();
}

// ── Normalize contract strings from combined_players.json ─────────────────
// Data uses "FC 2" without the '+' — CONTRACT_DATA key is "FC 2+"
function normalizeContract(raw) {
  if (raw === 'FC 2') return 'FC 2+';
  return CONTRACT_DATA[raw] ? raw : raw;
}

// ── Load team from data ────────────────────────────────────────────────────
async function loadTeam(abbr) {
  if (!abbr) return;
  state.team = abbr;
  state.keepers = [];
  state.prospects = [];

  try {
    const res = await fetch('./data/combined_players.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('Could not load players');
    const players = await res.json();

    // Match by manager abbreviation OR franchise name
    const managersRes = await fetch('./config/managers.json', { cache: 'no-store' }).catch(() => null);
    let teamName = abbr;
    if (managersRes?.ok) {
      const mgrs = await managersRes.json();
      teamName = mgrs.teams?.[abbr]?.name || abbr;
    }

    const teamPlayers = players.filter(p =>
      p.FBP_Team === abbr || p.manager === abbr || p.manager === teamName
    );

    teamPlayers.forEach(p => {
      if (p.player_type === 'MLB') {
        // Normalize years_simple: "TC 1" → "TC 1", "FC 2" → "FC 2+"
        const raw = (p.years_simple || '').trim();
        const contract = normalizeContract(raw);
        if (!CONTRACT_DATA[contract]) return; // skip unrecognized
        state.keepers.push({
          id: uid(), name: p.name, pos: p.position || '?',
          contract, originalContract: contract,
          il: false, ratCount: 0, dropped: false, simulated: false
        });
      } else if (p.player_type === 'Farm') {
        // Map contract_type to PAD choice
        const ct = (p.contract_type || '').toLowerCase();
        let padChoice = 'PC';
        if (ct.includes('blue chip')) padChoice = 'BC';
        else if (ct.includes('development')) padChoice = 'DC';
        else if (ct.includes('purchased')) padChoice = 'PC';
        state.prospects.push({
          id: uid(), name: p.name, pos: p.position || '?',
          currentStatus: padChoice, padChoice,
          isTop100: false, isDebut: false, gradYear: null,
          dropped: false, simulated: false
        });
      }
    });

    // Sort keepers by cost desc
    state.keepers.sort((a,b) => contractInfo(b.contract).cost - contractInfo(a.contract).cost);
  } catch (e) {
    console.warn('Could not load team data:', e);
    showEmpty('The rosters did not load', 'Check your connection, then choose the team again.');
    return;
  }
  render();
}

/** No team yet (or its roster failed to load): one message, no numbers. */
function showEmpty(title, text) {
  const app = document.querySelector('main.app');
  app?.classList.add('is-empty');
  const box = document.getElementById('tbEmpty');
  if (box) box.hidden = false;
  if (title) document.getElementById('tbEmptyTitle').textContent = title;
  if (text) document.getElementById('tbEmptyText').textContent = text;
}

function hideEmpty() {
  document.querySelector('main.app')?.classList.remove('is-empty');
  const box = document.getElementById('tbEmpty');
  if (box) box.hidden = true;
}

// ── Add player modal ──────────────────────────────────────────────────────
let modalMode = 'keeper';


// ── Add Player Modal: scenario quick-picks & contract sync ───────────────
function syncProjectedContract() {
  const orig = document.getElementById('addContract').value;
  const proj = document.getElementById('addProjectedContract');
  proj.value = orig;
  updateProjPreview();

}

/* setScenario removed */

function updateProjPreview() {
  const orig = document.getElementById('addContract').value;
  const proj = document.getElementById('addProjectedContract').value;
  const cost = CONTRACT_DATA[proj]?.cost ?? 0;

  const previewEl = document.getElementById('projCostPreview');
  if (previewEl) { previewEl.textContent = `$${cost} KAP`; }
  const changed = proj !== orig;
  const changedEl = document.getElementById('projContractChanged');
  if (changedEl) changedEl.style.display = changed ? 'inline' : 'none';

  const noteEl = document.getElementById('projContractNote');
  if (noteEl) {
    if (!changed) {
      noteEl.textContent = 'Matches current contract. Future projections use this as the baseline.';
    } else {
      const origCost = CONTRACT_DATA[orig]?.cost ?? 0;
      const diff = cost - origCost;
      const diffStr = diff === 0 ? 'same cost' : diff > 0 ? `$${diff} more` : `$${Math.abs(diff)} less`;
      noteEl.textContent = `Overrides actual contract (${orig} $${origCost}) → projecting as ${proj} $${cost} — ${diffStr} per season. Future years progress from ${proj}.`;
    }
  }
}

// ── Inline contract override for simulated keepers in the table ───────────
function updateKeeperContract(id, newContract) {
  const k = state.keepers.find(k => k.id === id);
  if (!k) return;
  k.contract = newContract;
  // Reset RaT if new contract makes it ineligible
  if (!CONTRACT_DATA[newContract]?.ratEligible) k.ratCount = 0;
  if (!CONTRACT_DATA[newContract]?.ilEligible) k.il = false;
  render();
}

document.getElementById('btnAddKeeper').addEventListener('click', () => openModal('keeper'));
document.getElementById('btnAddProspect').addEventListener('click', () => openModal('prospect'));

function openModal(mode) {
  modalMode = mode;
  document.getElementById('tabKeeper').classList.toggle('active', mode === 'keeper');
  document.getElementById('tabProspect').classList.toggle('active', mode === 'prospect');
  document.getElementById('formKeeper').style.display = mode === 'keeper' ? 'block' : 'none';
  document.getElementById('formProspect').style.display = mode === 'prospect' ? 'block' : 'none';
  document.getElementById('modalTitleText').textContent = mode === 'keeper' ? 'Add Simulated Player' : 'Add Simulated Prospect';
  // Reset keeper form state
  if (mode === 'keeper') {
    document.getElementById('addContract').value = 'VC 1';
    document.getElementById('addProjectedContract').value = 'VC 1';

    updateProjPreview();
  }
  document.getElementById('addModal').classList.add('open');
}

document.getElementById('tabKeeper').addEventListener('click', () => {
  modalMode = 'keeper';
  document.getElementById('tabKeeper').classList.add('active');
  document.getElementById('tabProspect').classList.remove('active');
  document.getElementById('formKeeper').style.display = 'block';
  document.getElementById('formProspect').style.display = 'none';
});

document.getElementById('tabProspect').addEventListener('click', () => {
  modalMode = 'prospect';
  document.getElementById('tabKeeper').classList.remove('active');
  document.getElementById('tabProspect').classList.add('active');
  document.getElementById('formKeeper').style.display = 'none';
  document.getElementById('formProspect').style.display = 'block';
});

document.getElementById('modalClose').addEventListener('click', closeModal);
document.getElementById('addModal').addEventListener('click', e => { if (e.target.id === 'addModal') closeModal(); });

function closeModal() {
  document.getElementById('addModal').classList.remove('open');
  document.getElementById('addName').value = '';
  document.getElementById('addPName').value = '';

}

document.getElementById('modalSubmit').addEventListener('click', () => {
  if (modalMode === 'keeper') {
    const name     = document.getElementById('addName').value.trim();
    const pos      = document.getElementById('addPos').value;
    const original = document.getElementById('addContract').value;
    const projected= document.getElementById('addProjectedContract').value;
    if (!name) { document.getElementById('addName').focus(); return; }
    state.keepers.push({
      id: uid(), name, pos,
      contract: projected,        // what drives all math
      originalContract: original, // what they actually hold (for display)
      il: false, ratCount: 0, dropped: false, simulated: true
    });
  } else {
    const name = document.getElementById('addPName').value.trim();
    const pos  = document.getElementById('addPPos').value;
    const pad  = document.getElementById('addPContract').value;
    const gv = document.getElementById('addPGrad').value;
    const grad = gv === '' ? null : parseInt(gv, 10);
    if (!name) { document.getElementById('addPName').focus(); return; }
    state.prospects.push({ id:uid(), name, pos, currentStatus:pad, padChoice:pad, isTop100:false, isDebut:false, gradYear:grad, dropped:false, simulated:true });
  }
  closeModal();
  render();
});

// ── Budget settings ──────────────────────────────────────────────────────
document.getElementById('budgetSettingsBtn').addEventListener('click', () => {
  document.getElementById('budgetSettingsPanel').classList.toggle('open');
});

['bsBracket','bsSeasonRoll','bsPadRoll','bsConsolBonus','bsElimBonus','bsRatBudget'].forEach(id => {
  document.getElementById(id)?.addEventListener('change', e => {
    const val = isNaN(e.target.value) ? e.target.value : parseInt(e.target.value) || 0;
    const key = { bsBracket:'bracket', bsSeasonRoll:'seasonRollover', bsPadRoll:'padRollover',
                  bsConsolBonus:'consolBonus', bsElimBonus:'elimBonus', bsRatBudget:'ratBudget' }[id];
    state.budget[key] = val;
    render();
  });
});

// ── Season tabs ──────────────────────────────────────────────────────────
document.getElementById('seasonTabs').addEventListener('click', e => {
  const tab = e.target.closest('.s-tab');
  if (!tab) return;
  setViewYear(parseInt(tab.dataset.yr));
});

// ── Team select ──────────────────────────────────────────────────────────
document.getElementById('teamSelect').addEventListener('change', e => {
  if (!e.target.value) {
    state.team = ''; state.keepers = []; state.prospects = [];
    saveToLocal();
    render();
    return;
  }
  loadTeam(e.target.value);
});

// ── Reset ────────────────────────────────────────────────────────────────
document.getElementById('btnReset').addEventListener('click', () => {
  // Reset all modifications but keep players
  state.keepers.forEach(k => { k.il = false; k.ratCount = 0; k.dropped = false; });
  state.keepers = state.keepers.filter(k => !k.simulated);
  state.prospects.forEach(p => { p.dropped = false; p.isDebut = false; p.isTop100 = false; p.gradYear = null; });
  state.prospects = state.prospects.filter(p => !p.simulated);
  state.budget = { bracket: document.getElementById('bsBracket').value, seasonRollover:0, padRollover:0, consolBonus:0, elimBonus:0, ratBudget:0 };
  document.getElementById('bsSeasonRoll').value = 0;
  document.getElementById('bsPadRoll').value = 0;
  document.getElementById('bsConsolBonus').value = 0;
  document.getElementById('bsElimBonus').value = 0;
  document.getElementById('bsRatBudget').value = 0;
  render();
});

// ── LocalStorage persistence ──────────────────────────────────────────────
const TB_SCHEMA_VERSION = 3; // bump when CONTRACT_DATA keys or defaults change (3: prospects no longer default to graduating next season)

function saveToLocal() {
  try { localStorage.setItem('fbp_teambuilder', JSON.stringify({ state, timestamp: Date.now(), version: TB_SCHEMA_VERSION })); } catch(e) {}
}

function loadFromLocal() {
  try {
    const raw = localStorage.getItem('fbp_teambuilder');
    if (!raw) return false;
    const { state: saved, timestamp, version } = JSON.parse(raw);
    // Discard stale schema (e.g. old dash-format contracts)
    if ((version || 0) < TB_SCHEMA_VERSION) { localStorage.removeItem('fbp_teambuilder'); return false; }
    // Only restore if saved within 7 days
    if (Date.now() - timestamp > 7 * 24 * 60 * 60 * 1000) return false;
    state = saved;
    // Restore UI
    if (state.team) document.getElementById('teamSelect').value = state.team;
    if (state.budget) {
      document.getElementById('bsBracket').value = state.budget.bracket || 'consolation';
      document.getElementById('bsSeasonRoll').value = state.budget.seasonRollover || 0;
      document.getElementById('bsPadRoll').value = state.budget.padRollover || 0;
      document.getElementById('bsConsolBonus').value = state.budget.consolBonus || 0;
      document.getElementById('bsElimBonus').value = state.budget.elimBonus || 0;
      document.getElementById('bsRatBudget').value = state.budget.ratBudget || 0;
    }
    return true;
  } catch(e) { return false; }
}

// ── Init ─────────────────────────────────────────────────────────────────
(async function init() {
  await resolveBaseYear();
  applySeasonLabels();

  // A signed-in manager starts on his own team; a visitor chooses one.
  let authTeam = '';
  if (typeof authManager !== 'undefined') {
    try { authTeam = authManager.getTeam?.()?.abbreviation || ''; } catch(e) {}
  }

  const restored = loadFromLocal();
  if ((!restored || !state.team) && authTeam) {
    document.getElementById('teamSelect').value = authTeam;
    loadTeam(authTeam); // renders when the roster is in
    return;
  }
  setViewYear(state.viewYear || 0); // sets the active tab and renders
})();
