/**
 * Admin Rater tab: open a "would you rather" player rater, invite the league, watch the answers come in,
 * close it, and load its order into a draft as that draft's ranking. The API checks the admin role and
 * builds the pool and the ranking; this only draws what it returns.
 */
(function () {
    const esc = (v) => LeagueAPI.esc(v);
    const SHOWN = 50;
    const S = {
        pools: null, drafts: [], id: null, summary: null, showAll: false,
        form: { pool_id: '', label: '', top: 200, draft_id: '', target: 20 }, preview: null,
        applyDraft: '', check: null, error: null,
    };

    function message(text, isError) {
        const host = document.getElementById('adminRaterStatus');
        if (host) host.innerHTML = text ? `<div class="league-msg ${isError ? 'error' : 'ok'}" role="status">${esc(text)}</div>` : '';
    }

    const draftOptions = (chosen, none) => `${none ? `<option value="">${esc(none)}</option>` : ''}${S.drafts.map((d) => `<option value="${esc(d.draft_id)}" ${d.draft_id === chosen ? 'selected' : ''}>${esc(d.draft_id)} (${esc(d.status.replace('_', ' '))})</option>`).join('')}`;

    function openHTML() {
        const f = S.form;
        const p = S.preview;
        return `
            <h4>Open a rater</h4>
            <p class="league-admin-note">The pool is the best-ranked players on no team: the players likely to be drafted. Choose a draft to keep it to players that draft allows. Open it after the keeper deadline.</p>
            <form class="rater-form" id="raterOpen">
                <label>Name <input class="league-input" name="pool_id" value="${esc(f.pool_id)}" placeholder="keeper-2027" pattern="[A-Za-z0-9_\\-]+" title="Letters, numbers, dashes" required></label>
                <label>What managers see <input class="league-input" name="label" value="${esc(f.label)}" placeholder="Keeper Draft" required></label>
                <label>How many players <input class="league-input" name="top" type="number" min="2" max="1000" value="${esc(f.top)}" required></label>
                <label>Only players this draft allows <select class="league-input" name="draft_id">${draftOptions(f.draft_id, 'Any draft')}</select></label>
                <label>Picks per manager <input class="league-input" name="target" type="number" min="1" max="100" value="${esc(f.target)}" required></label>
                <div class="trade-actions">
                    <button class="league-btn" type="submit" name="go" value="preview">Preview the pool</button>
                    <button class="league-btn" type="submit" name="go" value="open">Open rater</button>
                </div>
            </form>
            ${p ? `<p class="rater-line"><strong>${p.count} players would be in the pool.</strong> Nothing is saved by a preview.${p.count < Number(f.top) ? ` That is fewer than the ${esc(f.top)} asked for: nobody else is ranked and available.` : ''}</p>
                <ol class="rater-rows rater-preview">${p.players.map((x, n) => `<li><span class="num">${n + 1}</span><span>${esc(x.name)}</span></li>`).join('')}</ol>` : ''}`;
    }

    function poolHTML() {
        const s = S.summary;
        if (!s) return S.id ? '<p class="league-empty">Loading…</p>' : '';
        const pool = s.pool;
        const closed = Boolean(pool.closed_at);
        const done = s.teams.filter((t) => t.answered >= pool.target).length;
        const rows = S.showAll ? s.ranking : s.ranking.slice(0, SHOWN);
        const c = S.check;
        return `
            <p class="rater-line"><strong>${esc(pool.label)}</strong> (${esc(pool.pool_id)}): ${s.ranking.length} players, ${pool.target} picks per manager.
                ${closed ? `Closed ${esc(LeagueAPI.formatET(pool.closed_at))}.` : `Open since ${esc(LeagueAPI.formatET(pool.created_at))}.`}</p>
            <h4>Invites</h4>
            <p class="rater-line">${s.invites.queued ? `${s.invites.queued} Discord invites queued, ${s.invites.sent} sent so far.` : 'No invites have gone out.'}
                Each manager gets one DM with the link to his own questions.</p>
            <div class="trade-actions">
                <button type="button" class="league-btn" data-rater="invite" ${closed ? 'disabled' : ''}>Send the Discord invites</button>
                <button type="button" class="league-btn danger" data-rater="close" ${closed ? 'disabled' : ''}>Close rater</button>
            </div>
            <h4>Answers</h4>
            <p class="rater-line">${done} of ${s.teams.length} teams have made their ${pool.target} picks.</p>
            <ul class="rater-rows rater-teams">${s.teams.map((t) => `<li><span>${esc(t.team)}</span><span class="num">${t.answered} of ${pool.target}</span></li>`).join('')}</ul>
            <h4>Load the result into a draft</h4>
            <p class="league-admin-note">Makes this order the draft's ranking (best available and autopick): the rated players first, then the rest of the ranking file, leaving out anyone the draft does not allow. It replaces any ranking the draft already has. Check it first.</p>
            <form class="rater-form" id="raterApply">
                <label>Draft <select class="league-input" name="draft_id" required>${draftOptions(S.applyDraft, S.drafts.length ? '' : 'No draft is set up yet')}</select></label>
                <div class="trade-actions">
                    <button class="league-btn" type="submit" name="go" value="check" ${S.drafts.length ? '' : 'disabled'}>Check</button>
                    <button class="league-btn danger" type="submit" name="go" value="save" ${c && !c.saved && !c.unmatched.length && c.draft_id === S.applyDraft ? '' : 'disabled'}>Save as the draft's ranking</button>
                </div>
            </form>
            ${c ? `<p class="league-msg ${c.unmatched.length ? 'error' : 'ok'}" role="status">${c.rated} rated players first, ${c.rows} in all: ${c.matched} matched, ${c.unmatched.length} not matched.
                    ${c.saved ? `Saved as the ranking for ${esc(c.draft_id)}.` : (c.unmatched.length ? 'Nothing can be saved until every row matches.' : 'Nothing is saved yet.')}</p>
                ${c.unmatched.length ? `<ul class="trade-issues">${c.unmatched.slice(0, 30).map((u) => `<li class="over">UPID ${esc(u.row.upid)}: ${esc(u.reason)}</li>`).join('')}</ul>` : ''}` : ''}
            <h4>The order so far</h4>
            <p class="league-admin-note">Worked out from every answer so far. "Started" is the player's place before anyone answered.</p>
            <ol class="rater-rows rater-order">${rows.map((r) => `<li><span class="num">${r.rank}</span><span>${esc(r.name)}</span>
                <span class="rater-sub">started ${r.seed_rank}${r.compared ? `, in ${r.compared} answer${r.compared === 1 ? '' : 's'}` : ''}</span></li>`).join('')}</ol>
            ${s.ranking.length > SHOWN ? `<button type="button" class="link-btn" data-rater="all">${S.showAll ? `Show the first ${SHOWN}` : `Show all ${s.ranking.length}`}</button>` : ''}`;
    }

    function render() {
        const host = document.getElementById('adminRater');
        if (!host) return;
        if (S.error) { host.innerHTML = `<p class="league-empty">${esc(S.error)}</p>`; return; }
        if (!S.pools) { host.innerHTML = '<p class="league-empty">Loading…</p>'; return; }
        const pick = S.pools.length
            ? `<label class="rater-which">Rater <select class="league-input" id="raterWhich">${S.pools.map((p) => `<option value="${esc(p.pool_id)}" ${p.pool_id === S.id ? 'selected' : ''}>${esc(p.label)} (${esc(p.pool_id)}), ${p.closed_at ? 'closed' : 'open'}</option>`).join('')}</select></label>`
            : '<p class="league-empty">No rater has been opened yet. Open one below.</p>';
        host.innerHTML = `<h4>Raters</h4>${pick}${poolHTML()}${openHTML()}`;
    }

    async function loadSummary() {
        S.summary = null;
        if (S.id) S.summary = await LeagueAPI.get(`/rater/admin/${encodeURIComponent(S.id)}`);
    }

    async function load() {
        try {
            const [pools, drafts] = await Promise.all([LeagueAPI.get('/rater/admin/pools'), LeagueAPI.get('/draft')]);
            S.error = null;
            S.pools = pools.pools;
            S.drafts = drafts.drafts;
            if (!S.pools.some((p) => p.pool_id === S.id)) S.id = (S.pools.find((p) => !p.closed_at) || S.pools[0] || { pool_id: null }).pool_id;
            if (!S.drafts.some((d) => d.draft_id === S.applyDraft)) S.applyDraft = S.drafts.length ? S.drafts[0].draft_id : '';
            await loadSummary();
        } catch (err) {
            S.error = err.status === 503 ? 'The league database is not switched on yet.' : err.message;
        }
        render();
    }

    async function act(fn, done) {
        try {
            const text = await fn();
            message(typeof text === 'string' ? text : done, false);
        } catch (err) {
            message(err.message, true);
        }
        await load();
    }

    const path = (tail) => `/rater/admin/${encodeURIComponent(S.id)}/${tail}`;

    function onClick(event) {
        const el = event.target.closest('button[data-rater]');
        if (!el) return;
        const what = el.dataset.rater;
        if (what === 'all') { S.showAll = !S.showAll; render(); return; }
        if (what === 'invite') {
            act(async () => {
                const out = await LeagueAPI.post(path('invite'));
                return out.queued ? `Invites queued for ${out.queued} teams. The bot sends them as Discord DMs.` : 'Every team already has its invite for this rater.';
            });
        } else if (what === 'close') {
            if (!window.confirm(`Close ${S.id}? Managers can no longer answer, and it cannot be opened again.`)) return;
            act(() => LeagueAPI.post(path('close')), `Rater ${S.id} closed.`);
        }
    }

    function onSubmit(event) {
        const form = event.target;
        event.preventDefault();
        const go = event.submitter ? event.submitter.value : '';
        if (form.id === 'raterOpen') {
            const f = S.form;
            ['pool_id', 'label', 'draft_id'].forEach((k) => { f[k] = form.elements[k].value.trim(); });
            f.top = Number(form.elements.top.value);
            f.target = Number(form.elements.target.value);
            const build = { top: f.top, draft_id: f.draft_id || null };
            if (go === 'preview') {
                act(async () => { S.preview = await LeagueAPI.post('/rater/admin/preview', build); });
            } else {
                act(async () => {
                    const out = await LeagueAPI.post('/rater/admin/pool', { ...build, pool_id: f.pool_id, label: f.label, target: f.target });
                    S.id = out.pool_id;
                    S.preview = null;
                    S.check = null;
                    S.form = { ...f, pool_id: '', label: '' };
                    return `Rater ${out.pool_id} opened with ${out.players} players. Send the invites when you are ready.`;
                });
            }
        } else if (form.id === 'raterApply') {
            S.applyDraft = form.elements.draft_id.value;
            const save = go === 'save';
            act(async () => {
                const out = await LeagueAPI.post(path('apply'), { draft_id: S.applyDraft, dry_run: !save });
                S.check = { ...out, draft_id: S.applyDraft };
                return save && out.saved ? `The ranking for ${S.applyDraft} is now this rater's order.` : '';
            });
        }
    }

    function onChange(event) {
        const el = event.target;
        if (el.id === 'raterWhich') {
            S.id = el.value; S.check = null; S.showAll = false;
            message('', false);
            loadSummary().then(render).catch((err) => message(err.message, true));
            render();
        } else if (el.name === 'draft_id' && el.form && el.form.id === 'raterApply') {
            S.applyDraft = el.value;
            render();
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        const tab = document.querySelector('.admin-tab[data-tab="rater"]');
        const host = document.getElementById('adminRater');
        if (!tab || !host) return;
        tab.addEventListener('click', load);
        host.addEventListener('click', onClick);
        host.addEventListener('submit', onSubmit);
        host.addEventListener('change', onChange);
    });
})();
