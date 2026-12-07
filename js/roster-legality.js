/**
 * The manager's roster-legality notice.
 *
 * A roster can go over a limit with no move by the manager (a reliever earns SP
 * eligibility, a prospect is graduated at the All-Star break). The team then has until
 * the next Monday to fix it. Before the deadline this shows a notice with the players
 * he can drop; after it, the same list as a prompt that stays up until he drops one.
 *
 * Add <div id="rosterLegality"></div> and this script to any manager page.
 */
(function () {
    const esc = (value) => LeagueAPI.esc(value);
    let lastError = '';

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
            : '<div class="roster-legal-pick">Add a player at that position to your active roster to fix it.</div>';
        return `
            <div class="roster-legal-violation">
                <div class="roster-legal-detail"><strong>${esc(v.detail)}</strong> <span>${when}</span></div>
                ${list}
            </div>`;
    }

    function render(state) {
        const host = document.getElementById('rosterLegality');
        if (!host) return;
        if (state.legal) {
            host.innerHTML = '';
            host.className = '';
            return;
        }
        const title = state.locked ? 'Your roster is locked' : 'Your roster is over a limit';
        const rule = state.locked
            ? 'You can\'t change your lineup or make any other roster move until you fix it.'
            : 'Until it is fixed, the only roster moves you can make are ones that fix it. After the deadline your roster and lineup are locked.';
        host.className = state.locked ? 'roster-legal-overlay' : '';
        host.innerHTML = `
            <div class="roster-legal-card${state.locked ? ' locked' : ''}" role="${state.locked ? 'alertdialog' : 'alert'}" aria-label="${title}">
                <div class="roster-legal-title"><i class="fas fa-exclamation-triangle"></i> ${title}</div>
                <p class="roster-legal-rule">${rule}</p>
                ${state.violations.map(violationHtml).join('')}
                ${lastError ? `<div class="league-msg error">${esc(lastError)}</div>` : ''}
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
