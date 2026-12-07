/**
 * The manager's roster-legality notice.
 *
 * A roster can go over a limit with no move by the manager (a reliever earns SP
 * eligibility, a prospect is graduated at the All-Star break). The team then has until
 * the next Monday to fix it. This shows a notice, embedded in the page, with the players
 * he can drop. After the deadline the team is locked, and the notice stays until he drops
 * one; nothing drops a player for him.
 *
 * The API refuses every roster and lineup action a locked team tries and says why. A page
 * that offers such an action calls RosterLegality.allow('do that') first, so the manager
 * gets the error next to the list of players he can drop:
 *
 *     if (window.RosterLegality && !RosterLegality.allow('change your lineup')) return;
 *
 * Add <div id="rosterLegality"></div> and this script to any manager page.
 */
(function () {
    const esc = (value) => LeagueAPI.esc(value);
    let lastError = '';
    let current = null;

    function violationHtml(v) {
        const when = v.past_due
            ? 'The Monday deadline has passed.'
            : `Fix it by ${esc(LeagueAPI.formatET(v.due_at))}.`;
        const list = v.candidates.length
            ? `<div class="roster-legal-pick">Choose a player to drop:</div>
               <ul class="roster-legal-list">${v.candidates.map((c) => `
                   <li>
                       <span class="roster-legal-name">${esc(c.name)}</span>
                       <span class="roster-legal-pos">${esc(c.positions)}</span>
                       <button class="league-btn danger" type="button" data-drop="${esc(c.upid)}" data-name="${esc(c.name)}">Drop</button>
                   </li>`).join('')}
               </ul>`
            : `<div class="roster-legal-pick">The only player you can add or activate is a catcher.
               If your roster is full, drop a player first.</div>`;
        return `
            <div class="roster-legal-violation">
                <div class="roster-legal-detail"><strong>${esc(v.detail)}</strong> <span>${when}</span></div>
                ${list}
            </div>`;
    }

    function render(state) {
        const host = document.getElementById('rosterLegality');
        if (!host) return;
        current = state;
        if (state.legal) {
            lastError = '';
            host.innerHTML = '';
            return;
        }
        const title = state.locked ? 'Your roster is locked' : 'Your roster is over a limit';
        const rule = state.locked
            ? 'You can\'t change your lineup or make any other roster move until you fix it.'
            : 'Until it is fixed, the only roster moves you can make are ones that fix it. After the deadline your roster and lineup are locked.';
        host.innerHTML = `
            <div class="roster-legal-card${state.locked ? ' locked' : ''}" role="alert" aria-label="${title}">
                <div class="roster-legal-title"><i class="fas fa-exclamation-triangle"></i> ${title}</div>
                ${lastError ? `<div class="league-msg error">${esc(lastError)}</div>` : ''}
                <p class="roster-legal-rule">${rule}</p>
                ${state.violations.map(violationHtml).join('')}
            </div>`;
        host.querySelectorAll('[data-drop]').forEach((button) => {
            button.addEventListener('click', () => drop(button, state));
        });
    }

    async function drop(button, state) {
        const name = button.dataset.name;
        if (!window.confirm(`Drop ${name}? He goes back to the free agent pool.`)) return;
        button.disabled = true;
        try {
            const result = await LeagueAPI.post('/roster/drop', { upid: button.dataset.drop });
            lastError = '';
            render(result.roster);
        } catch (err) {
            lastError = err.message;
            render(state);
        }
    }

    /**
     * False when the team is locked: shows the error in the notice and brings it into view.
     * The API is still what decides; this only saves the manager a refused request.
     */
    function allow(action) {
        if (!current || !current.locked) return true;
        lastError = `You can't ${action}: your roster is over a limit and the Monday deadline has passed. Drop a player below first.`;
        render(current);
        document.getElementById('rosterLegality').scrollIntoView({ behavior: 'smooth', block: 'start' });
        return false;
    }

    window.RosterLegality = { allow };

    async function initRosterLegality() {
        if (!document.getElementById('rosterLegality')) return;
        if (typeof authManager === 'undefined' || !authManager.isAuthenticated() || !authManager.getTeam()) return;
        try {
            render(await LeagueAPI.get('/roster/state'));
        } catch (err) {
            // Not switched on yet, or the API is down: nothing to show.
        }
    }

    document.addEventListener('DOMContentLoaded', initRosterLegality);
})();
