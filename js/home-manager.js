/**
 * Home page, logged-in view (Hub 3.1).
 *
 * For a logged-in manager the home page opens with:
 *   1. a banner in their team colour (rank, record, WizBucks),
 *   2. "Needs you": things waiting on this manager, built only from data the
 *      site already has (trades.json, auction_current.json, season_dates.json),
 *   3. their keeper roster, with a link through to the full dashboard.
 * League-wide content (stat strip, calendar, activity) follows underneath.
 * Logged-out visitors see the page exactly as before.
 *
 * Called from initHomepage() in js/homepage.js once FBPHub.data is loaded.
 */
(function () {
    'use strict';

    const DAY = 86400000;
    const TRADE_DONE = ['approved', 'withdrawn', 'rejected', 'expired', 'cancelled', 'canceled', 'processed', 'vetoed'];

    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
    function parseDay(iso) {
        if (!iso) return null;
        const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
        return isNaN(d.getTime()) ? null : d;
    }
    function daysUntil(date, today) { return Math.round((startOfDay(date) - today) / DAY); }
    function whenLabel(days) {
        if (days <= 0) return 'today';
        if (days === 1) return 'tomorrow';
        return 'in ' + days + ' days';
    }
    function shortDate(d) {
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }

    /**
     * Build the list of things waiting on this manager.
     * Pure: takes data in, returns [{ title, detail, href, cta, urgent }].
     */
    function buildNeeds(team, data, now) {
        const today = startOfDay(now);
        const needs = [];
        const dates = data.seasonDates || {};

        // Trades waiting on this team's answer
        const trades = data.trades ? Object.values(data.trades) : [];
        const waiting = trades.filter((t) => {
            if (!t || !Array.isArray(t.teams) || !t.teams.includes(team)) return false;
            if (TRADE_DONE.includes(String(t.status || '').toLowerCase())) return false;
            if (Array.isArray(t.acceptances) && t.acceptances.includes(team)) return false;
            const exp = t.expires_at ? new Date(t.expires_at) : null;
            return !(exp && !isNaN(exp.getTime()) && exp < now);
        });
        waiting.forEach((t) => {
            const others = t.teams.filter((x) => x !== team).join(' and ');
            const exp = t.expires_at ? new Date(t.expires_at) : null;
            const days = exp && !isNaN(exp.getTime()) ? daysUntil(exp, today) : null;
            needs.push({
                title: 'Trade offer from ' + (t.initiator_team && t.initiator_team !== team ? t.initiator_team : others),
                detail: days == null ? 'Waiting on your answer' : 'Expires ' + whenLabel(days),
                href: 'trade.html', cta: 'Review', urgent: days != null && days <= 2
            });
        });

        // Hub 3.1: every team chooses its colours again, from the new shelf
        if (data.shelf && data.shelf.length && window.FBPHub && !FBPHub.teamColoursCurrent(team, data.shelf)) {
            needs.push({
                title: 'Choose your 2027 colours and logo',
                detail: 'Every team picks again for Hub 3.1',
                href: 'settings.html#teamColours', cta: 'Choose'
            });
        }

        // Prospect auction: a bidding window is open and this team has not bid
        const auction = data.auction || {};
        const bids = Array.isArray(auction.bids) ? auction.bids : [];
        const myBids = bids.filter((b) => b && (b.team === team || b.fbp_team === team || b.manager === team));
        if (auction.phase === 'ob_window' && !myBids.some((b) => String(b.bid_type || b.type || '').toUpperCase() === 'OB')) {
            needs.push({ title: 'Prospect auction is open', detail: 'You have not placed an opening bid this week', href: 'auction.html', cta: 'Bid' });
        } else if (auction.phase === 'cb_window') {
            needs.push({ title: 'Prospect auction: challenge bids', detail: 'The challenge window is open', href: 'auction.html', cta: 'View' });
        } else if (auction.phase === 'ob_final') {
            needs.push({ title: 'Prospect auction: final call', detail: 'Opening bidders can match challenge bids', href: 'auction.html', cta: 'View' });
        }

        // Calendar windows that are open now
        const windows = [
            { open: 'pad_open_date', close: 'pad_date', title: 'Prospect Allocation Day is open', href: 'pad.html', cta: 'Open PAD' },
            { open: 'kap_open_date', close: 'kap_end_date', title: 'Keeper Assignment Period is open', href: 'kap.html', cta: 'Open KAP' }
        ];
        windows.forEach((w) => {
            const open = parseDay(dates[w.open]);
            const close = parseDay(dates[w.close]);
            if (!open || !close || today < open || today > close) return;
            const days = daysUntil(close, today);
            needs.push({ title: w.title, detail: 'Closes ' + whenLabel(days) + ' (' + shortDate(close) + ')', href: w.href, cta: w.cta, urgent: days <= 2 });
        });

        // Deadlines and drafts inside the next week
        const soon = [
            { key: 'preseason-trade deadline', title: 'Preseason trade deadline', href: 'trade.html', cta: 'Trades' },
            { key: 'trade_deadline', title: 'Trade deadline', href: 'trade.html', cta: 'Trades' },
            { key: 'prospect_draft', title: 'Prospect draft', href: 'draft.html', cta: 'Draft room' },
            { key: 'keeper_draft', title: 'Keeper draft', href: 'draft.html', cta: 'Draft room' },
            { key: 'division_draft', title: 'Division draft', href: 'draft.html', cta: 'Draft room' }
        ];
        soon.forEach((s) => {
            const d = parseDay(dates[s.key]);
            if (!d) return;
            const days = daysUntil(d, today);
            if (days < 0 || days > 7) return;
            needs.push({ title: s.title + ' is ' + whenLabel(days), detail: shortDate(d), href: s.href, cta: s.cta, urgent: days <= 2 });
        });

        needs.sort((a, b) => (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0));
        return needs;
    }

    function isPitcher(p) {
        return /(^|,)\s*(SP|RP|P)\s*(,|$)/.test(String(p.position || p.mlb_primary_position || ''));
    }
    function contractLabel(p) {
        return String(p.years_simple || '').trim() || '—';
    }
    function profileHref(p) {
        return p.upid ? 'player-profile.html?upid=' + encodeURIComponent(p.upid)
            : 'player-profile.html?name=' + encodeURIComponent(p.name || '');
    }

    function rosterTable(title, players) {
        if (!players.length) return '';
        const rows = players.map((p) => {
            const c = contractLabel(p);
            return '<tr>' +
                '<td class="hm-pos">' + esc(String(p.position || '').split(',').slice(0, 2).join(',')) + '</td>' +
                '<td class="hm-name"><a href="' + profileHref(p) + '">' + esc(p.name) + '</a></td>' +
                '<td class="hm-mlb">' + esc(p.team || '') + '</td>' +
                '<td class="hm-con' + (/^VC/.test(c) ? ' is-vc' : '') + '">' + esc(c) + '</td>' +
                '</tr>';
        }).join('');
        return '<div class="hm-roster-col"><table class="hm-roster-table">' +
            '<thead><tr><th>Pos</th><th>' + esc(title) + ' (' + players.length + ')</th><th>MLB</th><th>Contract</th></tr></thead>' +
            '<tbody>' + rows + '</tbody></table></div>';
    }

    function render(root, team, ctx) {
        const colors = (FBPHub.data.teamColors || {})[team.abbreviation] || {};
        const primary = /^#[0-9a-f]{6}$/i.test(colors.primary || '') ? colors.primary : null;
        const onPrimary = primary && typeof themeTextOn === 'function' ? themeTextOn(primary) : null;

        const row = (ctx.standings || []).find((s) => s.team === team.abbreviation || s.manager === team.abbreviation);
        // CRITICAL: WizBucks balance comes from the wallet (see CRITICAL_RULES.md)
        const wb = FBPHub.data.wizbucks ? FBPHub.data.wizbucks[team.name] : undefined;

        // The scoreboard: this week and the season as W-L-T plates, then the
        // standing and the wallet. Keepers and prospects are counted below,
        // where the roster is.
        const board = [];
        if (row) {
            if (row.live_record) board.push({ label: 'This week', plates: recordPlates(row.live_record), keys: ['W', 'L', 'T'], href: 'standings.html' });
            board.push({ label: 'Season', plates: recordPlates(row.record), keys: ['W', 'L', 'T'], href: 'standings.html' });
            board.push({ label: 'Place', plates: [String(row.rank)], href: 'standings.html' });
        }
        if (typeof wb === 'number') board.push({ label: 'WizBucks', plates: ['$' + wb], href: 'wizbucks.html' });

        const needs = ctx.needs;
        const needsHtml = needs.length
            ? '<ul class="hm-needs-list">' + needs.map((n) =>
                '<li class="hm-need' + (n.urgent ? ' is-urgent' : '') + '"><a href="' + esc(n.href) + '">' +
                '<span class="hm-need-text"><strong>' + esc(n.title) + '</strong><span>' + esc(n.detail) + '</span></span>' +
                '<span class="hm-need-cta">' + esc(n.cta) + '</span></a></li>').join('') + '</ul>'
            : '<p class="hm-clear">Nothing is waiting on you. ' + esc(ctx.nextLine) + '</p>';

        const hitters = ctx.keepers.filter((p) => !isPitcher(p));
        const pitchers = ctx.keepers.filter(isPitcher);

        root.innerHTML =
            '<div class="hm-banner"' + (primary ? ' style="background:' + primary + ';color:' + onPrimary + '"' : '') + '>' +
                '<div class="hm-banner-main">' +
                    (typeof teamLogoHTML === 'function' ? teamLogoHTML(team.abbreviation, 48) : '') +
                    '<h2 class="hm-team">' + esc(team.name) + '</h2>' +
                '</div>' +
            '</div>' +
            (board.length ? scoreboardHTML(board, { label: team.name + ' scoreboard', cls: 'sb-under' }) : '') +
            '<div class="hm-needs">' +
                '<h3 class="hm-h">Needs you' + (needs.length ? ' ' + slotHTML(String(needs.length), 'slot-sm') : '') + '</h3>' +
                needsHtml +
            '</div>' +
            '<div class="hm-roster">' +
                '<div class="hm-roster-head"><h3 class="hm-h">Your roster</h3>' +
                '<a class="hm-link" href="dashboard.html">Full roster and tools</a></div>' +
                (ctx.keepers.length
                    ? '<div class="hm-roster-cols">' + rosterTable('Hitters', hitters) + rosterTable('Pitchers', pitchers) + '</div>'
                    : '<p class="hm-clear">No keepers on this roster yet.</p>') +
                (ctx.prospects.length
                    ? '<p class="hm-prospects"><a href="dashboard.html">' + ctx.prospects.length + ' prospects in the farm system</a></p>'
                    : '') +
            '</div>';
        root.hidden = false;
        document.body.classList.add('home-manager-on');
    }

    async function load(name) {
        try { return typeof loadJSON === 'function' ? await loadJSON(name) : null; } catch (e) { return null; }
    }

    async function initHomeManager() {
        const root = document.getElementById('homeManager');
        if (!root || typeof authManager === 'undefined' || !authManager.isAuthenticated()) return;
        const team = authManager.getTeam();
        if (!team) return;

        const players = (FBPHub.data.players || []).filter((p) => p.FBP_Team === team.abbreviation);
        const byName = (a, b) => String(a.name).localeCompare(String(b.name));
        const keepers = players.filter((p) => p.player_type !== 'Farm').sort(byName);
        const prospects = players.filter((p) => p.player_type === 'Farm');

        const [trades, auction, seasonDates] = await Promise.all([
            load('trades.json'), load('auction_current.json'), load('season_dates.json')
        ]);
        const now = new Date();
        const shelf = typeof FBPHub.loadShelf === 'function' ? (await FBPHub.loadShelf()).shelf : [];
        const needs = buildNeeds(team.abbreviation, { trades, auction, seasonDates, shelf }, now);

        // One line about what is coming, for the "all clear" state
        let nextLine = 'The league is in its off-season.';
        const today = startOfDay(now);
        const upcoming = Object.entries(seasonDates || {})
            .filter(([k, v]) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v))
            .map(([k, v]) => ({ key: k, date: parseDay(v) }))
            .filter((x) => x.date && x.date >= today)
            .sort((a, b) => a.date - b.date)[0];
        if (upcoming) {
            const label = upcoming.key.replace(/[_-]+/g, ' ').replace(/\bdate\b/g, '').trim();
            nextLine = 'Next on the calendar: ' + label + ', ' + shortDate(upcoming.date) + '.';
        }

        render(root, team, {
            standings: (FBPHub.data.standings || {}).standings, keepers, prospects, needs, nextLine
        });
    }

    window.initHomeManager = initHomeManager;
    window.FBPHomeManager = { buildNeeds };
})();
