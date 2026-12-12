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
    const set = (data.entries || []).filter(e => e.opens_at)
        .sort((a, b) => new Date(a.opens_at) - new Date(b.opens_at));
    if (!set.length) return;
    // WizBucks installments (APA, PTDA and the like) are paid on one day: show
    // a single date, not an open and close.
    const isPayment = (e) => /^(apa|ptda)$/i.test(e.window || '')
        || /allotment|installment|payment/i.test(e.label || '')
        || e.opens_at === e.closes_at;
    // Same look as the season list below: the date and weekday in the left
    // column, the window beside it, with a time only when it is not midnight.
    const rows = set.map(e => {
        const when = LeagueAPI.formatETRange(e.opens_at, e.closes_at, { season: data.season, single: isPayment(e) });
        if (!when) return '';
        return `
            <li class="sd-row">
                <time class="sd-date" datetime="${LeagueAPI.esc(e.opens_at)}">${LeagueAPI.esc(when.date)}<span class="sd-dow">${LeagueAPI.esc(when.dow)}</span></time>
                <span class="sd-name">${LeagueAPI.esc(e.label)}${when.time ? `<span class="sd-when">${LeagueAPI.esc(when.time)}</span>` : ''}</span>
            </li>`;
    }).join('');
    if (!rows.trim()) return;
    document.getElementById('leagueCalendarContainer').innerHTML = `<ol class="sd-list sd-list--cal">${rows}</ol>`;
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
