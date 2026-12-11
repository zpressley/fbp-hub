/**
 * Home page: one banner per league rule change approved in the last week.
 * A manager can dismiss a banner; that is remembered in this browser only.
 */
(function () {
    const DISMISSED_KEY = 'fbp_rule_banners_dismissed';

    function dismissed() {
        try {
            return JSON.parse(localStorage.getItem(DISMISSED_KEY)) || [];
        } catch (err) {
            return [];
        }
    }

    async function initRuleChangeBanners() {
        const host = document.getElementById('ruleChangeBanners');
        if (!host) return;

        let changes;
        try {
            changes = (await LeagueAPI.get('/rules/changes/recent')).changes;
        } catch (err) {
            return;
        }

        const hidden = dismissed();
        const esc = LeagueAPI.esc;
        host.innerHTML = changes.filter((c) => !hidden.includes(c.id)).map((c) => `
            <div class="rule-banner" role="status" data-id="${c.id}">
                <div class="rule-banner-icon"><i class="fas fa-bullhorn"></i></div>
                <div class="rule-banner-body">
                    <div class="rule-banner-title">
                        Rule change: ${esc(c.label)} is now <strong>${esc(c.new_value)}</strong>
                        <span class="rule-banner-was">(was ${esc(c.old_value)})</span>
                    </div>
                    <div class="rule-banner-reason">${esc(c.reason)}</div>
                    <div class="rule-banner-meta">
                        Proposed by ${esc(c.proposed_by)}, approved by ${esc(c.decided_by)}
                        on ${esc(LeagueAPI.formatET(c.decided_at, false))}
                    </div>
                </div>
                <button class="rule-banner-close" type="button" aria-label="Dismiss this notice">
                    &times;
                </button>
            </div>
        `).join('');

        host.querySelectorAll('.rule-banner-close').forEach((button) => {
            button.addEventListener('click', () => {
                const banner = button.closest('.rule-banner');
                localStorage.setItem(DISMISSED_KEY, JSON.stringify([...dismissed(), Number(banner.dataset.id)]));
                banner.remove();
            });
        });
    }

    document.addEventListener('DOMContentLoaded', initRuleChangeBanners);
})();
