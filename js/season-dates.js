/**
 * Season dates page - renders config/season_dates.json (synced into data/).
 */

/**
 * The dates the admins set in the admin portal's League Calendar. Shown above the
 * season_dates.json list once the league database is switched on; hidden until then.
 */
async function renderLeagueCalendar() {
    const card = document.getElementById('leagueCalendarCard');
    if (!card || typeof LeagueAPI === 'undefined') return;
    let data;
    try {
        data = await LeagueAPI.get('/calendar');
    } catch (err) {
        return;
    }
    const set = data.entries.filter(e => e.opens_at);
    if (!set.length) return;
    // An entry that opens and closes at midnight Eastern is a span of whole
    // days, so show the dates without "12:00 AM ET".
    const isMidnightET = iso => new Date(iso).toLocaleTimeString('en-US', {
        timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit'
    }) === '00:00:00';
    document.getElementById('leagueCalendarContainer').innerHTML = set.map(e => {
        const withTime = !(isMidnightET(e.opens_at) && isMidnightET(e.closes_at));
        return `
        <div class="season-date-row">
            <div class="season-date-name">${LeagueAPI.esc(e.label)}</div>
            <div class="season-date-date">${LeagueAPI.esc(LeagueAPI.formatET(e.opens_at, withTime))} to ${LeagueAPI.esc(LeagueAPI.formatET(e.closes_at, withTime))}</div>
        </div>
    `;
    }).join('');
    card.hidden = false;
}

async function initSeasonDatesPage() {
    const container = document.getElementById('seasonDatesContainer');
    if (!container) return;

    renderLeagueCalendar();

    try {
        if (typeof loadJSON !== 'function') {
            throw new Error('loadJSON helper not available');
        }

        const config = await loadJSON('season_dates.json');
        if (!config) {
            container.innerHTML = '<p class="sd-note">The calendar has not been published yet.</p>';
            return;
        }

        const auction = config.auction || {};

        const events = [
            { key: 'pad_open_date', label: 'PAD opens' },
            { key: 'pad_date', label: 'Prospect Assignment Day' },
            { key: 'prospect_draft', label: 'Prospect draft' },
            { key: 'franchise_tag_date', label: 'Franchise tag deadline' },
            { key: 'trade_window_start', label: 'Trade window opens' },
            { key: 'trade_window_end', label: 'Trade window closes' },
            { key: 'kap_open_date', label: 'KAP opens' },
            { key: 'keeper_deadline', label: 'Keeper deadline' },
            { key: 'kap_end_date', label: 'KAP deadline' },
            { key: 'keeper_draft', label: 'Keeper draft' },
            { key: 'division_draft', label: 'Division draft' },
            { key: 'week_1_start', label: 'Week 1 starts' },
            { key: 'regular_season_end', label: 'Last day of the regular season' },
            { key: 'playoffs_end', label: 'Playoffs end' },
            // Auction milestones
            { key: 'start', label: 'Prospect auction opens', from: 'auction' },
            { key: 'all_star_break_start', label: 'Auction pauses for the All-Star break', from: 'auction' },
            { key: 'restart', label: 'Prospect auction reopens', from: 'auction' },
            { key: 'playoffs_start', label: 'Auctions close for the playoffs', from: 'auction' }
        ];

        const rows = events
            .map(ev => {
                const source = ev.from === 'auction' ? auction : config;
                const iso = source && source[ev.key];
                if (!iso) return null;
                const d = new Date(iso + 'T00:00:00');
                if (Number.isNaN(d.getTime())) return null;
                return { name: ev.label, iso, date: d };
            })
            .filter(Boolean)
            .sort((a, b) => a.date - b.date);

        if (!rows.length) {
            container.innerHTML = '<p class="sd-note">No dates are set yet. The commissioner posts them before PAD opens.</p>';
            return;
        }

        // A schedule card: the date in the left column, the deadline beside
        // it. Days gone by go quiet; the next one is marked.
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const nextIdx = rows.findIndex(r => r.date >= today);
        const items = `<h3 class="sd-year">The ${rows[0].date.getFullYear()} season</h3>` + '<ol class="sd-list">' + rows.map((r, i) => {
            const day = r.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
            const dow = r.date.toLocaleDateString('en-US', { weekday: 'short' });
            const state = i === nextIdx ? ' is-next' : (r.date < today ? ' is-past' : '');
            return `
                <li class="sd-row${state}">
                    <time class="sd-date" datetime="${r.iso}">${day}<span class="sd-dow">${dow}</span></time>
                    <span class="sd-name">${r.name}${i === nextIdx ? ' <span class="sd-next">Next up</span>' : ''}</span>
                </li>
            `;
        }).join('') + '</ol>'
            + (nextIdx === -1 ? `<p class="sd-note">Every ${rows[0].date.getFullYear()} deadline has passed. Next season's dates go up when the commissioner sets them.</p>` : '');

        container.innerHTML = items;
    } catch (err) {
        console.error('Failed to load season dates:', err);
        container.innerHTML = '<p class="sd-note">The calendar did not load. Refresh the page to try again.</p>';
    }
}

window.initSeasonDatesPage = initSeasonDatesPage;
