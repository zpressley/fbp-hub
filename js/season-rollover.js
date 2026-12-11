/**
 * The preseason rollover step: how much of last season's leftover WizBucks a manager
 * carries into each installment. Shown until the rollover is applied (when PAD opens).
 *
 * Add <div id="seasonRollover"></div> and this script to a manager page.
 */
(function () {
    const esc = (value) => LeagueAPI.esc(value);

    function render(state, message, isError) {
        const host = document.getElementById('seasonRollover');
        if (!host) return;
        if (state.applied || state.balance <= 0) {
            host.innerHTML = '';
            return;
        }
        const declaredBefore = state.phases.some((p) => p.declared !== null);
        host.innerHTML = `
            <div class="rollover-card">
                <div class="rollover-title"><i class="fas fa-coins"></i> ${esc(state.season)} season rollover</div>
                <p class="rollover-text">
                    You have <strong>$${esc(state.balance)}</strong> left from last season. Choose how much to carry into
                    each installment. Anything you don't carry is forfeited when PAD opens.
                    ${declaredBefore ? '' : 'If you make no choice, the most allowed is carried for you: PAD first, then KAP, then APA.'}
                </p>
                <form class="rollover-form" id="rolloverForm">
                    ${state.phases.map((p) => `
                        <label class="rollover-field">
                            <span>${esc(p.phase)} <small>up to $${esc(p.cap)}</small></span>
                            <input type="number" class="league-input" name="${esc(p.phase)}" min="0" max="${esc(p.cap)}" step="1"
                                   value="${esc(p.declared ?? 0)}">
                        </label>`).join('')}
                    <button class="league-btn" type="submit">${declaredBefore ? 'Update' : 'Save'}</button>
                </form>
                <div class="rollover-summary" id="rolloverSummary"></div>
                ${message ? `<div class="league-msg ${isError ? 'error' : 'ok'}">${esc(message)}</div>` : ''}
            </div>`;

        const form = document.getElementById('rolloverForm');
        const amounts = () => Object.fromEntries(
            state.phases.map((p) => [p.phase, Math.max(0, Math.floor(Number(form.elements[p.phase].value) || 0))]));
        const summarize = () => {
            const total = Object.values(amounts()).reduce((a, b) => a + b, 0);
            const summary = document.getElementById('rolloverSummary');
            summary.textContent = total > state.balance
                ? `That is $${total}, more than the $${state.balance} you have.`
                : `Carrying $${total}, forfeiting $${state.balance - total}.`;
            summary.classList.toggle('over', total > state.balance);
        };
        form.addEventListener('input', summarize);
        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            try {
                const result = await LeagueAPI.post('/rollover', { season: state.season, amounts: amounts() });
                render(result.state, result.message, false);
            } catch (err) {
                render(state, err.message, true);
            }
        });
        summarize();
    }

    async function initSeasonRollover() {
        if (!document.getElementById('seasonRollover')) return;
        if (typeof authManager === 'undefined' || !authManager.isAuthenticated() || !authManager.getTeam()) return;
        try {
            render(await LeagueAPI.get('/rollover'));
        } catch (err) {
            // Not switched on yet, or no rollover this season: nothing to show.
        }
    }

    document.addEventListener('DOMContentLoaded', initSeasonRollover);
})();
