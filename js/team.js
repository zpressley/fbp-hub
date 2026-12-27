/**
 * The team page's daily lineup (team.html?team=WAR), on /api/league/team (Spec 07).
 *
 * Anyone logged in can look at any team. The team's own manager (and an admin) can change it: tap a
 * player, every slot he can fill is outlined, tap one and he moves there. Whoever was in it swaps into
 * his old spot if he fits there, and goes to the bench if not. Nothing is saved until "Save lineup",
 * which sends the whole day with the version it was loaded at. The API decides everything; this page
 * only saves the manager a refused request.
 */
(function () {
    const esc = (v) => LeagueAPI.esc(v);
    const PITCHING = ['SP', 'RP'];
    let abbr = null;      // the team on screen
    let mine = false;     // it is the logged-in manager's own team
    let data = null;      // the API's last answer for the day
    let cells = {};       // the lineup being edited: 'OF:2' -> upid
    let picked = null;    // the player being moved
    let busy = false;
    let note = null;      // { text, kind: 'ok' | 'error' }

    const host = () => document.getElementById('team');
    const key = (s) => `${s.slot_code}:${s.slot_index}`;
    const codeOf = (k) => k.split(':')[0];
    const typeOf = (code) => data.slot_types.find((t) => t.code === code);
    const player = (upid) => data.players.find((p) => p.upid === upid);
    const canEdit = () => !!(data && data.can_edit && data.lineup);

    function serverCells() {
        const out = {};
        (data.lineup ? data.lineup.slots : []).forEach((s) => { if (s.upid) out[key(s)] = s.upid; });
        return out;
    }

    function grid() {
        const out = [];
        data.slot_types.forEach((t) => { for (let i = 1; i <= t.count; i += 1) out.push(`${t.code}:${i}`); });
        return out;
    }

    function changes() {
        const was = serverCells();
        return grid().filter((k) => (was[k] || null) !== (cells[k] || null)).length;
    }

    const slotOf = (upid) => Object.keys(cells).find((k) => cells[k] === upid) || null;

    /** His game has started, or the API already holds him locked: he stays where he is today. */
    function isLocked(upid) {
        const p = player(upid);
        if (p && p.game && p.game.started) return true;
        return data.lineup.slots.some((s) => s.upid === upid && s.locked_at);
    }

    function fits(upid, code) {
        const t = typeOf(code);
        if (!t.is_starting) return true;
        const p = player(upid);
        return !!p && p.eligible.some((pos) => t.accepts.includes(pos));
    }

    const emptyBench = () => grid().find((k) => !typeOf(codeOf(k)).is_starting && !cells[k]) || null;

    /** The slots `upid` can be moved to right now. */
    function targets(upid) {
        const from = slotOf(upid);
        const bench = emptyBench();
        const fromStarting = !!from && typeOf(codeOf(from)).is_starting;
        return grid().filter((k) => {
            if (k === from || !fits(upid, codeOf(k))) return false;
            const starting = typeOf(codeOf(k)).is_starting;
            const there = cells[k];
            if (!there) return starting || k === bench;               // one empty bench row is enough
            if (isLocked(there)) return false;
            const swapsBack = !!from && fits(there, codeOf(from));
            return starting ? (swapsBack || !!bench) : (fromStarting && swapsBack);
        });
    }

    function move(upid, to) {
        const from = slotOf(upid);
        const there = cells[to];
        if (from) delete cells[from];
        cells[to] = upid;
        if (!there) return;
        if (from && fits(there, codeOf(from))) { cells[from] = there; return; }
        const bench = emptyBench();
        if (bench) cells[bench] = there;
    }

    // ------------------------------------------------------------------ drawing

    function gameText(p) {
        const g = p.game;
        if (!g) return 'No game';
        if (g.status === 'postponed') return 'Postponed';
        const t = LeagueAPI.etParts(g.start_time);
        const clock = `${t.hour % 12 || 12}:${String(t.minute).padStart(2, '0')} ${t.hour < 12 ? 'AM' : 'PM'} ET`;
        return `${clock} ${g.at_home ? 'vs' : 'at'} ${g.opponent}${g.probable ? ', probable starter' : ''}`;
    }

    function whoHTML(p, starting, reserve) {
        const pos = p.eligible.length ? `<span class="lu-pos">${esc(p.eligible.join(' '))}</span>` : 'No positions yet';
        const sub = [pos, esc(p.mlb_team || ''), data.lineup && !reserve ? esc(gameText(p)) : ''].filter(Boolean).join(' · ');
        let alert = '';
        if (starting && p.mlb_status === 'il') alert = 'MLB lists him on the injured list';
        if (starting && p.mlb_status === 'minors') alert = 'MLB lists him in the minors';
        return `<span class="lu-who"><span class="lu-name">${esc(p.name)}</span><span class="lu-sub">${sub}</span>
            ${alert ? `<span class="lu-alert">${alert}</span>` : ''}</span>`;
    }

    function rowHTML(k, label, upid, open) {
        const starting = k ? typeOf(codeOf(k)).is_starting : false;
        const p = upid ? player(upid) : null;
        const locked = !!p && isLocked(upid);
        const isTarget = !!k && open.includes(k);
        const cls = ['lu-row', starting ? 'starting' : '', p ? '' : 'empty', locked ? 'locked' : '',
            upid && upid === picked ? 'picked' : '', isTarget ? 'target' : ''].filter(Boolean).join(' ');
        const who = p ? whoHTML(p, starting)
            : `<span class="lu-who"><span class="lu-name">${starting ? 'Empty' : 'Open bench spot'}</span></span>`;
        let state = '';
        if (isTarget) state = p ? 'Swap' : 'Move here';
        else if (locked) state = 'Locked';
        const inner = `<span class="lu-slot">${esc(label)}</span>${who}<span class="lu-state">${state}</span>`;
        if (!canEdit()) return `<li><div class="${cls}">${inner}</div></li>`;
        const dead = busy || (!isTarget && (!p || locked));
        return `<li><button type="button" class="${cls}" data-slot="${esc(k || '')}" data-upid="${esc(upid || '')}"
            ${dead ? 'disabled' : ''}>${inner}</button></li>`;
    }

    function sectionHTML(title, count, rows, empty) {
        return `<section class="lu-section"><h3>${title}${count ? `<span class="lu-count">${count}</span>` : ''}</h3>
            ${rows.length ? `<ul class="lu-list">${rows.join('')}</ul>` : `<p class="league-empty">${empty}</p>`}</section>`;
    }

    function lineupHTML() {
        const open = picked ? targets(picked) : [];
        const rowsFor = (keep) => grid().filter((k) => keep(typeOf(codeOf(k))))
            .map((k) => rowHTML(k, codeOf(k), cells[k], open));
        const isPitching = (t) => t.accepts.every((a) => PITCHING.includes(a));
        const batters = rowsFor((t) => t.is_starting && !isPitching(t));
        const pitchers = rowsFor((t) => t.is_starting && isPitching(t));

        const benchKeys = grid().filter((k) => !typeOf(codeOf(k)).is_starting);
        const benchOpen = emptyBench();
        const bench = benchKeys.filter((k) => cells[k] || (canEdit() && k === benchOpen))
            .map((k) => rowHTML(k, 'BN', cells[k], open));
        const placed = new Set(Object.values(cells));
        data.players.filter((p) => p.slot === 'active' && !placed.has(p.upid))
            .forEach((p) => bench.push(rowHTML(null, 'Out', p.upid, open)));
        const benchSpots = benchKeys.length;
        const onBench = benchKeys.filter((k) => cells[k]).length;

        return `<div class="lu-cols">${sectionHTML('Batters', '', batters, '')}${sectionHTML('Pitchers', '', pitchers, '')}
            ${sectionHTML('Bench', `${onBench} of ${benchSpots}`, bench, 'Nobody is on the bench.')}<div>${reserveHTML()}</div></div>`;
    }

    function reserveHTML() {
        const list = (slot, title, max, empty) => {
            const rows = data.players.filter((p) => p.slot === slot).map((p) => `
                <li><div class="lu-row"><span class="lu-slot">${slot.toUpperCase()}</span>${whoHTML(p, false, true)}
                    ${data.can_edit ? `<button type="button" class="league-btn" data-activate="${esc(p.upid)}" ${busy ? 'disabled' : ''}>Activate</button>` : '<span></span>'}
                </div></li>`);
            return sectionHTML(title, `${rows.length} of ${max}`, rows, empty);
        };
        return list('il', 'Injured list', data.limits.il_max, 'Nobody is on the injured list.')
            + list('na', 'NA', data.limits.na_max, 'Nobody is on NA.');
    }

    function rosterOnlyHTML() {
        const rows = data.players.filter((p) => p.slot === 'active')
            .map((p) => `<li><div class="lu-row"><span class="lu-slot"></span>${whoHTML(p, false)}<span></span></div></li>`);
        return `<div class="lu-cols">${sectionHTML('Active roster', String(rows.length), rows, 'No active players.')}
            <div>${reserveHTML()}</div></div>`;
    }

    function daysHTML() {
        const out = [];
        const last = new Date(`${data.last_day}T12:00:00Z`);
        for (let d = new Date(`${data.today}T12:00:00Z`); d <= last; d.setUTCDate(d.getUTCDate() + 1)) {
            const iso = d.toISOString().slice(0, 10);
            const dow = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
            const long = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
            out.push(`<button type="button" class="lu-day-tab${iso === data.date ? ' on' : ''}" data-day="${iso}"
                aria-pressed="${iso === data.date}" aria-label="${esc(long)}">${iso === data.today ? 'Today' : dow}<span class="lu-day-num">${d.getUTCDate()}</span></button>`);
        }
        return `<div class="lu-days" role="group" aria-label="Lineup day">${out.join('')}</div>`;
    }

    function boardHTML() {
        if (!data.lineup) return '';
        const starting = grid().filter((k) => typeOf(codeOf(k)).is_starting);
        const filled = starting.filter((k) => cells[k]);
        const playing = filled.filter((k) => { const g = player(cells[k]).game; return g && g.status !== 'postponed'; });
        return scoreboardHTML([
            { label: 'Starting', plates: [String(filled.length)], keys: [`of ${starting.length}`] },
            { label: 'With a game', plates: [String(playing.length)] },
        ], { cls: 'lu-board', label: 'Lineup for the day' });
    }

    function barHTML() {
        if (!canEdit()) return '';
        if (picked) {
            const p = player(picked);
            const where = [...new Set(targets(picked).map(codeOf))];
            const clean = !changes();
            const il = clean && p.mlb_status === 'il' ? '<button type="button" class="league-btn" data-reserve="il">Move to IL</button>' : '';
            const na = clean && p.mlb_status === 'minors' ? '<button type="button" class="league-btn" data-reserve="na">Move to NA</button>' : '';
            return `<div class="trade-summary lu-bar" role="status">
                <span class="trade-summary-text">${esc(p.name)}
                    <span class="trade-summary-why">${where.length ? `Tap an outlined slot: <span class="lu-pos">${esc(where.join(' '))}</span>` : 'No open slot he can move to right now.'}</span></span>
                ${il}${na}<button type="button" class="link-btn" id="luCancel">Cancel</button></div>`;
        }
        const n = changes();
        if (!n) return '';
        return `<div class="trade-summary lu-bar" role="status">
            <span class="trade-summary-text">Lineup not saved
                <span class="trade-summary-why">${n} slot${n === 1 ? '' : 's'} changed</span></span>
            <button type="button" class="link-btn" id="luUndo" ${busy ? 'disabled' : ''}>Undo</button>
            <button type="button" class="league-btn" id="luSave" ${busy ? 'disabled' : ''}>Save lineup</button></div>`;
    }

    function render() {
        const title = document.getElementById('teamTitle');
        if (title) title.textContent = data.name;
        document.title = `${data.name} - FBP Hub`;
        const names = typeof TEAM_NAMES !== 'undefined' ? TEAM_NAMES : { [abbr]: data.name };
        const which = `<label class="lu-which">Team
            <select class="league-input" id="luTeam">${Object.keys(names).sort().map((t) =>
        `<option value="${esc(t)}" ${t === abbr ? 'selected' : ''}>${esc(names[t])}</option>`).join('')}</select></label>`;
        let lead = '';
        if (!data.can_edit) lead = `<p class="lu-readonly">You are looking at ${esc(data.name)}. Only its manager can change this lineup.</p>`;
        if (data.roster_locked && !mine) lead += `<p class="lu-note warn">This team's roster is over a limit and past its deadline. Its lineup is locked until the roster is fixed.</p>`;
        const tools = canEdit() ? `<p class="lu-tools"><button type="button" class="league-btn" id="luOptimize" ${busy ? 'disabled' : ''}>Optimize</button>
            <span class="trade-hint">Starts as many players with a game as it can. Nothing changes until you save.</span></p>` : '';
        const body = data.lineup ? lineupHTML()
            : `<p class="lu-note">There is no lineup to set for this day yet (${esc(data.lineup_note)}).</p>${rosterOnlyHTML()}`;
        const el = host();
        el.classList.toggle('picking', !!picked);
        el.innerHTML = `${which}${boardHTML()}${lead}${daysHTML()}
            ${note ? `<p class="league-msg ${note.kind}" role="status">${esc(note.text)}</p>` : ''}
            ${tools}${body}${barHTML()}`;
    }

    // ------------------------------------------------------------------ talking to the API

    function take(answer) {
        data = answer;
        cells = serverCells();
        picked = null;
    }

    async function load(day, keepNote) {
        busy = true;
        if (!keepNote) note = null;
        try {
            take(await LeagueAPI.get(`/team/${encodeURIComponent(abbr)}${day ? `?date=${day}` : ''}`));
        } catch (err) {
            if (!data) {
                host().innerHTML = err.status === 503
                    ? '<p class="league-empty">Lineups have not been switched on yet.</p>'
                    : `<p class="league-msg error">${esc(err.message)}</p>`;
                busy = false;
                return;
            }
            note = { text: err.message, kind: 'error' };
        }
        busy = false;
        render();
    }

    function errorText(err) {
        const lines = (err.issues || []).map((i) => i.message).filter(Boolean);
        return lines.length > 1 ? lines.join(' ') : err.message;
    }

    async function run(work, done) {
        if (busy) return;
        busy = true; note = null;
        render();
        try {
            await work();
            note = done ? { text: done, kind: 'ok' } : null;
            busy = false;
            render();
        } catch (err) {
            busy = false;
            if (err.status === 409) {                    // another device, or a game just started
                note = { text: `${err.message}. Make your change again.`, kind: 'error' };
                await load(data.date, true);
                return;
            }
            note = { text: errorText(err), kind: 'error' };
            render();
        }
    }

    function save() {
        const slots = grid().map((k) => ({ slot_code: codeOf(k), slot_index: Number(k.split(':')[1]), upid: cells[k] || null }));
        run(async () => {
            take(await LeagueAPI.put(`/team/${encodeURIComponent(abbr)}/lineup`,
                { date: data.date, version: data.lineup.version, slots }));
        }, 'Lineup saved.');
    }

    function optimize() {
        run(async () => {
            const res = await LeagueAPI.post(`/team/${encodeURIComponent(abbr)}/lineup/optimize`, { date: data.date });
            cells = {};
            res.slots.forEach((s) => { if (s.upid) cells[key(s)] = s.upid; });
            picked = null;
        }, 'Optimized. Look it over, then save.');
    }

    function reserve(upid, to) {
        let said = '';
        run(async () => {
            said = (await LeagueAPI.post(`/team/${encodeURIComponent(abbr)}/move`, { upid, to })).message;
            take(await LeagueAPI.get(`/team/${encodeURIComponent(abbr)}?date=${data.date}`));
        }).then(() => { if (said && !(note && note.kind === 'error')) { note = { text: said, kind: 'ok' }; render(); } });
    }

    function leaveOk() {
        return !changes() || window.confirm('Leave this day without saving your changes?');
    }

    function onClick(event) {
        const el = event.target.closest('button');
        if (!el || !data || busy) return;
        if (el.dataset.day) { if (el.dataset.day !== data.date && leaveOk()) load(el.dataset.day); return; }
        if (el.id === 'luCancel') { picked = null; render(); return; }
        if (el.id === 'luUndo') { cells = serverCells(); note = null; render(); return; }
        // everything below changes the lineup or the roster; a locked team is told why it can't
        if (mine && window.RosterLegality && !RosterLegality.allow('change your lineup')) return;
        if (el.id === 'luSave') { save(); return; }
        if (el.id === 'luOptimize') { optimize(); return; }
        if (el.dataset.activate) { if (leaveOk()) reserve(el.dataset.activate, 'active'); return; }
        if (el.dataset.reserve) { reserve(picked, el.dataset.reserve); return; }
        if (!el.classList.contains('lu-row')) return;
        if (picked && el.classList.contains('target')) {
            move(picked, el.dataset.slot);
            picked = null;
        } else if (el.dataset.upid) {
            picked = picked === el.dataset.upid ? null : el.dataset.upid;
        }
        note = null;
        render();
    }

    function onChange(event) {
        if (event.target.id !== 'luTeam') return;
        if (!leaveOk()) { event.target.value = abbr; return; }
        window.location.href = `team.html?team=${encodeURIComponent(event.target.value)}`;
    }

    // Decide whose page this is before roster-legality.js looks for its notice: it is only for the manager's own team.
    const me = (typeof authManager !== 'undefined' && authManager.isAuthenticated() && authManager.getTeam())
        ? authManager.getTeam().abbreviation : null;
    abbr = (new URLSearchParams(window.location.search).get('team') || me || '').toUpperCase();
    mine = !!me && abbr === me;
    if (!mine) { const legal = document.getElementById('rosterLegality'); if (legal) legal.remove(); }

    document.addEventListener('DOMContentLoaded', () => {
        const el = host();
        if (!el) return;
        if (!me) {
            el.innerHTML = '<p class="league-empty">Log in to see a team\'s lineup. <a href="login.html">Log in</a></p>';
            return;
        }
        el.addEventListener('click', onClick);
        el.addEventListener('change', onChange);
        load(new URLSearchParams(window.location.search).get('date'));
    });
})();
