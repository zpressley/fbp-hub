/**
 * Admin portal: the UPID registry tab.
 *
 * One player, one UPID. This page is where an admin settles the cases the system will not
 * guess at: a player a feed sent that matched nobody, and pairs of records that look like
 * the same person. Every rule is enforced by the API (refusals come back as messages); the
 * older UPID always survives a merge.
 */
(function () {
    const esc = (value) => LeagueAPI.esc(value);
    const $ = (id) => document.getElementById(id);

    function say(hostId, text, isError) {
        const host = $(hostId);
        if (host) host.innerHTML = text ? `<div class="league-msg ${isError ? 'error' : 'ok'}">${esc(text)}</div>` : '';
    }

    function card(p, actions = '') {
        const owner = p.team_abbr ? `${esc(p.team_abbr)} · ${esc(p.contract || '')}` : 'Unowned';
        const names = (p.aliases || []).filter((a) => a.toLowerCase() !== (p.name || '').toLowerCase());
        return `
            <div class="registry-card" data-upid="${esc(p.upid)}">
                <div class="registry-card-head">
                    <span class="registry-name">${esc(p.name)}</span>
                    <span class="registry-upid">UPID ${esc(p.upid)}</span>
                </div>
                <div class="registry-facts">
                    ${esc(p.mlb_team || 'No team')} · ${esc(p.positions || 'No position')} · ${owner}
                    ${p.approved_duplicate ? ' · <strong>Approved duplicate</strong>' : ''}
                    ${p.merged_into ? ` · <strong>Merged into ${esc(p.merged_into)}</strong>` : ''}
                </div>
                ${names.length ? `<div class="registry-facts">Also seen as: ${names.map(esc).join(', ')}</div>` : ''}
                <div class="registry-facts">MLB ${esc(p.mlb_id || 'none')} · Yahoo ${esc(p.yahoo_id || 'none')}</div>
                ${actions ? `<div class="registry-actions">${actions}</div>` : ''}
            </div>`;
    }

    // ------------------------------------------------------------- review queue

    async function loadQueue() {
        let items;
        try {
            items = (await LeagueAPI.get('/upid/queue')).items;
        } catch (err) {
            say('registryStatus', err.message, true);
            return;
        }
        $('registryQueueCount').textContent = `(${items.length})`;
        $('registryQueue').innerHTML = items.length ? items.map((item) => `
            <div class="registry-group" data-queue="${item.id}">
                <div class="registry-group-head">
                    <strong>${esc(item.name_raw)}</strong>
                    ${esc(item.mlb_team || 'no team')} · ${esc(item.position || 'no position')}
                    · from ${esc(item.source)} · seen ${item.seen_count} time${item.seen_count === 1 ? '' : 's'}
                </div>
                ${item.candidates.map((c) => card(c,
                    `<button class="league-btn" type="button" data-link="${esc(c.upid)}">This is him</button>`)).join('')
                    || '<p class="league-admin-note">No similar name on record.</p>'}
                <div class="registry-actions">
                    <button class="league-btn" type="button" data-new='${esc(JSON.stringify(item))}'>New player</button>
                    <button class="league-btn danger" type="button" data-ignore>Ignore</button>
                </div>
            </div>`).join('') : '<p class="league-admin-note">Nothing is waiting.</p>';
    }

    async function decide(queueId, decision, upid) {
        try {
            await LeagueAPI.post(`/upid/queue/${queueId}/decision`, { decision, upid });
            say('registryStatus', decision === 'ignored' ? 'Ignored.' : `Linked to UPID ${upid}.`);
            await loadQueue();
        } catch (err) {
            say('registryStatus', err.message, true);
        }
    }

    function onQueueClick(event) {
        const group = event.target.closest('[data-queue]');
        if (!group) return;
        const queueId = group.dataset.queue;
        if (event.target.dataset.link) return decide(queueId, 'linked', event.target.dataset.link);
        if ('ignore' in event.target.dataset) return decide(queueId, 'ignored');
        if (event.target.dataset.new) {
            const item = JSON.parse(event.target.dataset.new);
            const form = $('registryAddForm');
            form.name.value = item.name_raw;
            form.team.value = item.mlb_team || '';
            form.position.value = item.position || '';
            form.mlb_id.value = item.external_ids.mlb || '';
            form.yahoo_id.value = item.external_ids.yahoo || '';
            form.fangraphs_id.value = item.external_ids.fangraphs || '';
            form.dataset.queue = queueId;
            form.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }

    // --------------------------------------------------------------- duplicates

    let dupesShown = 10;

    async function loadDupes() {
        let groups;
        try {
            groups = (await LeagueAPI.get('/upid/duplicates')).groups;
        } catch (err) {
            say('registryStatus', err.message, true);
            return;
        }
        $('registryDupesCount').textContent = `(${groups.length})`;
        const total = groups.length;
        groups = groups.slice(0, dupesShown);
        // A group can hold several different players who share a name, so nothing here assumes
        // the whole group is one person: the admin says which two records are the same.
        $('registryDupes').innerHTML = groups.length ? groups.map((g) => `
            <div class="registry-group" data-upids="${esc(g.players.map((p) => p.upid).join(','))}">
                <div class="registry-group-head">They share: ${g.shares.map(esc).join('; ')}</div>
                <div class="registry-pair">${g.players.map((p) => card(p, `
                    <select class="league-input" data-same-as aria-label="Same player as">
                        ${g.players.filter((o) => o.upid !== p.upid).map((o) =>
                            `<option value="${esc(o.upid)}">UPID ${esc(o.upid)} ${esc(o.name)}, ${esc(o.mlb_team || 'no team')}</option>`).join('')}
                    </select>
                    <button class="league-btn" type="button" data-merge="${esc(p.upid)}">Same player: merge</button>`)).join('')}</div>
                <div class="registry-actions">
                    <button class="league-btn" type="button" data-different>All different players</button>
                </div>
            </div>`).join('') + (total > dupesShown
            ? `<button class="league-btn" type="button" data-more>Show 10 more (${total - dupesShown} left)</button>` : '')
            : '<p class="league-admin-note">No suspected duplicates.</p>';
    }

    async function onDupesClick(event) {
        if ('more' in event.target.dataset) {
            dupesShown += 10;
            return loadDupes();
        }
        const group = event.target.closest('[data-upids]');
        if (!group) return;
        const upids = group.dataset.upids.split(',');
        try {
            if (event.target.dataset.merge) {
                const one = event.target.dataset.merge;
                const other = event.target.closest('.registry-card').querySelector('[data-same-as]').value;
                const [older, newer] = [one, other].sort((x, y) => Number(x) - Number(y));
                if (!confirm(`UPID ${one} and UPID ${other} are the same player? Everything on ${newer} moves to ${older}, the older UPID. This cannot be undone.`)) return;
                const out = await LeagueAPI.post('/upid/merge', { upid_a: one, upid_b: other });
                say('registryStatus', out.message);
            } else if ('different' in event.target.dataset) {
                for (const upid of upids) await LeagueAPI.post(`/upid/${upid}/approved-duplicate`, { approved: true });
                say('registryStatus', 'Marked as different players. Keep their teams and positions up to date.');
            } else {
                return;
            }
            await loadDupes();
        } catch (err) {
            say('registryStatus', err.message, true);
        }
    }

    // -------------------------------------------------------------- search, edit

    async function search(event) {
        if (event) event.preventDefault();
        const q = $('registrySearchInput').value.trim();
        if (!q) return;
        try {
            const players = (await LeagueAPI.get(`/upid/search?q=${encodeURIComponent(q)}`)).players;
            $('registryResults').innerHTML = players.length ? players.map((p) => card(p, p.merged_into ? '' : `
                <input class="league-input" placeholder="Another spelling" data-alias-input>
                <button class="league-btn" type="button" data-alias>Add spelling</button>
                <button class="league-btn" type="button" data-approved="${p.approved_duplicate ? '0' : '1'}">
                    ${p.approved_duplicate ? 'Not a shared name' : 'Shares his name with another player'}</button>
                <input class="league-input" placeholder="Other UPID" data-merge-input inputmode="numeric">
                <button class="league-btn" type="button" data-merge-with>Merge with it</button>
                <button class="league-btn" type="button" data-history>History</button>
                <div class="registry-history" hidden></div>`)).join('')
                : '<p class="league-admin-note">Nobody on record matches that.</p>';
        } catch (err) {
            say('registryStatus', err.message, true);
        }
    }

    async function onResultsClick(event) {
        const el = event.target.closest('button');
        const box = event.target.closest('[data-upid]');
        if (!el || !box) return;
        const upid = box.dataset.upid;
        try {
            if ('alias' in el.dataset) {
                const alias = box.querySelector('[data-alias-input]').value.trim();
                if (!alias) return;
                await LeagueAPI.post(`/upid/${upid}/alias`, { alias });
                say('registryStatus', `Saved "${alias}" on UPID ${upid}.`);
            } else if (el.dataset.approved) {
                await LeagueAPI.post(`/upid/${upid}/approved-duplicate`, { approved: el.dataset.approved === '1' });
                say('registryStatus', 'Saved.');
            } else if ('mergeWith' in el.dataset) {
                const other = box.querySelector('[data-merge-input]').value.trim();
                if (!other) return;
                if (!confirm(`Merge UPID ${upid} and UPID ${other}? The older UPID survives and takes everything. This cannot be undone.`)) return;
                say('registryStatus', (await LeagueAPI.post('/upid/merge', { upid_a: upid, upid_b: other })).message);
            } else if ('history' in el.dataset) {
                const host = box.querySelector('.registry-history');
                const rec = await LeagueAPI.get(`/upid/${upid}`);
                host.hidden = false;
                host.innerHTML = `
                    <div class="registry-facts">Outside IDs: ${rec.external_ids.map((x) => `${esc(x.source)} ${esc(x.external_id)}`).join(', ') || 'none'}</div>
                    ${rec.audit.map((a) => `<div class="registry-facts">${esc(LeagueAPI.formatET(a.at))} · ${esc(a.by)} · ${esc(a.action)}</div>`).join('')
                        || '<div class="registry-facts">No changes recorded.</div>'}`;
                return;
            } else {
                return;
            }
            await search();
        } catch (err) {
            say('registryStatus', err.message, true);
        }
    }

    // ------------------------------------------------------------------- create

    async function create(event) {
        event.preventDefault();
        const form = event.target;
        // One id per attempt at this player: a double tap or a retry returns the same UPID.
        form.dataset.request = form.dataset.request || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const body = { request_id: form.dataset.request, different_player: form.different_player.checked };
        ['name', 'team', 'position', 'player_type', 'mlb_id', 'yahoo_id', 'fangraphs_id'].forEach((field) => {
            const value = form[field].value.trim();
            if (value) body[field] = value;
        });
        try {
            const out = await LeagueAPI.post('/upid', body);
            say('registryAddStatus', out.message);
            if (form.dataset.queue) await decide(form.dataset.queue, 'created', out.upid);
            form.reset();
            delete form.dataset.request;
            delete form.dataset.queue;
        } catch (err) {
            say('registryAddStatus', err.message, true);
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        if (!$('registryQueue')) return;
        document.querySelector('.admin-tab[data-tab="upid"]')?.addEventListener('click', () => { loadQueue(); loadDupes(); });
        $('registryQueue').addEventListener('click', onQueueClick);
        $('registryDupes').addEventListener('click', onDupesClick);
        $('registryResults').addEventListener('click', onResultsClick);
        $('registrySearchForm').addEventListener('submit', search);
        $('registryAddForm').addEventListener('submit', create);
        $('registryAddForm').addEventListener('input', (e) => { if (e.target.name === 'name') delete e.currentTarget.dataset.request; });
    });
})();
