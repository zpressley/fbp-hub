/**
 * FBP Hub - Player Log (Transaction History)
 * Combines historical CSV-derived data + new player_log.json and renders
 * a single filterable table. Admin field is never shown in the UI.
 */

let PLAYER_LOG_STATE = {
    allRecords: [],
    filtered: [],
    seasons: [],
    owners: [],
    updateTypes: [],
    shown: 0
};

// The log runs to many thousands of rows; show it a page at a time.
// Filters and search always run over the full set.
const PLAYER_LOG_PAGE_SIZE = 100;

async function initPlayerLogPage() {

    const loadingEl = document.getElementById('playerLogLoading');
    const tableEl = document.getElementById('playerLogTable');

    try {
        const [history, playerLog] = await Promise.all([
            loadJSON('transactions_history.json'),
            loadJSON('player_log.json')
        ]);

        const historyRecords = Array.isArray(history) ? history : [];
        const newRecords = Array.isArray(playerLog) ? playerLog : [];

        // Ensure schema compatibility and add a source hint if missing
        const normalize = (rec, fallbackSource) => ({
            id: rec.id || '',
            season: rec.season ?? null,
            source: rec.source || fallbackSource,
            admin: rec.admin || '',
            timestamp: rec.timestamp || '',
            upid: rec.upid || '',
            player_name: rec.player_name || rec.playerName || '',
            team: rec.team || '',
            pos: rec.pos || rec.position || '',
            age: rec.age ?? null,
            level: rec.level || '',
            team_rank: rec.team_rank ?? null,
            rank: rec.rank ?? null,
            eta: rec.eta || '',
            player_type: rec.player_type || rec.playerType || '',
            owner: rec.owner || '',
            contract: rec.contract || '',
            status: rec.status || '',
            years: rec.years || '',
            update_type: rec.update_type || rec.updateType || '',
            event: rec.event || ''
        });

        const all = [
            ...historyRecords.map(r => normalize(r, 'history')),
            ...newRecords.map(r => normalize(r, 'player_log'))
        ];

        PLAYER_LOG_STATE.allRecords = sortByTimestampDesc(all);
        buildPlayerLogFilters();
        wirePlayerLogEvents();
        applyPlayerLogFilters();

        if (loadingEl) loadingEl.style.display = 'none';
        if (tableEl) tableEl.style.display = '';

        // Phone: keep date, player and the event; tap a row for the rest.
        if (window.FBPTableExpand) {
            window.FBPTableExpand.table({ selector: '#playerLogTable', keep: 3, pick: false });
        }
    } catch (err) {
        console.error('Failed to load player log data', err);
        if (loadingEl) {
            loadingEl.innerHTML = '<p>The log did not load. Refresh the page to try again.</p>';
        }
    }
}

function sortByTimestampDesc(records) {
    return [...records].sort((a, b) => {
        const da = a.timestamp ? new Date(a.timestamp).getTime() : 0;
        const db = b.timestamp ? new Date(b.timestamp).getTime() : 0;
        return db - da;
    });
}

function buildPlayerLogFilters() {
    const records = PLAYER_LOG_STATE.allRecords;
    const seasons = new Set();
    const owners = new Set();
    const types = new Set();

    records.forEach(r => {
        if (r.season) seasons.add(r.season);
        if (r.owner) owners.add(r.owner);
        if (r.update_type) types.add(r.update_type);
    });

    PLAYER_LOG_STATE.seasons = Array.from(seasons).sort((a, b) => b - a);
    PLAYER_LOG_STATE.owners = Array.from(owners).sort();
    PLAYER_LOG_STATE.updateTypes = Array.from(types).sort();

    const seasonSel = document.getElementById('logSeasonFilter');
    const ownerSel = document.getElementById('logOwnerFilter');
    const typeSel = document.getElementById('logTypeFilter');

    if (seasonSel) {
        PLAYER_LOG_STATE.seasons.forEach(s => {
            const opt = document.createElement('option');
            opt.value = String(s);
            opt.textContent = String(s);
            seasonSel.appendChild(opt);
        });
    }

    if (ownerSel) {
        PLAYER_LOG_STATE.owners.forEach(o => {
            const opt = document.createElement('option');
            opt.value = o;
            opt.textContent = o;
            ownerSel.appendChild(opt);
        });
    }

    if (typeSel) {
        PLAYER_LOG_STATE.updateTypes.forEach(t => {
            const opt = document.createElement('option');
            opt.value = t;
            opt.textContent = logTypeWords(t);
            typeSel.appendChild(opt);
        });
    }
}

function wirePlayerLogEvents() {
    const seasonSel = document.getElementById('logSeasonFilter');
    const ownerSel = document.getElementById('logOwnerFilter');
    const typeSel = document.getElementById('logTypeFilter');
    const searchInput = document.getElementById('logSearch');

    const moreBtn = document.getElementById('playerLogMoreBtn');
    if (moreBtn) moreBtn.addEventListener('click', showMorePlayerLog);

    if (seasonSel) seasonSel.addEventListener('change', applyPlayerLogFilters);
    if (ownerSel) ownerSel.addEventListener('change', applyPlayerLogFilters);
    if (typeSel) typeSel.addEventListener('change', applyPlayerLogFilters);

    if (searchInput && typeof debounce === 'function') {
        searchInput.addEventListener('input', debounce(applyPlayerLogFilters, 200));
    } else if (searchInput) {
        searchInput.addEventListener('input', applyPlayerLogFilters);
    }
}

function applyPlayerLogFilters() {
    const seasonSel = document.getElementById('logSeasonFilter');
    const ownerSel = document.getElementById('logOwnerFilter');
    const typeSel = document.getElementById('logTypeFilter');
    const searchInput = document.getElementById('logSearch');

    const seasonVal = seasonSel ? seasonSel.value : '';
    const ownerVal = ownerSel ? ownerSel.value : '';
    const typeVal = typeSel ? typeSel.value : '';
    const searchVal = (searchInput ? searchInput.value : '').trim().toLowerCase();

    const base = PLAYER_LOG_STATE.allRecords;
    const filtered = base.filter(r => {
        if (seasonVal && String(r.season) !== seasonVal) return false;
        if (ownerVal && r.owner !== ownerVal) return false;
        if (typeVal && r.update_type !== typeVal) return false;

        if (searchVal) {
            const haystack = [
                r.player_name,
                r.team,
                r.owner,
                r.update_type,
                r.event
            ]
                .join(' ')
                .toLowerCase();
            if (!haystack.includes(searchVal)) return false;
        }

        return true;
    });

    PLAYER_LOG_STATE.filtered = filtered;
    PLAYER_LOG_STATE.shown = PLAYER_LOG_PAGE_SIZE;
    renderPlayerLogTable();
}

// update_type is a pipeline code (kap_keeper, 2023_rosters); show it as
// words. The filter's value stays the raw code.
const LOG_ACRONYMS = { kap: 'KAP', pad: 'PAD', fypd: 'FYPD', wb: 'WB', mlb: 'MLB', fbp: 'FBP', pc: 'PC', bc: 'BC', dc: 'DC', tc: 'TC', vc: 'VC', fc: 'FC', il: 'IL', int: 'INT', rat: 'RaT', upid: 'UPID' };
function logTypeWords(t) {
    const words = String(t || '').replace(/[_-]+/g, ' ').trim().toLowerCase().split(/\s+/).filter(Boolean);
    const out = words.map(w => LOG_ACRONYMS[w] || w).join(' ');
    return out ? out.charAt(0).toUpperCase() + out.slice(1) : '';
}

function playerLogRowHTML(rec) {
    const esc = fbpEscape;
    const contractStatus = [
        rec.contract || rec.status || '',
        rec.years || ''
    ].filter(Boolean).join(' | ');
    const player = rec.player_name
        ? playerLinkHTML(rec.upid ? { upid: rec.upid, name: rec.player_name } : rec.player_name)
        : '';
    const owner = rec.owner ? teamLinkHTML(rec.owner) : '';

    // Date, player and what happened lead: they are the columns a phone
    // keeps. Owner and the rest open under a tapped row.
    return `<tr>
        <td class="log-date">${rec.timestamp ? esc(formatDate(rec.timestamp)) : ''}</td>
        <td class="log-player">${player}</td>
        <td class="log-event">${esc(rec.event)}</td>
        <td class="log-owner">${owner}</td>
        <td>${esc(logTypeWords(rec.update_type))}</td>
        <td class="log-code">${esc(rec.team)}</td>
        <td class="log-code">${esc(rec.pos)}</td>
        <td>${esc(rec.player_type)}</td>
        <td>${esc(contractStatus)}</td>
        <td class="log-upid">${esc(rec.upid)}</td>
    </tr>`;
}

function renderPlayerLogTable() {
    const tbody = document.querySelector('#playerLogTable tbody');
    const label = document.getElementById('logCountLabel');
    const more = document.getElementById('playerLogMore');
    const moreBtn = document.getElementById('playerLogMoreBtn');

    if (!tbody) return;

    const total = PLAYER_LOG_STATE.filtered.length;
    const all = PLAYER_LOG_STATE.allRecords.length;
    const shown = Math.min(PLAYER_LOG_STATE.shown || PLAYER_LOG_PAGE_SIZE, total);

    tbody.innerHTML = total
        ? PLAYER_LOG_STATE.filtered.slice(0, shown).map(playerLogRowHTML).join('')
        : '<tr><td colspan="10" class="player-log-empty">No transactions match these filters.</td></tr>';

    if (label) {
        const of = total !== all ? ` (filtered from ${all.toLocaleString()})` : '';
        label.textContent = total
            ? `Showing ${shown.toLocaleString()} of ${total.toLocaleString()} transactions${of}`
            : `0 transactions${of}`;
    }

    if (more && moreBtn) {
        const left = total - shown;
        more.hidden = left <= 0;
        moreBtn.textContent = `Show ${Math.min(PLAYER_LOG_PAGE_SIZE, left).toLocaleString()} more`;
    }
}

function showMorePlayerLog() {
    const tbody = document.querySelector('#playerLogTable tbody');
    if (!tbody) return;
    const from = PLAYER_LOG_STATE.shown;
    PLAYER_LOG_STATE.shown = Math.min(from + PLAYER_LOG_PAGE_SIZE, PLAYER_LOG_STATE.filtered.length);
    // Append only the new page so opened rows and scroll position stay put.
    tbody.insertAdjacentHTML('beforeend',
        PLAYER_LOG_STATE.filtered.slice(from, PLAYER_LOG_STATE.shown).map(playerLogRowHTML).join(''));
    const shownNow = PLAYER_LOG_STATE.shown;
    const total = PLAYER_LOG_STATE.filtered.length;
    const all = PLAYER_LOG_STATE.allRecords.length;
    const label = document.getElementById('logCountLabel');
    if (label) {
        const of = total !== all ? ` (filtered from ${all.toLocaleString()})` : '';
        label.textContent = `Showing ${shownNow.toLocaleString()} of ${total.toLocaleString()} transactions${of}`;
    }
    const more = document.getElementById('playerLogMore');
    const moreBtn = document.getElementById('playerLogMoreBtn');
    if (more && moreBtn) {
        const left = total - shownNow;
        more.hidden = left <= 0;
        moreBtn.textContent = `Show ${Math.min(PLAYER_LOG_PAGE_SIZE, left).toLocaleString()} more`;
    }
}

// Expose init function globally
window.initPlayerLogPage = initPlayerLogPage;
