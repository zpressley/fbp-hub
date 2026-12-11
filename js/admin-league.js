/**
 * Admin portal: the League Calendar and League Rules tabs.
 *
 * Calendar: every date the system acts on (when PAD and KAP open and close, when each
 * WizBucks installment is paid, the regular season, the All-Star break). Times are league
 * time, Eastern.
 *
 * Rules: every limit and price. A rule changes only when one admin proposes it and a
 * different admin approves it; the API enforces that. Approval DMs every manager and
 * puts a banner on the home page for a week.
 */
(function () {
    const esc = (value) => LeagueAPI.esc(value);
    const myTeam = () => authManager.getTeam()?.abbreviation || '';

    function message(hostId, text, isError) {
        const host = document.getElementById(hostId);
        if (host) host.innerHTML = text ? `<div class="league-msg ${isError ? 'error' : 'ok'}">${esc(text)}</div>` : '';
    }

    // ------------------------------------------------------------------ calendar

    async function loadLeagueCalendar() {
        const rows = document.getElementById('leagueCalendarRows');
        if (!rows) return;
        let data;
        try {
            data = await LeagueAPI.get('/calendar');
        } catch (err) {
            rows.innerHTML = '';
            message('leagueCalendarStatus', err.message, true);
            return;
        }
        document.getElementById('leagueCalendarSeason').textContent = data.season;
        rows.innerHTML = data.entries.map((e) => `
            <form class="league-cal-row" data-window="${esc(e.window)}" data-season="${esc(data.season)}">
                <div class="league-cal-what">
                    <div class="league-cal-label">${esc(e.label)}</div>
                    <div class="league-cal-effect">${esc(e.effect)}</div>
                    <div class="league-cal-setby">${e.set_by ? `Set by ${esc(e.set_by)}` : 'Not set'}</div>
                </div>
                <label>Opens (ET)
                    <input type="datetime-local" class="form-input" name="opens_at" value="${esc(e.opens_at_et || '')}" required>
                </label>
                <label>Closes (ET)
                    <input type="datetime-local" class="form-input" name="closes_at" value="${esc(e.closes_at_et || '')}" required>
                </label>
                <div class="league-cal-actions">
                    <button class="btn-sm btn-primary" type="submit">Save</button>
                    ${e.opens_at ? '<button class="btn-sm btn-danger" type="button" data-clear>Close / remove</button>' : ''}
                </div>
            </form>`).join('');

        rows.querySelectorAll('form').forEach((form) => {
            const name = form.dataset.window;
            form.addEventListener('submit', async (event) => {
                event.preventDefault();
                try {
                    const out = await LeagueAPI.put(`/calendar/${name}`, {
                        season: Number(form.dataset.season),
                        opens_at: form.elements.opens_at.value,
                        closes_at: form.elements.closes_at.value,
                    });
                    await loadLeagueCalendar();
                    message('leagueCalendarStatus', out.message, false);
                } catch (err) {
                    message('leagueCalendarStatus', err.message, true);
                }
            });
            form.querySelector('[data-clear]')?.addEventListener('click', async () => {
                if (!window.confirm(`Close ${name} now? If it has not opened yet it is removed from the calendar.`)) return;
                try {
                    const out = await LeagueAPI.del(`/calendar/${name}?season=${form.dataset.season}`);
                    await loadLeagueCalendar();
                    message('leagueCalendarStatus', out.message, false);
                } catch (err) {
                    message('leagueCalendarStatus', err.message, true);
                }
            });
        });
    }

    // --------------------------------------------------------------------- rules

    function proposalHtml(p) {
        const mine = p.proposed_by === myTeam();
        return `
            <div class="league-proposal" data-id="${p.id}">
                <div class="league-proposal-what">
                    <strong>${esc(p.label)}</strong>: ${esc(p.old_value)} <i class="fas fa-arrow-right"></i> <strong>${esc(p.new_value)}</strong>
                    <div class="league-proposal-reason">${esc(p.reason)}</div>
                    <div class="league-proposal-meta">Proposed by ${esc(p.proposed_by)} on ${esc(LeagueAPI.formatET(p.proposed_at))}</div>
                </div>
                <div class="league-proposal-actions">
                    ${mine
                        ? '<span class="league-proposal-note">Needs a second admin</span>'
                        : '<button class="btn-sm btn-primary" type="button" data-decide="approve">Approve</button>'}
                    <button class="btn-sm btn-danger" type="button" data-decide="reject">${mine ? 'Withdraw' : 'Reject'}</button>
                </div>
            </div>`;
    }

    function ruleRowHtml(rule, index) {
        const whole = !(rule.table === 'prospect_limits' && rule.column === 'ip');
        return `
            <div class="league-rule" data-index="${index}">
                <div class="league-rule-line">
                    <span class="league-rule-label">${esc(rule.label)}</span>
                    <span class="league-rule-value">${esc(rule.value)}</span>
                    <button class="btn-sm btn-secondary" type="button" data-propose>Propose change</button>
                </div>
                <form class="league-rule-form" hidden>
                    <label>New value
                        <input type="number" class="form-input" name="new_value" min="0" step="${whole ? 1 : 'any'}" required>
                    </label>
                    <label class="league-rule-reason">Reason (every manager will read this)
                        <input type="text" class="form-input" name="reason" maxlength="300" required>
                    </label>
                    <button class="btn-sm btn-primary" type="submit">Send to a second admin</button>
                </form>
            </div>`;
    }

    async function loadLeagueRules() {
        const host = document.getElementById('leagueRules');
        if (!host) return;
        let data;
        try {
            data = await LeagueAPI.get('/rules');
        } catch (err) {
            host.innerHTML = '';
            document.getElementById('leagueProposals').innerHTML = '';
            message('leagueRulesStatus', err.message, true);
            return;
        }

        const proposals = document.getElementById('leagueProposals');
        proposals.innerHTML = data.proposed.length
            ? data.proposed.map(proposalHtml).join('')
            : '<p class="league-empty">No open proposals.</p>';
        proposals.querySelectorAll('[data-decide]').forEach((button) => {
            button.addEventListener('click', async () => {
                const approve = button.dataset.decide === 'approve';
                const id = button.closest('.league-proposal').dataset.id;
                const warning = approve
                    ? 'Approve this rule change? It takes effect now, every manager gets a Discord DM, and the home page shows it for a week.'
                    : 'Reject this proposal?';
                if (!window.confirm(warning)) return;
                try {
                    const out = await LeagueAPI.post(`/rules/changes/${id}/decision`, { approve });
                    await loadLeagueRules();
                    message('leagueRulesStatus', out.message, false);
                } catch (err) {
                    message('leagueRulesStatus', err.message, true);
                }
            });
        });

        const groups = [];
        data.rules.forEach((rule, index) => {
            let group = groups.find((g) => g.name === rule.group);
            if (!group) groups.push(group = { name: rule.group, rows: [] });
            group.rows.push(ruleRowHtml(rule, index));
        });
        host.innerHTML = groups.map((g) => `
            <details class="league-rule-group" ${g.name === 'Roster limits' ? 'open' : ''}>
                <summary>${esc(g.name)} <span>${g.rows.length}</span></summary>
                ${g.rows.join('')}
            </details>`).join('');

        host.querySelectorAll('.league-rule').forEach((row) => {
            const rule = data.rules[Number(row.dataset.index)];
            const form = row.querySelector('form');
            row.querySelector('[data-propose]').addEventListener('click', () => { form.hidden = !form.hidden; });
            form.addEventListener('submit', async (event) => {
                event.preventDefault();
                try {
                    const out = await LeagueAPI.post('/rules/changes', {
                        table: rule.table,
                        column: rule.column,
                        key: rule.key,
                        new_value: Number(form.elements.new_value.value),
                        reason: form.elements.reason.value,
                    });
                    await loadLeagueRules();
                    message('leagueRulesStatus', out.message, false);
                } catch (err) {
                    message('leagueRulesStatus', err.message, true);
                }
            });
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        document.querySelector('.admin-tab[data-tab="calendar"]')?.addEventListener('click', loadLeagueCalendar);
        document.querySelector('.admin-tab[data-tab="rules"]')?.addEventListener('click', loadLeagueRules);
    });
})();
