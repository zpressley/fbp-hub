/**
 * FBP Hub - Front Office desk
 * ---------------------------
 * The dashboard is the manager's Front Office: every tool a manager uses
 * (trades, auction, WizBucks, KAP, PAD, planner, draft) in one list, with
 * the season calendar deciding the order.
 *
 *   Open now        tools with an open window or something waiting
 *   Always open     tools that never close
 *   Closed for now  folded away, each with the date it opens next
 *
 * Reads only data the site already has: season_dates.json,
 * auction_current.json, trades.json and wizbucks.json (WizBucks balances
 * always come from wizbucks.json, per CRITICAL_RULES.md).
 *
 *   FBPFrontOffice.build(team, data, now) -> { open, always, closed }
 *   FBPFrontOffice.render(root, desk)
 *   FBPFrontOffice.init(root, team)
 */
(function () {
    'use strict';

    const DAY = 86400000;
    const DRAFT_LEAD_DAYS = 14;

    function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
    function parseDay(iso) {
        if (typeof iso !== 'string') return null;
        const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
        return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
    }
    function daysUntil(date, today) { return Math.round((startOfDay(date) - today) / DAY); }
    function shortDate(d) {
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }
    function inDays(n) {
        if (n <= 0) return 'today';
        if (n === 1) return 'tomorrow';
        return 'in ' + n + ' days';
    }
    function esc(v) {
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    /** A dated window: open between two days, inclusive. */
    function windowState(openIso, closeIso, today) {
        const open = parseDay(openIso);
        const close = parseDay(closeIso);
        if (!open || !close) return { state: 'unknown' };
        if (today < open) return { state: 'before', open, close, days: daysUntil(open, today) };
        if (today > close) return { state: 'after', open, close };
        return { state: 'open', open, close, days: daysUntil(close, today) };
    }

    function build(team, data, now) {
        const today = startOfDay(now);
        const dates = data.seasonDates || {};
        const season = dates.season_year || today.getFullYear();
        const open = [], always = [], closed = [];
        const seasonOver = (label) => label + ' is done for ' + season + '. Next season’s dates are not posted yet.';

        // ---- Trades (never closes) ----
        const needs = (window.FBPHomeManager && typeof window.FBPHomeManager.buildNeeds === 'function')
            ? window.FBPHomeManager.buildNeeds(team.abbreviation, { trades: data.trades, auction: null, seasonDates: {} }, now)
            : [];
        const offers = needs.filter((n) => n.href === 'trade.html');
        const deadline = parseDay(dates.trade_deadline);
        const deadlineDays = deadline ? daysUntil(deadline, today) : null;
        const trade = { id: 'trade', label: 'Trades', icon: 'fa-handshake', href: 'trade.html', status: 'No offers waiting on you.' };
        if (deadlineDays != null && deadlineDays >= 0 && deadlineDays <= 30) {
            trade.status = 'Trade deadline is ' + shortDate(deadline) + ' (' + inDays(deadlineDays) + ').';
        }
        if (offers.length) {
            trade.status = offers.length === 1
                ? offers[0].title + '. ' + offers[0].detail + '.'
                : offers.length + ' offers are waiting on your answer.';
            trade.urgent = offers.some((o) => o.urgent);
            trade.cta = 'Review';
            open.push(trade);
        } else {
            always.push(trade);
        }

        // ---- Prospect auction (in season, minus the All-Star break) ----
        const a = dates.auction || {};
        const aStart = parseDay(a.start), aEnd = parseDay(a.playoffs_start);
        const aBreak = parseDay(a.all_star_break_start), aRestart = parseDay(a.restart);
        const auction = { id: 'auction', label: 'Prospect Auction', icon: 'fa-gavel', href: 'auction.html' };
        const phase = String((data.auction || {}).phase || '');
        const phaseLine = {
            ob_window: 'Opening bids are open.',
            cb_window: 'Challenge bids are open.',
            ob_final: 'Final call for opening bidders.',
            processing: 'This week’s bids are being processed.'
        }[phase];
        if (aStart && aEnd && today >= aStart && today < aEnd) {
            if (aBreak && aRestart && today >= aBreak && today < aRestart) {
                auction.status = 'Paused for the All-Star break. Back ' + shortDate(aRestart) + '.';
                closed.push(auction);
            } else {
                auction.status = phaseLine || 'The auction is running this week.';
                auction.cta = (phase === 'ob_window' || phase === 'cb_window' || phase === 'ob_final') ? 'Bid' : 'Open';
                open.push(auction);
            }
        } else if (aStart && today < aStart) {
            auction.status = 'Opens ' + shortDate(aStart) + ' (' + inDays(daysUntil(aStart, today)) + ').';
            closed.push(auction);
        } else {
            auction.status = seasonOver('The auction');
            closed.push(auction);
        }

        // ---- PAD and KAP (pre-season windows) ----
        [
            { id: 'pad', label: 'Prospect Assignment Day', short: 'PAD', icon: 'fa-seedling', href: 'pad.html', from: dates.pad_open_date, to: dates.pad_date },
            { id: 'kap', label: 'Keeper Assignment Period', short: 'KAP', icon: 'fa-file-signature', href: 'kap.html', from: dates.kap_open_date, to: dates.kap_end_date }
        ].forEach((t) => {
            const w = windowState(t.from, t.to, today);
            const item = { id: t.id, label: t.label, tag: t.short, icon: t.icon, href: t.href };
            if (w.state === 'open') {
                item.status = 'Open now. Closes ' + shortDate(w.close) + ' (' + inDays(w.days) + ').';
                item.urgent = w.days <= 2;
                item.cta = 'Open';
                open.push(item);
            } else if (w.state === 'before') {
                item.status = 'Opens ' + shortDate(w.open) + ' (' + inDays(w.days) + ').';
                closed.push(item);
            } else if (w.state === 'after') {
                item.status = 'Closed ' + shortDate(w.close) + '. Done for ' + season + '.';
                closed.push(item);
            } else {
                item.status = 'Dates are not posted yet.';
                closed.push(item);
            }
        });

        // ---- Draft room (prospect, keeper and division drafts) ----
        const drafts = [
            ['Prospect draft', dates.prospect_draft],
            ['Keeper draft', dates.keeper_draft],
            ['Division draft', dates.division_draft]
        ].map(([label, iso]) => ({ label, date: parseDay(iso) }))
            .filter((d) => d.date && d.date >= today)
            .sort((x, y) => x.date - y.date);
        const draft = { id: 'draft', label: 'Draft Room', icon: 'fa-list-ol', href: 'draft.html' };
        if (drafts.length) {
            const next = drafts[0];
            const days = daysUntil(next.date, today);
            draft.status = next.label + ' is ' + shortDate(next.date) + ' (' + inDays(days) + ').';
            if (days <= DRAFT_LEAD_DAYS) {
                draft.cta = days === 0 ? 'Enter' : 'Prepare';
                draft.urgent = days <= 2;
                open.push(draft);
            } else {
                closed.push(draft);
            }
        } else {
            draft.status = seasonOver('The draft');
            closed.push(draft);
        }

        // ---- Tools that never close ----
        const balances = (window.FBPHub && FBPHub.data && FBPHub.data.wizbucks) || data.wizbucks || {};
        const balance = balances[team.name];
        always.push({
            id: 'wizbucks', label: 'WizBucks', icon: 'fa-coins', href: 'wizbucks.html',
            status: balance != null ? 'Balance $' + balance + '.' : 'Balances and the full ledger.'
        });
        always.push({
            id: 'purchase', label: 'Purchase Contracts', icon: 'fa-file-contract', action: 'purchase',
            status: 'Buy a prospect contract with WizBucks.'
        });
        always.push({
            id: 'planner', label: 'Team Planner', icon: 'fa-drafting-compass',
            href: 'team-planner.html?team=' + encodeURIComponent(team.abbreviation),
            status: 'Plan keepers, tags and next year’s payroll.'
        });
        always.push({
            id: 'picks', label: 'Draft Picks', icon: 'fa-ticket-alt', href: 'draft-picks.html',
            status: 'Who owns which pick, and buy-ins.'
        });
        const settings = {
            id: 'settings', label: 'Team Settings', icon: 'fa-cog', href: 'settings.html',
            status: 'Team colours, logo and the look of the site.'
        };
        if (data.shelf && data.shelf.length && window.FBPHub && typeof FBPHub.teamColoursCurrent === 'function'
            && !FBPHub.teamColoursCurrent(team.abbreviation, data.shelf)) {
            settings.label = 'Choose your 2027 colours and logo';
            settings.status = 'Every team picks again for Hub 3.1.';
            settings.href = 'settings.html#teamColours';
            settings.cta = 'Choose';
            open.push(settings);
        } else {
            always.push(settings);
        }
        if (data.isAdmin) {
            always.push({
                id: 'admin', label: 'Commissioner’s Office', icon: 'fa-shield-alt', href: 'admin.html',
                status: 'League administration.'
            });
        }

        return { open, always, closed };
    }

    function itemHTML(item) {
        const inner =
            `<span class="fo-icon"><i class="fas ${esc(item.icon)}"></i></span>` +
            `<span class="fo-text"><span class="fo-name">${esc(item.label)}${item.tag ? ` <span class="fo-tag">${esc(item.tag)}</span>` : ''}</span>` +
            `<span class="fo-status">${esc(item.status)}</span></span>` +
            (item.cta ? `<span class="fo-cta">${esc(item.cta)}</span>` : '<span class="fo-go" aria-hidden="true"><i class="fas fa-arrow-right"></i></span>');
        const cls = 'fo-item' + (item.urgent ? ' is-urgent' : '');
        if (item.action) {
            return `<li><button type="button" class="${cls}" data-action="${esc(item.action)}">${inner}</button></li>`;
        }
        return `<li><a class="${cls}" href="${esc(item.href)}">${inner}</a></li>`;
    }

    function render(root, desk) {
        const group = (title, items, cls) => items.length
            ? `<section class="fo-group ${cls}"><h2 class="fo-heading">${title}</h2><ul class="fo-list">${items.map(itemHTML).join('')}</ul></section>`
            : '';
        const closed = desk.closed.length
            ? `<details class="fo-group fo-closed"><summary class="fo-heading">Closed for now <span class="fo-count">${desk.closed.length}</span></summary><ul class="fo-list">${desk.closed.map(itemHTML).join('')}</ul></details>`
            : '';
        root.innerHTML =
            (desk.open.length
                ? group('Open now', desk.open, 'fo-open')
                : '<p class="fo-quiet">Nothing is open right now. The desk is quiet.</p>') +
            group('Always open', desk.always, 'fo-always') +
            closed;

        root.querySelectorAll('[data-action="purchase"]').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (typeof window.showContractPurchaseModal === 'function') window.showContractPurchaseModal();
            });
        });
    }

    async function load(name) {
        try { return typeof loadJSON === 'function' ? await loadJSON(name) : null; } catch (e) { return null; }
    }

    async function init(root, team) {
        if (!root || !team) return;
        const [seasonDates, auction, trades] = await Promise.all([
            load('season_dates.json'), load('auction_current.json'), load('trades.json')
        ]);
        const isAdmin = !!(window.authManager && typeof authManager.isAdmin === 'function' && authManager.isAdmin());
        const shelf = (window.FBPHub && typeof FBPHub.loadShelf === 'function') ? (await FBPHub.loadShelf()).shelf : [];
        render(root, build(team, { seasonDates, auction, trades, isAdmin, shelf }, new Date()));
    }

    window.FBPFrontOffice = { build, render, init };
})();
