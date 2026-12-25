/**
 * "Would you rather": a manager's own short run of head-to-head choices between two players he might
 * draft (/api/league/rater). Every manager gets different pairs; together the answers set the draft's
 * ranking and nothing else.
 */
(function () {
    const esc = (v) => LeagueAPI.esc(v);
    let state = null;
    let busy = false;
    let error = null;

    function age(birth) {
        if (!birth) return null;
        const years = (Date.now() - new Date(birth).getTime()) / (365.25 * 24 * 3600 * 1000);
        return Number.isFinite(years) ? Math.floor(years) : null;
    }

    function playerHTML(p) {
        const photo = (typeof getPlayerPhotoUrl === 'function' && getPlayerPhotoUrl(p, 180)) || '';
        const bits = [p.positions, p.mlb_team, age(p.birth_date) ? `age ${age(p.birth_date)}` : null].filter(Boolean).join(' · ');
        return `
            <button type="button" class="rater-pick" data-pick="${esc(p.upid)}" ${busy ? 'disabled' : ''}>
                ${photo ? `<img src="${esc(photo)}" alt="" width="90" height="90" loading="eager">` : ''}
                <span class="rater-name">${esc(p.name)}</span>
                <span class="rater-sub">${esc(bits)}</span>
            </button>`;
    }

    function render() {
        const host = document.getElementById('rater');
        if (!host) return;
        if (!state.pool) {
            host.innerHTML = '<p class="league-empty">There is no player rater open right now. One opens before each draft.</p>';
            return;
        }
        const p = state.progress;
        const done = p.answered >= p.target;
        const board = scoreboardHTML([{ label: 'Your picks', plates: [String(p.answered)], keys: [`of ${p.target}`] }],
            { cls: 'trade-board', label: 'Your progress' });
        const why = `<p class="rater-why">${esc(state.pool.label)}. Tap the player you would rather have on your team this season.
            Your pairs are different from everyone else's. Together the league's answers put the ${esc(state.pool.players)} players
            most likely to be drafted in order, and that order is the draft ranking (best available and autopick).
            <strong>Your answers are only used for the draft rankings.</strong> They don't touch your team, your big board or your picks.</p>`;
        let body;
        if (!state.pair) {
            body = `<p class="league-msg ok">${p.closed ? 'This rater is closed.' : 'That is every question there is for you.'} Thank you.</p>`;
        } else if (done && !state.more) {
            body = `<p class="league-msg ok">That is your ${esc(p.target)}. Thank you.</p>
                <p>More answers make the ranking better. <button type="button" class="league-btn" id="raterMore">Keep going</button></p>`;
        } else {
            body = `
                <div class="rater-pair">${playerHTML(state.pair[0])}<span class="rater-or">or</span>${playerHTML(state.pair[1])}</div>
                <p><button type="button" class="link-btn" id="raterSkip" ${busy ? 'disabled' : ''}>Skip this one, I can't choose</button></p>`;
        }
        host.innerHTML = `${board}${why}${error ? `<p class="league-msg error" role="status">${esc(error)}</p>` : ''}${body}`;
    }

    async function send(path, body) {
        if (busy) return;
        busy = true; error = null;
        render();
        try {
            Object.assign(state, await LeagueAPI.post(path, body));
        } catch (err) {
            error = err.message;
        }
        busy = false;
        render();
    }

    function onClick(event) {
        const el = event.target.closest('button');
        if (!el || !state || !state.pool) return;
        if (el.id === 'raterMore') { state.more = true; render(); return; }
        const [a, b] = state.pair || [];
        if (el.id === 'raterSkip') { send('/rater/skip', { pool_id: state.pool.pool_id, a: a.upid, b: b.upid }); return; }
        if (el.dataset.pick) {
            const winner = el.dataset.pick;
            send('/rater/choice', { pool_id: state.pool.pool_id, winner, loser: winner === a.upid ? b.upid : a.upid });
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const host = document.getElementById('rater');
        if (!host) return;
        if (typeof authManager === 'undefined' || !authManager.isAuthenticated() || !authManager.getTeam()) {
            host.innerHTML = '<p class="league-empty">Log in to make your picks. <a href="login.html">Log in</a></p>';
            return;
        }
        host.addEventListener('click', onClick);
        try {
            state = await LeagueAPI.get('/rater');
            render();
        } catch (err) {
            host.innerHTML = err.status === 503
                ? '<p class="league-empty">The player rater has not been switched on yet.</p>'
                : `<p class="league-msg error">${esc(err.message)}</p>`;
        }
    });
})();
