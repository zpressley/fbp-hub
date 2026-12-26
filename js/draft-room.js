/**
 * The draft room (specs/04_draft_room.md), on the league database through /api/league/draft.
 *
 * The page asks for the draft's state every two seconds and draws it. It makes a pick only through the
 * API, which checks whose turn it is and who can be drafted; nothing here decides a rule. The clock counts
 * down to a deadline the server holds, corrected by the server's own time, so a wrong phone clock does not matter.
 */
(function () {
    const esc = (v) => LeagueAPI.esc(v);
    const $ = (id) => document.getElementById(id);
    const attr = (value) => esc(JSON.stringify(value));
    const POLL_MS = 2000;
    const POSITION_CHIPS = [['C', ['C']], ['IF', ['1B', '2B', '3B', 'SS']], ['OF', ['OF', 'LF', 'CF', 'RF']], ['SP', ['SP']], ['RP', ['RP']]];

    const S = {
        id: null, list: [], state: null, pool: [], byUpid: {}, lastPickKey: null, offsetMs: 0,
        tab: 'players', view: localStorage.getItem('fbp_draft_view') || 'barrel',
        q: '', found: null, chips: new Set(), hideDrafted: true, onBoard: false, open: null, slotting: null,
        tray: [], message: null, busy: false,
        excluded: null, exq: '', lookup: null, lookupName: '',
        admin: { tab: 'run', preflight: null, events: null, ranking: null, rankText: '' },
        sound: localStorage.getItem('fbp_draft_sound') === 'on', audio: null, lastOnClock: null, warned: null,
    };

    // ------------------------------------------------------------------ helpers

    const me = () => S.state.me;
    const chip = (abbr) => `<span class="team-badge" style="${teamChipStyle(abbr)}">${esc(abbr)}</span>`;
    const slotKey = (overall) => (overall === 'any' ? 'any' : `${S.id}:${overall}`);
    const board = (key) => (S.state.my_board || {})[key] || [];
    const player = (upid) => S.byUpid[upid];
    const openSlots = () => S.state.slots.filter((s) => !s.pick && !s.skip_reason);
    const mySlots = () => openSlots().filter((s) => s.team === me());
    const onClock = () => S.state.on_clock;
    const myTurn = () => S.state.draft.status === 'live' && onClock() && onClock().team === me();

    function age(birth) {
        if (!birth) return null;
        const years = (Date.now() - new Date(birth).getTime()) / (365.25 * 24 * 3600 * 1000);
        return Number.isFinite(years) ? Math.floor(years) : null;
    }

    function norm(text) {
        return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    }

    function canTake(p, slot) {
        return p.eligible && !(p.eligible_rounds === 'open_rounds_only' && slot.round_type === 'fypd');
    }

    function playerLine(p) {
        const a = age(p.birth_date);
        return [p.positions, p.mlb_team, a ? `age ${a}` : null, p.fypd ? 'FYPD' : null].filter(Boolean).join(' · ');
    }

    function clockText(seconds) {
        const s = Math.max(0, Math.ceil(seconds));
        return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }

    function secondsLeft() {
        const c = S.state.clock;
        if (c.deadline_at) return (new Date(c.deadline_at).getTime() - (Date.now() + S.offsetMs)) / 1000;
        if (c.paused_remaining_ms != null) return c.paused_remaining_ms / 1000;
        return null;
    }

    // ------------------------------------------------------------------ projection (spec: "Projection rule")

    /** Walk the open picks in order: other teams take the best-ranked player left, my picks take my first
     *  available target for that pick, then "Any pick", then best available. Only my own board is used. */
    function project() {
        const taken = new Set();
        const ranked = S.pool.filter((p) => p.eligible);
        const out = {};
        const first = (list, slot) => list.map(player).find((p) => p && !taken.has(p.upid) && canTake(p, slot));
        openSlots().forEach((slot) => {
            let p = null;
            if (slot.team === me()) p = first(board(slotKey(slot.overall)), slot) || first(board('any'), slot);
            if (!p) p = ranked.find((x) => !taken.has(x.upid) && canTake(x, slot));
            if (p) { taken.add(p.upid); out[slot.overall] = p; }
        });
        return out;
    }

    /** Likely / Risky / No chance / Gone for one target at one of my picks. */
    function status(upid, slot, proj) {
        const p = player(upid);
        if (!p) return { text: 'Not in the pool', cls: 'gone' };
        if (p.drafted_overall) {
            const made = S.state.slots.find((s) => s.overall === p.drafted_overall);
            return { text: `Gone, ${made ? `${made.team} ${made.label}` : 'drafted'}`, cls: 'gone' };
        }
        if (!p.eligible) return { text: p.reason || 'Not eligible', cls: 'gone' };
        const ahead = openSlots().filter((s) => s.overall < slot.overall);
        const taker = ahead.find((s) => proj[s.overall] && proj[s.overall].upid === upid && s.team !== me());
        if (!taker) return { text: 'Likely', cls: 'likely' };
        const place = S.pool.filter((x) => x.eligible).findIndex((x) => x.upid === upid);
        if (place >= 0 && place < ahead.length / 2) return { text: `No chance, projected to ${taker.team} ${taker.label}`, cls: 'gone' };
        return { text: `Risky, projected to ${taker.team} ${taker.label}`, cls: 'risky' };
    }

    // ------------------------------------------------------------------ sound (generated in the browser)

    function tone(freq, start, length, gain = 0.08) {
        const ctx = S.audio;
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        amp.gain.setValueAtTime(gain, ctx.currentTime + start);
        amp.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + length);
        osc.connect(amp).connect(ctx.destination);
        osc.start(ctx.currentTime + start);
        osc.stop(ctx.currentTime + start + length);
    }

    function play(what) {
        if (!S.sound || !S.audio) return;
        if (what === 'clock') [392, 494, 587, 784].forEach((f, n) => tone(f, n * 0.16, 0.3));       // the organ riff: you're up
        else if (what === 'warn') { tone(880, 0, 0.25); tone(660, 0.28, 0.35); }
        else if (what === 'pick') tone(330, 0, 0.12, 0.05);
        else if (what === 'mine') [523, 659, 784].forEach((f, n) => tone(f, n * 0.1, 0.25));
    }

    function toggleSound() {
        S.sound = !S.sound;
        localStorage.setItem('fbp_draft_sound', S.sound ? 'on' : 'off');
        if (S.sound && !S.audio) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (Ctx) S.audio = new Ctx();
        }
        if (S.sound) play('mine');
    }

    // ------------------------------------------------------------------ scoreboard and ticker

    function boardHTML() {
        const st = S.state;
        const oc = onClock();
        const status = st.draft.status;
        const left = secondsLeft();
        let clock = '–';
        if (left != null) clock = clockText(left);
        const hurry = status === 'live' && left != null && left <= 60;
        let who = '<span class="dr-idle">Not started</span>';
        if (status === 'complete') who = '<span class="dr-idle">Draft complete</span>';
        else if (status === 'pool_check') who = '<span class="dr-idle">Pool check</span>';
        else if (oc) {
            who = `<span class="dr-team${oc.team === me() ? ' is-me' : ''}">${esc(oc.team)}</span>
                <span class="dr-pick">${esc(oc.label)}${oc.via ? ` via ${esc(oc.via)}` : ''}${oc.run_tag ? ` · ${esc(oc.run_tag)}` : ''}</span>`;
        }
        const next = (st.next_teams || []).map((t) => `<span class="${t === me() ? 'is-me' : ''}">${esc(t)}</span>`).join(' › ');
        const mine = mySlots();
        let pill = '';
        if (myTurn()) pill = `You're up${oc.run_tag ? ` · ${oc.run_tag}` : ''}`;
        else if (mine.length) {
            const upcoming = openSlots();
            const between = upcoming.findIndex((s) => s.overall === mine[0].overall);
            pill = `You ${mine[0].label} · in ${between}`;
        }
        const paused = status === 'paused' ? `<p class="dr-paused" role="status">${st.clock.runner_stale ? 'Draft clock paused, commissioner notified.' : 'The draft is paused.'}</p>` : '';
        return `
            <div class="scoreboard dr-board${hurry ? ' is-hurry' : ''}" role="group" aria-label="On the clock">
                <span class="sb-col dr-who"><span class="sb-label">On the clock</span><span class="dr-line">${who}</span></span>
                <span class="sb-col"><span class="sb-label">Clock</span><span class="sb-plates"><span class="sb-plate"><span class="slot" id="drClock">${clock}</span></span></span></span>
                <span class="sb-col dr-next"><span class="sb-label">Next</span><span class="dr-line">${next || '–'}</span></span>
                ${pill ? `<button type="button" class="dr-pill" id="drJump">${esc(pill)}</button>` : ''}
                <button type="button" class="dr-sound" id="drSound" aria-pressed="${S.sound}" title="Sound ${S.sound ? 'on' : 'off'}"><i class="fas fa-volume-${S.sound ? 'high' : 'xmark'}" aria-hidden="true"></i><span class="sr-only">Sound ${S.sound ? 'on' : 'off'}</span></button>
            </div>
            ${paused}
            ${(st.ticker || []).length ? `<ol class="dr-ticker" aria-label="Latest picks">${st.ticker.map((t) => `<li><span class="dr-tk">${esc(t.team)} ${esc(t.label)}</span> ${esc(t.name)}</li>`).join('')}</ol>` : ''}`;
    }

    // ------------------------------------------------------------------ finding players

    function listed() {
        if (S.q.trim().length >= 2 && S.found) return S.found.map((f) => ({ ...(player(f.upid) || {}), ...f }));
        let rows = S.pool;
        if (S.hideDrafted) rows = rows.filter((p) => !p.drafted_overall);
        if (S.chips.size) {
            const want = new Set(POSITION_CHIPS.filter(([id]) => S.chips.has(id)).flatMap(([, list]) => list));
            rows = rows.filter((p) => String(p.positions || '').split(',').some((x) => want.has(x.trim())));
        }
        if (S.onBoard) {
            const mine = new Set(Object.values(S.state.my_board || {}).flat());
            rows = rows.filter((p) => mine.has(p.upid));
        }
        return rows.slice(0, 150);
    }

    function cardHTML(p) {
        const oc = onClock();
        const buttons = [];
        if (p.eligible && myTurn()) {
            const inTray = S.tray.includes(p.upid);
            if (oc.run_size > 1) {
                buttons.push(inTray
                    ? `<button type="button" class="league-btn" data-untray="${esc(p.upid)}">Take out of the ${esc(oc.run_tag)}</button>`
                    : `<button type="button" class="league-btn" data-tray="${esc(p.upid)}" ${S.tray.length >= oc.run_size ? 'disabled' : ''}>Add to ${esc(oc.run_tag)} (${S.tray.length + 1} of ${oc.run_size})</button>`);
            }
            buttons.push(`<button type="button" class="league-btn" data-draft="${esc(p.upid)}" ${S.busy ? 'disabled' : ''}>Draft ${esc(p.name)}</button>`);
        }
        if (S.state.admin && p.eligible && oc && S.state.draft.status === 'live' && !myTurn()) {
            buttons.push(`<button type="button" class="league-btn danger" data-admin-draft="${esc(p.upid)}">Pick for ${esc(oc.team)}</button>`);
        }
        let slotting = '';
        if (S.slotting === p.upid) {
            const targets = [...mySlots().map((s) => [s.overall, `Pick ${s.label}`]), ['any', 'Any pick']];
            slotting = `<div class="dr-slotting">Put him on which list? ${targets.map(([k, label]) => {
                const on = board(slotKey(k)).includes(p.upid);
                return `<button type="button" class="league-btn" data-slot-on="${attr([k, p.upid])}" ${on ? 'disabled' : ''}>${esc(label)}${on ? ' (on it)' : ''}</button>`;
            }).join('')}</div>`;
        } else if (!p.drafted_overall) {
            buttons.push(`<button type="button" class="link-btn" data-slotting="${esc(p.upid)}">Slot on my big board</button>`);
        }
        const rank = p.draft_rank ? `Ranked ${p.draft_rank}` : 'Not ranked';
        const note = p.round_note ? `<p class="dr-note">${esc(p.round_note)}</p>` : '';
        const why = !p.eligible && p.reason ? `<p class="dr-note">${esc(p.reason)}</p>` : '';
        return `<div class="dr-card"><p class="dr-card-line">${esc(rank)} · ${esc(playerLine(p))}</p>${note}${why}<div class="trade-actions">${buttons.join('')}</div>${slotting}</div>`;
    }

    function playersHTML() {
        const rows = listed();
        const searching = S.q.trim().length >= 2;
        const items = rows.map((p, n) => {
            const drafted = p.drafted_overall ? S.state.slots.find((s) => s.overall === p.drafted_overall) : null;
            const tier = !searching && p.draft_rank && n > 0 && (p.draft_rank - 1) % 25 === 0 ? `<li class="dr-tier" aria-hidden="true">${p.draft_rank} and on</li>` : '';
            const gone = drafted ? `${drafted.team} ${drafted.label}` : (!p.eligible ? (p.reason || 'Not eligible') : '');
            return `${tier}<li class="${p.eligible ? '' : 'is-out'}">
                <button type="button" class="asset dr-row" aria-expanded="${S.open === p.upid}" data-open="${esc(p.upid)}">
                    <span class="asset-name">${p.draft_rank ? `<span class="dr-rank num">${p.draft_rank}</span> ` : ''}${esc(p.name)}</span>
                    <span class="asset-sub">${esc(playerLine(p))}</span>
                    ${gone ? `<span class="asset-to">${esc(gone)}</span>` : ''}
                </button>${S.open === p.upid ? cardHTML(p) : ''}</li>`;
        }).join('');
        return `
            <input type="search" class="league-input" id="drSearch" placeholder="Search every player" value="${esc(S.q)}" aria-label="Search players">
            <div class="dr-filters">
                ${POSITION_CHIPS.map(([id]) => `<button type="button" class="team-chip${S.chips.has(id) ? ' on' : ''}" aria-pressed="${S.chips.has(id)}" data-chip="${id}">${id}</button>`).join('')}
                <label><input type="checkbox" id="drHide" ${S.hideDrafted ? 'checked' : ''}> Hide drafted</label>
                <label><input type="checkbox" id="drMine" ${S.onBoard ? 'checked' : ''}> On my big board</label>
            </div>
            ${trayHTML()}
            <h3 class="dr-h">${searching ? 'Search results' : 'Best available'}</h3>
            ${items ? `<ul class="asset-list dr-list">${items}</ul>` : `<p class="league-empty">${searching ? (S.found ? 'No player by that name. He may need to be added: see Pool.' : 'Searching…') : 'Nobody matches those filters.'}</p>`}`;
    }

    function trayHTML() {
        const oc = onClock();
        if (!myTurn() || oc.run_size < 2) return '';
        const rows = Array.from({ length: oc.run_size }, (_, n) => {
            const p = player(S.tray[n]);
            return `<li>Pick ${n + 1}: ${p ? `<strong>${esc(p.name)}</strong> <button type="button" class="link-btn" data-untray="${esc(p.upid)}">Take out</button>` : '<span class="league-empty">open a player and add him</span>'}</li>`;
        }).join('');
        return `<div class="dr-tray" role="group" aria-label="${esc(oc.run_tag)}">
                <h3 class="dr-h">${esc(oc.run_tag)}: you pick ${oc.run_size} in a row</h3>
                <ol>${rows}</ol>
                <div class="trade-actions">
                    <button type="button" class="league-btn" id="drLockAll" ${S.tray.length === oc.run_size && !S.busy ? '' : 'disabled'}>Lock in all ${oc.run_size}</button>
                    <button type="button" class="league-btn" id="drLockOne" ${S.tray.length >= 1 && !S.busy ? '' : 'disabled'}>Lock in 1 now</button>
                </div>
            </div>`;
    }

    // ------------------------------------------------------------------ the draft views

    function slotCell(slot, proj) {
        const mine = slot.team === me();
        const tag = slot.run_tag && slot.run_index === 1 ? ` <span class="dr-run">${esc(slot.run_tag)}</span>` : '';
        const head = `<span class="dr-slot-head">${esc(slot.label)} ${chip(slot.team)}${slot.original_team !== slot.team ? ` <span class="dr-via">via ${esc(slot.original_team)}</span>` : ''}${tag}</span>`;
        const current = onClock() && onClock().overall === slot.overall;
        let body;
        if (slot.pick) body = `<span class="dr-made">${esc(slot.pick.name)}</span>`;
        else if (slot.skip_reason) body = `<span class="dr-skip">${esc({ keeper: 'Kept', taxed: 'Taxed', buyin_unpaid: 'No buy-in' }[slot.skip_reason] || slot.skip_reason)}</span>`;
        else {
            const p = proj[slot.overall];
            const targets = mine ? [...board(slotKey(slot.overall)), ...board('any')].map(player).filter((x) => x && !x.drafted_overall).slice(0, 3) : [];
            body = mine && targets.length
                ? targets.map((t, n) => `<span class="dr-proj${n ? ' is-backup' : ''}">${esc(t.name)}${n ? '' : ` <span class="dr-status ${status(t.upid, slot, proj).cls}">${esc(status(t.upid, slot, proj).text.split(',')[0])}</span>`}</span>`).join('')
                : `<span class="dr-proj is-guess">${p ? esc(p.name) : ''}</span>`;
        }
        return `<li class="dr-slot${slot.pick ? ' is-made' : ''}${mine ? ' is-mine' : ''}${current ? ' is-now' : ''}" id="slot-${slot.overall}">${head}${body}</li>`;
    }

    function draftHTML() {
        const proj = project();
        const rounds = {};
        S.state.slots.forEach((s) => { (rounds[s.round] = rounds[s.round] || []).push(s); });
        const switcher = `<div class="asset-tabs dr-views" role="tablist">${[['barrel', 'Barrel'], ['classic', 'Classic']].map(([id, label]) => `<button type="button" role="tab" aria-selected="${S.view === id}" class="${S.view === id ? 'on' : ''}" data-view="${id}">${label}</button>`).join('')}</div>`;
        if (S.view === 'classic') {
            return `${switcher}${Object.entries(rounds).map(([r, slots]) => `
                <h3 class="dr-h">Round ${r} <span class="dr-count">${slots.filter((s) => !s.skip_reason).length} picks</span></h3>
                <ol class="dr-classic">${slots.map((s) => slotCell(s, proj)).join('')}</ol>`).join('')}`;
        }
        // Barrel: one column per round, holding only the teams that pick that round
        return `${switcher}<div class="dr-barrel">${Object.entries(rounds).map(([r, slots]) => `
            <section class="dr-col"><h3 class="dr-h">Round ${r}</h3><ol>${slots.filter((s) => !s.skip_reason).map((s) => slotCell(s, proj)).join('')}</ol></section>`).join('')}</div>`;
    }

    // ------------------------------------------------------------------ my big board

    function boardTabHTML() {
        const proj = project();
        const lists = [...mySlots().map((s) => [s.overall, `Pick ${s.label}`, s]), ['any', 'Any pick', null]];
        const any = mySlots()[0] || openSlots()[0];
        return `<p class="dr-why">One ranked list for each pick you own, and "Any pick" as the fallback. If your clock runs out, the autopick takes
            the first player still available from that pick's list, then from Any pick, then the best ranked player. Only you can see your lists.</p>
            ${lists.map(([k, label, slot]) => {
                const ups = board(slotKey(k));
                const rows = ups.map((u, n) => {
                    const p = player(u);
                    const st = slot || any ? status(u, slot || any, proj) : { text: '', cls: '' };
                    return `<li><span class="dr-bname">${esc(p ? p.name : `Player ${u}`)}</span>
                        <span class="dr-status ${st.cls}">${esc(st.text)}</span>
                        <span class="dr-move">
                            <button type="button" class="league-btn" data-move="${attr([k, u, -1])}" aria-label="Move up" ${n ? '' : 'disabled'}>↑</button>
                            <button type="button" class="league-btn" data-move="${attr([k, u, 1])}" aria-label="Move down" ${n < ups.length - 1 ? '' : 'disabled'}>↓</button>
                            <button type="button" class="link-btn" data-move="${attr([k, u, 0])}">Remove</button>
                        </span></li>`;
                }).join('');
                return `<h3 class="dr-h">${esc(label)} <span class="dr-count">${ups.length} of 50</span></h3>
                    ${rows ? `<ol class="dr-blist">${rows}</ol>` : '<p class="league-empty">Empty. Open a player and choose "Slot on my big board".</p>'}`;
            }).join('')}
            <h3 class="dr-h">Forklift</h3>
            <p class="dr-why">Away from the draft? Forklift picks from your lists ${S.state.draft.forklift_seconds || 10} seconds after you go on the clock, and turns itself off when your lists run out.</p>
            <label class="dr-toggle"><input type="checkbox" id="drForklift" ${S.state.forklift.includes(me()) ? 'checked' : ''}> Forklift is ${S.state.forklift.includes(me()) ? 'on' : 'off'}</label>`;
    }

    // ------------------------------------------------------------------ the pool: who is out and why

    function poolHTML() {
        const rows = (S.excluded || []).map((p) => `<li><span class="asset-name">${esc(p.name)}</span><span class="asset-sub">${esc(playerLine(p))}</span><span class="dr-out-why">${esc(p.reason)}</span></li>`).join('');
        const people = S.lookup ? (S.lookup.length ? `<ul class="dr-people">${S.lookup.map((p) => {
            const line = [p.position, p.team, p.age ? `age ${p.age}` : null, `MLB ID ${p.mlb_id}`].filter(Boolean).join(' · ');
            const state = p.in_fbp ? `<span class="dr-out-why">Already in FBP${p.in_pool ? ' and in the pool' : `: ${esc(p.reason || 'not in the pool')}`}</span>`
                : `<button type="button" class="league-btn" data-request="${attr([p.mlb_id, p.name])}">Ask for him to be added</button>`;
            return `<li><span class="asset-name">${esc(p.name)}</span><span class="asset-sub">${esc(line)}</span>${state}</li>`;
        }).join('')}</ul>` : '<p class="league-empty">MLB has nobody by that name.</p>') : '';
        return `
            <h3 class="dr-h">Missing someone?</h3>
            <p class="dr-why">Look him up in MLB's records and ask for him to be added. An admin decides, and you get a DM with the answer.</p>
            <form class="trade-comment" id="drLookup">
                <input class="league-input" name="name" placeholder="Player's name" value="${esc(S.lookupName)}" aria-label="Player's name" minlength="3" required>
                <button class="league-btn" type="submit">Look up</button>
            </form>
            ${people}
            <h3 class="dr-h">Left out of this draft, and why</h3>
            <input type="search" class="league-input" id="drExq" placeholder="Search the players left out" value="${esc(S.exq)}" aria-label="Search the players left out">
            ${S.excluded === null ? '<p class="league-empty">Loading…</p>' : (rows ? `<ul class="asset-list dr-out">${rows}</ul>` : '<p class="league-empty">Nobody by that name is left out.</p>')}`;
    }

    // ------------------------------------------------------------------ admin panel

    function adminHTML() {
        const st = S.state;
        const status = st.draft.status;
        const A = S.admin;
        const requests = (st.pending_requests || []).map((r) => `
            <li><strong>${esc(r.player_name)}</strong> (MLB ID ${esc(r.mlb_id)}), asked by ${esc(r.requested_by)}${r.note ? `: ${esc(r.note)}` : ''}
                <form class="dr-decide" data-decide="${esc(r.id)}">
                    <label>Rank (optional) <input class="league-input" name="rank" type="number" min="1"></label>
                    <label><input type="checkbox" name="fypd"> FYPD</label>
                    <input class="league-input" name="note" placeholder="Reason, if turning it down" aria-label="Reason">
                    <button class="league-btn" type="submit" name="go" value="yes">Add him</button>
                    <button class="league-btn danger" type="submit" name="go" value="no">Turn down</button>
                </form></li>`).join('');
        const run = `
            <div class="trade-actions">
                ${status === 'setup' ? '<button type="button" class="league-btn" data-admin="pool-check">Open the pool check</button>' : ''}
                ${['setup', 'pool_check'].includes(status) ? '<button type="button" class="league-btn" data-admin="preflight">Check it is ready</button><button type="button" class="league-btn" data-admin="start">Start the draft</button>' : ''}
                ${status === 'live' ? '<button type="button" class="league-btn danger" data-admin="pause">Pause</button>' : ''}
                ${status === 'paused' ? '<button type="button" class="league-btn" data-admin="resume">Resume</button>' : ''}
            </div>
            ${A.preflight ? (A.preflight.length ? `<ul class="trade-issues">${A.preflight.map((x) => `<li class="over">${esc(x)}</li>`).join('')}</ul>` : '<p class="league-msg ok">Ready to start.</p>') : ''}
            <h3 class="dr-h">Add requests ${slotHTML((st.pending_requests || []).length, 'slot-sm')}</h3>
            ${requests ? `<ul class="dr-requests">${requests}</ul>` : '<p class="league-empty">None waiting.</p>'}
            <h3 class="dr-h">Fix a pick</h3>
            <form class="dr-fix" id="drFix">
                <label>What <select class="league-input" name="what"><option value="undo">Undo the last pick</option><option value="swap">Swap the player on a pick</option><option value="void">Void a pick (makeup pick)</option></select></label>
                <label>Pick number (overall) <input class="league-input" name="overall" type="number" min="1"></label>
                <label>New player's UPID (swap only) <input class="league-input" name="upid"></label>
                <label>Reason <input class="league-input" name="reason" required></label>
                <button class="league-btn danger" type="submit">Apply</button>
            </form>
            <h3 class="dr-h">Forklift</h3>
            <div class="team-chips">${[...new Set(st.slots.map((s) => s.team))].sort().map((t) => `<button type="button" class="team-chip${st.forklift.includes(t) ? ' on' : ''}" aria-pressed="${st.forklift.includes(t)}" data-admin-forklift="${attr([t, !st.forklift.includes(t)])}">${esc(t)}</button>`).join('')}</div>`;
        const ranking = `
            <p class="dr-why">Paste a ranking, one player per line: <code>rank, upid or MLB ID or name</code>. Check it first; nothing is saved while any line does not match. It needs at least 500 eligible players.</p>
            <textarea class="league-input" id="drRankText" rows="8" placeholder="1, 7612&#10;2, Konnor Griffin">${esc(A.rankText)}</textarea>
            <div class="trade-actions"><button type="button" class="league-btn" data-rank="check">Check</button><button type="button" class="league-btn danger" data-rank="save">Save as the ranking</button></div>
            ${A.ranking ? `<p class="league-msg ${A.ranking.unmatched.length ? 'error' : 'ok'}">${A.ranking.matched} matched, ${A.ranking.unmatched.length} not matched${A.ranking.saved ? '. Saved.' : '. Not saved.'}</p>
                ${A.ranking.unmatched.length ? `<ul class="trade-issues">${A.ranking.unmatched.slice(0, 30).map((u) => `<li class="over">${esc(JSON.stringify(u.row))}: ${esc(u.reason)}</li>`).join('')}</ul>` : ''}` : ''}
            <h3 class="dr-h">Put a player in or out of the pool</h3>
            <form class="dr-fix" id="drOverride">
                <label>UPID <input class="league-input" name="upid" required></label>
                <label>Do what <select class="league-input" name="action"><option value="include">Include</option><option value="exclude">Exclude</option></select></label>
                <label>Reason <input class="league-input" name="reason" required></label>
                <button class="league-btn" type="submit">Save</button>
            </form>`;
        const log = A.events ? `<ul class="dr-log">${A.events.map((e) => `<li><time>${esc(LeagueAPI.formatET(e.at))}</time> <strong>${esc(e.kind)}</strong> by ${esc(e.actor)} <span class="asset-sub">${esc(JSON.stringify(e.detail))}</span></li>`).join('')}</ul>` : '<p class="league-empty">Loading…</p>';
        return `<div class="asset-tabs" role="tablist">${[['run', 'Run the draft'], ['pool', 'Ranking and pool'], ['log', 'Log']].map(([id, label]) => `<button type="button" role="tab" aria-selected="${A.tab === id}" class="${A.tab === id ? 'on' : ''}" data-admin-tab="${id}">${label}</button>`).join('')}</div>
            ${{ run, pool: ranking, log }[A.tab]}`;
    }

    // ------------------------------------------------------------------ render

    function tabs() {
        const t = [['players', 'Players'], ['draft', 'Draft'], ['board', 'My big board'], ['pool', 'Pool']];
        if (S.state.admin) t.push(['admin', 'Admin']);
        return t;
    }

    function render() {
        const host = $('draftRoom');
        if (!host || !S.state) return;
        const active = document.activeElement;
        const typing = active && ['drSearch', 'drExq', 'drRankText'].includes(active.id) ? active.id : null;
        if (active && host.contains(active) && !typing && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) return;   // never redraw under a form being filled in
        const body = { players: playersHTML, draft: draftHTML, board: boardTabHTML, pool: poolHTML, admin: adminHTML }[S.tab]();
        const pick = S.list.length > 1 ? `<label class="dr-which">Draft <select class="league-input" id="drWhich">${S.list.map((d) => `<option value="${esc(d.draft_id)}" ${d.draft_id === S.id ? 'selected' : ''}>${esc(d.draft_id)} (${esc(d.status.replace('_', ' '))})</option>`).join('')}</select></label>` : '';
        host.innerHTML = `
            ${pick}
            <div class="dr-top">${boardHTML()}</div>
            <div class="trade-tabs dr-tabs" role="tablist">${tabs().map(([id, label]) => `<button type="button" role="tab" aria-selected="${S.tab === id}" class="${S.tab === id ? 'on' : ''}" data-tab="${id}">${label}</button>`).join('')}</div>
            ${S.message ? `<p class="league-msg ${S.message.error ? 'error' : 'ok'}" role="status">${esc(S.message.text)}</p>` : ''}
            <section class="dr-body dr-${S.tab}">${body}</section>`;
        $('draftTitle').textContent = `${S.state.draft.draft_type === 'prospect' ? 'Prospect' : 'Keeper'} Draft ${S.state.draft.season}${S.state.draft.is_test ? ' (test)' : ''}`;
        if (typing && $(typing)) {
            const input = $(typing);
            input.focus();
            if (input.setSelectionRange) input.setSelectionRange(input.value.length, input.value.length);
        }
    }

    function tickClock() {
        if (!S.state) return;
        const el = $('drClock');
        const left = secondsLeft();
        if (!el || left == null) return;
        el.textContent = clockText(left);
        const hurry = S.state.draft.status === 'live' && left <= 60;
        el.closest('.dr-board').classList.toggle('is-hurry', hurry);
        if (hurry && myTurn() && S.warned !== onClock().overall) { S.warned = onClock().overall; play('warn'); }
    }

    // ------------------------------------------------------------------ loading

    async function loadPool() {
        const out = await LeagueAPI.get(`/draft/${encodeURIComponent(S.id)}/pool`);
        S.pool = out.players;
        S.byUpid = Object.fromEntries(S.pool.map((p) => [p.upid, p]));
    }

    async function poll(force) {
        if (!S.id) return;
        let st;
        try {
            const sent = Date.now();
            st = await LeagueAPI.get(`/draft/${encodeURIComponent(S.id)}/state`);
            const back = Date.now();
            S.offsetMs = new Date(st.server_now).getTime() - (sent + back) / 2;        // the server's clock, not this phone's
        } catch (err) {
            if (!S.state) $('draftRoom').innerHTML = `<p class="league-msg error">${esc(err.message)}</p>`;
            return;
        }
        const before = S.state;
        S.state = st;
        const key = `${(st.ticker[0] || {}).overall || 0}:${st.slots.filter((s) => s.pick).length}:${(st.pending_requests || []).length}`;
        if (force || key !== S.lastPickKey) {
            const first = S.lastPickKey === null;
            S.lastPickKey = key;
            await loadPool();
            S.tray = S.tray.filter((u) => player(u) && player(u).eligible);
            if (!first && st.ticker[0]) play(st.ticker[0].team === st.me ? 'mine' : 'pick');
        }
        const oc = st.on_clock;
        if (oc && oc.team === st.me && st.draft.status === 'live' && S.lastOnClock !== oc.overall) play('clock');
        S.lastOnClock = oc ? oc.overall : null;
        if (!myTurn()) S.tray = [];
        if (!before || JSON.stringify({ ...before, server_now: 0, clock: { ...before.clock, seconds_left: 0 } }) !== JSON.stringify({ ...st, server_now: 0, clock: { ...st.clock, seconds_left: 0 } }) || force) render();
    }

    async function act(fn, done) {
        if (S.busy) return;
        S.busy = true;
        let message = done ? { text: done, error: false } : null;
        try { await fn(); } catch (err) { message = { text: err.message, error: true }; }
        S.busy = false;
        S.message = message;
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        await poll(true);
    }

    const api = (path) => `/draft/${encodeURIComponent(S.id)}${path}`;

    function saveBoard(k, ups) {
        return act(() => LeagueAPI.put(api(`/board/${k}`), { upids: ups }));
    }

    let searchTimer = null;
    function search(q) {
        clearTimeout(searchTimer);
        S.found = null;
        if (q.trim().length < 2) return;
        searchTimer = setTimeout(async () => {
            try {
                const out = await LeagueAPI.get(api(`/search?q=${encodeURIComponent(q)}`));
                if (q === S.q) { S.found = out.players; render(); }
            } catch (err) { /* keep typing */ }
        }, 200);
    }

    async function loadExcluded() {
        const q = S.exq;
        try {
            const out = await LeagueAPI.get(api(`/excluded?q=${encodeURIComponent(q)}`));
            if (q === S.exq) { S.excluded = out.players; render(); }
        } catch (err) { S.excluded = []; }
    }

    // ------------------------------------------------------------------ events

    function onClick(event) {
        const el = event.target.closest('button');
        if (!el) return undefined;
        const d = el.dataset;
        if (el.id === 'drSound') { toggleSound(); return render(); }
        if (el.id === 'drJump') {
            S.tab = myTurn() ? 'players' : 'draft';
            render();
            const mine = mySlots()[0];
            const target = mine && $(`slot-${mine.overall}`);
            if (target) target.scrollIntoView({ block: 'center', behavior: 'smooth' });
            return undefined;
        }
        if (d.tab) {
            S.tab = d.tab; S.message = null;
            if (d.tab === 'pool' && S.excluded === null) loadExcluded();
            if (d.tab === 'admin' && S.admin.tab === 'log') LeagueAPI.get(api('/admin/events')).then((o) => { S.admin.events = o.events; render(); }).catch(() => {});
            return render();
        }
        if (d.view) { S.view = d.view; localStorage.setItem('fbp_draft_view', d.view); return render(); }
        if (d.chip) { if (S.chips.has(d.chip)) S.chips.delete(d.chip); else S.chips.add(d.chip); return render(); }
        if (d.open) { S.open = S.open === d.open ? null : d.open; S.slotting = null; return render(); }
        if (d.slotting) { S.slotting = d.slotting; return render(); }
        if (d.slotOn) { const [k, u] = JSON.parse(d.slotOn); S.slotting = null; return saveBoard(k, [...board(slotKey(k)), u]); }
        if (d.move) {
            const [k, u, dir] = JSON.parse(d.move);
            const ups = [...board(slotKey(k))];
            const at = ups.indexOf(u);
            ups.splice(at, 1);
            if (dir) ups.splice(at + dir, 0, u);
            return saveBoard(k, ups);
        }
        if (d.tray) { if (!S.tray.includes(d.tray)) S.tray.push(d.tray); return render(); }
        if (d.untray) { S.tray = S.tray.filter((u) => u !== d.untray); return render(); }
        if (d.draft) return act(() => LeagueAPI.post(api('/pick'), { upids: [d.draft] }).then(() => { S.open = null; S.tray = S.tray.filter((u) => u !== d.draft); }), 'Pick is in.');
        if (el.id === 'drLockAll') return act(() => LeagueAPI.post(api('/pick'), { upids: S.tray }).then(() => { S.tray = []; S.open = null; }), 'Picks are in.');
        if (el.id === 'drLockOne') return act(() => LeagueAPI.post(api('/pick'), { upids: [S.tray[0]] }).then(() => { S.tray.shift(); }), 'Pick is in.');
        if (d.adminDraft) return act(() => LeagueAPI.post(api('/admin/pick'), { upids: [d.adminDraft] }).then(() => { S.open = null; }), 'Pick made for the team on the clock.');
        if (d.request) { const [mlbId, name] = JSON.parse(d.request); return act(() => LeagueAPI.post(api('/requests'), { mlb_id: Number(mlbId), player_name: name }).then(() => { S.lookup = null; S.lookupName = ''; }), 'Sent to the admins.'); }
        if (d.adminTab) {
            S.admin.tab = d.adminTab;
            if (d.adminTab === 'log') LeagueAPI.get(api('/admin/events')).then((o) => { S.admin.events = o.events; render(); }).catch(() => {});
            return render();
        }
        if (d.admin === 'preflight') return act(async () => { S.admin.preflight = (await LeagueAPI.get(api('/admin/preflight'))).problems; });
        if (d.admin) return act(() => LeagueAPI.post(api(`/admin/${d.admin}`), d.admin === 'pause' ? { reason: 'Paused by an admin' } : undefined), { 'pool-check': 'Pool check is open.', start: 'The draft is live.', pause: 'Paused.', resume: 'Resumed.' }[d.admin]);
        if (d.adminForklift) { const [t, on] = JSON.parse(d.adminForklift); return act(() => LeagueAPI.post(api('/admin/forklift'), { team: t, enabled: on }), `Forklift ${on ? 'on' : 'off'} for ${t}.`); }
        if (d.rank) {
            const rows = S.admin.rankText.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
                const [rank, ...rest] = line.split(',');
                const who = rest.join(',').trim();
                if (/^\d+$/.test(who)) return Number(who) > 100000 ? { rank: rank.trim(), mlb_id: who } : { rank: rank.trim(), upid: who };
                return { rank: rank.trim(), name: who };
            });
            return act(async () => { S.admin.ranking = await LeagueAPI.post(api('/admin/rankings'), { rows, dry_run: d.rank !== 'save', source: 'pasted in the draft room' }); });
        }
        return undefined;
    }

    function onInput(event) {
        const el = event.target;
        if (el.id === 'drSearch') { S.q = el.value; S.open = null; search(S.q); render(); }
        else if (el.id === 'drExq') { S.exq = el.value; loadExcluded(); }
        else if (el.id === 'drRankText') S.admin.rankText = el.value;
    }

    function onChange(event) {
        const el = event.target;
        if (el.id === 'drHide') { S.hideDrafted = el.checked; el.blur(); render(); }
        else if (el.id === 'drMine') { S.onBoard = el.checked; el.blur(); render(); }
        else if (el.id === 'drForklift') act(() => LeagueAPI.post(api('/forklift'), { enabled: el.checked }), `Forklift is ${el.checked ? 'on' : 'off'}.`);
        else if (el.id === 'drWhich') { S.id = el.value; S.state = null; S.lastPickKey = null; S.excluded = null; history.replaceState(null, '', `?draft=${encodeURIComponent(S.id)}`); el.blur(); poll(true); }
    }

    function onSubmit(event) {
        const form = event.target;
        event.preventDefault();
        const v = (name) => (form.elements[name] ? form.elements[name].value.trim() : '');
        if (form.id === 'drLookup') {
            S.lookupName = v('name');
            return act(async () => { S.lookup = (await LeagueAPI.get(api(`/lookup?name=${encodeURIComponent(S.lookupName)}`))).people; });
        }
        if (form.id === 'drFix') {
            const what = v('what');
            const body = { reason: v('reason'), overall: v('overall') ? Number(v('overall')) : null, upid: v('upid') || null };
            return act(() => LeagueAPI.post(api(`/admin/${what}`), body), 'Pick corrected.');
        }
        if (form.id === 'drOverride') return act(() => LeagueAPI.post(api('/admin/override'), { upid: v('upid'), action: v('action'), reason: v('reason') }), 'Pool updated.');
        if (form.dataset.decide) {
            const approve = event.submitter && event.submitter.value === 'yes';
            const body = { approve, note: v('note') || null, rank: v('rank') ? Number(v('rank')) : null, fypd: form.elements.fypd.checked };
            return act(() => LeagueAPI.post(api(`/admin/requests/${form.dataset.decide}`), body), approve ? 'Player added to the pool.' : 'Request turned down.');
        }
        return undefined;
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const host = $('draftRoom');
        if (!host) return;
        if (typeof authManager === 'undefined' || !authManager.isAuthenticated() || !authManager.getTeam()) {
            host.innerHTML = '<p class="league-empty">Log in to open the draft room. <a href="login.html">Log in</a></p>';
            return;
        }
        host.innerHTML = '<p class="league-empty">Opening the draft room…</p>';
        try {
            const out = await LeagueAPI.get('/draft');
            S.list = out.drafts;
        } catch (err) {
            host.innerHTML = err.status === 503
                ? '<p class="league-empty">The draft room has not been switched on yet.</p>'
                : `<p class="league-msg error">${esc(err.message)}</p>`;
            return;
        }
        const asked = new URLSearchParams(location.search).get('draft');
        const chosen = S.list.find((d) => d.draft_id === asked) || S.list.find((d) => d.status !== 'complete') || S.list[0];
        if (!chosen) {
            host.innerHTML = '<p class="league-empty">No draft is set up yet. The next one appears here when it is.</p>';
            return;
        }
        S.id = chosen.draft_id;
        host.addEventListener('click', onClick);
        host.addEventListener('input', onInput);
        host.addEventListener('change', onChange);
        host.addEventListener('submit', onSubmit);
        await poll(true);
        setInterval(() => poll(false), POLL_MS);
        setInterval(tickClock, 250);
    });
})();
