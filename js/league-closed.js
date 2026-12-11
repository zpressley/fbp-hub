/**
 * Says up front that a form is closed.
 *
 * Once the league database is on, the API refuses the old PAD, KAP, trade, buy-in and
 * contract-purchase submissions (409, nothing saved or charged). Without this a manager
 * could fill in a whole form before finding out. Here the page shows a notice as it loads,
 * and the buttons that start a submission show the notice instead.
 *
 * "On" is read from /api/league/calendar: it answers only when the league database is on.
 * If it does not answer, the old forms still work and this does nothing.
 */
(function () {
    const PAGES = {
        'pad.html': { window: 'PAD', name: 'PAD', notice: true, starts: ['showConfirmation'] },
        'kap.html': { window: 'KAP', name: 'KAP', notice: true, starts: ['showConfirmation', 'purchaseBuyinFromKAP'] },
        'trade.html': { window: 'TRADE', name: 'The trade form', notice: true, starts: ['previewTrade', 'acceptInboxTrade', 'quickAcceptTrade'] },
        'draft-picks.html': { window: 'KAP', name: 'Paying for draft picks', notice: true, starts: ['showBuyinModal', 'showRefundModal'] },
        'dashboard.html': { name: 'Buying contracts', starts: ['showContractPurchaseModal'] },
        'player-profile.html': { name: 'Buying contracts', starts: ['showPlayerContractPurchase'] },
    };

    const page = PAGES[location.pathname.split('/').pop() || 'index.html'];
    if (!page) return;

    function noticeHtml(entry) {
        const esc = LeagueAPI.esc;
        let when = '';
        if (page.window) {
            when = entry && entry.opens_at
                ? `The ${esc(entry.label)} window runs ${esc(LeagueAPI.formatET(entry.opens_at))} to ${esc(LeagueAPI.formatET(entry.closes_at))}.`
                : 'Its dates are not on the league calendar yet.';
        }
        return `
            <div class="rule-banner-icon"><i class="fas fa-lock"></i></div>
            <div class="rule-banner-body">
                <div class="rule-banner-title">${esc(page.name)} is closed</div>
                <div class="rule-banner-reason">
                    The league is moving to its new system and this has not reopened yet.
                    Nothing you enter here will be saved or charged. ${when}
                </div>
                <div class="rule-banner-meta"><a href="season-dates.html">League calendar</a></div>
            </div>`;
    }

    function showNotice(entry, scroll) {
        let notice = document.getElementById('leagueClosedNotice');
        if (!notice) {
            notice = document.createElement('div');
            notice.id = 'leagueClosedNotice';
            notice.className = 'rule-banner league-closed';
            notice.setAttribute('role', 'alert');
            notice.innerHTML = noticeHtml(entry);
            const main = document.querySelector('main') || document.body;
            main.insertBefore(notice, main.firstChild);
        }
        if (scroll) notice.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    document.addEventListener('DOMContentLoaded', async () => {
        let calendar;
        try {
            calendar = await LeagueAPI.get('/calendar');
        } catch (err) {
            return;
        }
        const entry = calendar.entries.find((e) => e.window === page.window);
        if (page.notice) showNotice(entry, false);
        page.starts.forEach((name) => {
            if (typeof window[name] === 'function') window[name] = () => showNotice(entry, true);
        });
    });
})();
