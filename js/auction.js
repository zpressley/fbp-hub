/**
 * FBP Hub – Auction Portal  v3.1
 * ─────────────────────────────────────────────────────────────────────────────
 * Constitution Art 5 Sec 4 enforced on the frontend:
 *
 *   OB  • Mon 3pm – end of day Tue  · min $10  · 1 per team per week
 *   CB  • Wed 12:00am – Fri 9:00pm  · min current high + $5  · 1 per team per prospect per day
 *        · Lower-seeded team (worse record) may priority-match at current high amount
 *   Match/Forfeit  • Sat 12:00am – Sun 10:00am, OB manager only
 *   Processing     • Sunday — read-only results view
 *
 * UPID is the canonical prospect identifier stored in bids.
 * Player names are resolved from combined_players.json for display only.
 *
 * Bid records (data/auction_current.json → bids[]):
 *   { team: 'WAR', prospect_id: '<UPID>', amount: 15, bid_type: 'OB' | 'CB', timestamp: ISO }
 *
 * Phones get one ruled block per prospect; desktop gets the full team grid.
 * Column order derived from standings.json rank (worst → best).
 * Left = highest rank number = worst record = highest CB tiebreak priority.
 */

(function () {
  'use strict';

  const DATA = window.FBPHub?.config?.dataPath || './data/';
  const API  = (typeof AUTH_CONFIG !== 'undefined' && AUTH_CONFIG?.workerUrl) || '';

  // ── State ──────────────────────────────────────────────────────────────────
  let _state    = null;
  let _players  = [];     // unowned Farm prospects (full records)
  let _byUpid   = {};     // UPID → player record (for name/position resolution)
  let _wizbucks = {};
  let _myTeam   = null;
  let _phase    = 'off_week';
  let _priority = [];     // column order derived from standings (worst → best)
  let _modal    = { prospectId: null, prospectName: null };
  let _tick     = null;
  let _obEligible = [];  // sorted eligible prospects for OB search
  let _loadError = false;        // auction state could not be fetched
  let _searchCloseBound = false; // outside-click handler for the OB search is bound once
  // The database auction (the bot's FBP_AUCTION_DB switch). When the API answers with a board
  // instead of the 2026 JSON state, the page shows what the board says and the service decides
  // every rule; nothing below changes while the switch is off.
  let _db        = false;
  let _board     = null;   // the board as the API sent it
  let _fetchedAt = 0;      // browser clock when the board arrived, to keep server time moving

  // ── Fetch helpers ────────────────────────────────────────────────────────────
  async function fetchJSON(path) {
    try {
      const r = await fetch(path, { cache: 'no-store' });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }

  async function loadAuctionState() {
    if (API) {
      try {
        // With a login the database board adds this team's own WizBucks; the 2026 API ignores it.
        const token = sessionToken();
        const r = await fetch(`${API}/api/auction/current`, {
          cache: 'no-store',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (r.ok) return await r.json();
      } catch { /* fall through to static JSON */ }
    }
    return fetchJSON(`${DATA}auction_current.json`);
  }

  function sessionToken() {
    try {
      if (typeof authManager !== 'undefined' && authManager.isAuthenticated?.())
        return authManager.getSession?.()?.token || null;
    } catch { /* guest */ }
    return null;
  }

  /** The board as the 2026 bid list the rest of the page reads. */
  function bidsFromBoard(board) {
    return board.prospects.flatMap(p => p.bids.map(b => ({
      team: b.team, prospect_id: p.upid, amount: b.amount, bid_type: b.bid_type, timestamp: b.placed_at,
    })));
  }

  function boardProspect(pid) {
    return _board?.prospects.find(p => String(p.upid) === String(pid)) || null;
  }

  /** Now. The database auction runs on the server's clock, not the browser's. */
  function now() {
    if (_db && _board?.server_now) return new Date(new Date(_board.server_now).getTime() + (Date.now() - _fetchedAt));
    return new Date();
  }

  function etDate(d) {
    return new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  }

  /** Friday 9pm to Saturday: challenges are closed and the match window has not opened. */
  function betweenWindows() {
    return _db && _phase === 'off_week' && _board?.week_status === 'open';
  }

  /** Resolves once main.js has loaded standings, the WizBucks wallet and managers. */
  function whenHubReady() {
    const hub = window.FBPHub;
    if (!hub || (hub.data?.standings && hub.data?.wizbucks)) return Promise.resolve();
    return new Promise(resolve => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      if (typeof hub.on === 'function') hub.on('ready', finish);
      setTimeout(finish, 6000);
    });
  }

  async function loadAll() {
    const [auc, players, wb] = await Promise.all([
      loadAuctionState(),
      fetchJSON(`${DATA}combined_players.json`),
      fetchJSON(`${DATA}wizbucks.json`),
    ]);

    _loadError = !auc;
    _db       = !!auc && Array.isArray(auc.prospects);
    _board    = _db ? auc : null;
    _fetchedAt = Date.now();
    _state    = _db ? { phase: auc.phase, week_start: auc.week_start, bids: bidsFromBoard(auc) }
              : auc     || { phase: 'off_week', bids: [] };
    _phase    = _state.phase || 'off_week';
    _wizbucks = wb      || {};

    // Derive priority order from standings (worst rank → best = highest CB tiebreak priority)
    const standings = window.FBPHub?.data?.standings?.standings;
    if (Array.isArray(standings) && standings.length) {
      _priority = [...standings]
        .sort((a, b) => b.rank - a.rank)
        .map(t => t.manager);
    } else {
      _priority = [];
    }
    // The week's own order, snapshotted when it opened
    if (_db) _priority = _board.priority_order || [];

    // Build UPID lookup from ALL players (for resolving bid prospect_ids)
    const allPlayers = Array.isArray(players) ? players : [];
    _byUpid = {};
    for (const p of allPlayers) {
      if (p.upid) _byUpid[String(p.upid)] = p;
    }

    // Eligible prospects: Farm type, unowned
    _players = allPlayers.filter(p =>
      p.player_type === 'Farm' && !p.FBP_Team && !p.manager
    );

    _myTeam = getMyTeam();

    if (_db) {
      // Names and positions come with the board; the team is the one the login was verified as
      for (const p of _board.prospects) {
        const known = _byUpid[String(p.upid)] || {};
        _byUpid[String(p.upid)] = { ...known, upid: p.upid, name: p.name, position: p.positions || known.position };
      }
      if (_board.me) _myTeam = _board.me.team;
    }
  }

  /** Resolve a UPID to a display name. Falls back to the raw pid string. */
  function resolveName(pid) {
    const p = _byUpid[String(pid)];
    return p ? p.name : String(pid);
  }

  /** Resolve a UPID to position string, or empty. */
  function resolvePos(pid) {
    const p = _byUpid[String(pid)];
    return p?.position || '';
  }

  /** Prospect name as a link to the player page (global helper from js/main.js). */
  function prospectLink(pid) {
    const p = _byUpid[String(pid)];
    if (p && typeof window.playerLinkHTML === 'function') return window.playerLinkHTML(p);
    return esc(resolveName(pid));
  }

  /** Team tag linking to the team's roster (global helper from js/main.js). */
  function teamTag(abbr) {
    if (!abbr) return '';
    if (typeof window.createTeamBadge === 'function') return window.createTeamBadge(abbr);
    return esc(abbr);
  }

  function getMyTeam() {
    try {
      if (typeof authManager !== 'undefined' && authManager.isAuthenticated?.())
        return authManager.getTeam?.()?.abbreviation || null;
    } catch { /* guest */ }
    return null;
  }

  // ── WizBucks ───────────────────────────────────────────────────────────────
  /**
   * CRITICAL: balances come from the WizBucks wallet, data/wizbucks.json
   * (see CRITICAL_RULES.md). The wallet is keyed by full team name; managers.json
   * is used only to turn an abbreviation into that name, never for amounts.
   * Returns null when the wallet has no entry, so a missing balance is shown
   * as unknown instead of as $0.
   */
  function getWalletBalance(abbr) {
    if (!abbr) return null;
    // Database auction: the board carries the signed-in team's balance and nobody else's
    if (_db) return _board.me && _board.me.team === abbr ? _board.me.balance : null;
    const wallet = (_wizbucks && Object.keys(_wizbucks).length) ? _wizbucks : (window.FBPHub?.data?.wizbucks || {});
    const meta = (window.FBPHub?.data?.managers?.teams || {})[abbr];
    const name = meta?.name || (typeof TEAM_NAMES !== 'undefined' ? TEAM_NAMES[abbr] : null);
    const val  = (name != null ? wallet[name] : undefined) ?? wallet[abbr];
    return typeof val === 'number' ? val : null;
  }

  function getBalance(abbr) {
    return getWalletBalance(abbr) ?? 0;
  }

  function fmtBalance(abbr) {
    const v = getWalletBalance(abbr);
    return v === null ? '—' : `$${v}`;
  }

  function computeCommitted(abbr, bids) {
    bids = bids || (_state?.bids || []);
    const pids = getActiveProspectIds(bids);
    return pids.reduce((sum, pid) => {
      const w = computeWinner(pid, bids);
      return w?.team === abbr ? sum + w.amount : sum;
    }, 0);
  }

  // ── Bid logic ──────────────────────────────────────────────────────────────
  function getActiveProspectIds(bids) {
    const seen = new Set(), out = [];
    for (const b of bids) {
      if (b.bid_type === 'OB') {
        const pid = String(b.prospect_id);
        if (!seen.has(pid)) { seen.add(pid); out.push(pid); }
      }
    }
    return out;
  }

  /**
   * Winning bid per prospect.
   * 1. Highest amount.
   * 2. Tie (any type) → priority order wins (worst record = leftmost in _priority).
   *    Exception: multiple OBs (shouldn't happen) → earliest timestamp.
   * Note: OBs do NOT automatically beat CBs in a tie — a lower-seeded CB can
   * priority-match an OB at the same amount and tentatively win (OB team then
   * decides match/forfeit during the OB Final window).
   */
  function computeWinner(prospectId, bids) {
    const pid  = String(prospectId);
    if (_db) {
      // The service names the high bidder (an equal bid belongs to the lower seed)
      const p = boardProspect(pid);
      if (!p || !p.high_team) return null;
      const top = p.bids.find(b => b.team === p.high_team && b.amount === p.high_amount);
      return { team: p.high_team, amount: p.high_amount, type: top?.bid_type || 'OB' };
    }
    const mine = bids.filter(b => String(b.prospect_id) === pid);
    if (!mine.length) return null;

    const byTeam = {};
    for (const b of mine) {
      const amt = Number(b.amount) || 0;
      if (!byTeam[b.team] || amt > Number(byTeam[b.team].amount)) byTeam[b.team] = b;
    }

    const maxAmt = Math.max(...Object.values(byTeam).map(b => Number(b.amount)));
    const tied   = Object.values(byTeam).filter(b => Number(b.amount) === maxAmt);

    if (tied.length === 1) return { team: tied[0].team, amount: maxAmt, type: tied[0].bid_type };

    // Multiple OBs at same amount (rare edge case): earliest timestamp wins.
    const obs = tied.filter(b => b.bid_type === 'OB');
    if (obs.length > 1 && obs.length === tied.length) {
      obs.sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
      return { team: obs[0].team, amount: maxAmt, type: 'OB' };
    }

    // All other ties (OB vs CB priority match, CB vs CB): priority order wins.
    const cols = _priority;
    for (const t of cols) {
      const b = tied.find(b => b.team === t);
      if (b) return { team: t, amount: maxAmt, type: b.bid_type };
    }
    return { team: tied[0].team, amount: maxAmt, type: tied[0].bid_type };
  }

  function getTeamBid(prospectId, teamAbbr, bids) {
    const pid  = String(prospectId);
    return bids.filter(b => String(b.prospect_id) === pid && b.team === teamAbbr)
               .reduce((best, b) => !best || Number(b.amount) > Number(best.amount) ? b : best, null);
  }

  function getOB(prospectId, bids) {
    return bids.find(b => String(b.prospect_id) === String(prospectId) && b.bid_type === 'OB') || null;
  }

  function alreadyCBToday(team, prospectId, bids) {
    const pid   = String(prospectId);
    const today = now().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    return bids.some(b =>
      b.team === team && String(b.prospect_id) === pid &&
      b.bid_type === 'CB' && (_db ? etDate(b.timestamp) : (b.timestamp || '').slice(0, 10)) === today
    );
  }

  /** Friday spoiler-bid check: on Friday ET, team must have a prior CB on this prospect. */
  function isFridaySpoiler(team, prospectId, bids) {
    const dow = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long' }).format(now());
    if (dow !== 'Friday') return false;
    const pid = String(prospectId);
    return !bids.some(b => b.team === team && String(b.prospect_id) === pid && b.bid_type === 'CB');
  }

  // ── Phase rendering ────────────────────────────────────────────────────────
  // Window ends, as [weekday (0 = Sunday), hour] in Eastern time.
  const PHASE_ENDS = {
    ob_window: { dow: 3, hour: 0,  label: 'Closes end of day Tue ET' },
    cb_window: { dow: 5, hour: 21, label: 'Closes Fri 9:00pm ET' },
    ob_final:  { dow: 0, hour: 10, label: 'Closes Sun 10:00am ET' },
  };

  /** Milliseconds until the next [weekday, hour] on the Eastern clock. */
  function msUntilET(dow, hour) {
    const parts = {};
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(new Date()).forEach(p => { parts[p.type] = Number(p.value); });
    // The Eastern wall clock, held in a UTC date so the arithmetic ignores the viewer's own zone.
    const now    = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const today  = new Date(now).getUTCDay();
    let target   = Date.UTC(parts.year, parts.month - 1, parts.day + ((dow - today + 7) % 7), hour, 0, 0);
    if (target <= now) target += 7 * 86400000;
    return target - now;
  }

  function fmtCountdown(ms) {
    const mins = Math.max(0, Math.floor(ms / 60000));
    const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    if (d > 0) return `${d}d ${h}h left`;
    if (h > 0) return `${h}h ${m}m left`;
    return `${m}m left`;
  }

  /** The window that is running: { label, ms, verb }, or null when nothing is. */
  function phaseClock() {
    if (_loadError) return null;
    if (_db) {
      const end = betweenWindows()
        ? { label: 'Match or forfeit opens Sat 12:00am ET', verb: 'Opens in' }
        : PHASE_ENDS[_phase];
      if (!end || !_board.phase_ends_at) return null;
      return { label: end.label, verb: end.verb || 'Closes in', ms: new Date(_board.phase_ends_at) - now() };
    }
    const end = PHASE_ENDS[_phase];
    return end ? { label: end.label, verb: 'Closes in', ms: msUntilET(end.dow, end.hour) } : null;
  }

  function renderCountdown() {
    const el = document.getElementById('phaseCountdown');
    if (!el) return;
    const end = phaseClock();
    const ms  = end ? end.ms : null;
    // A window never has more than five days to run; anything longer means the
    // published phase and the clock disagree, so show the closing time alone.
    renderBoard();
    if (!end) { el.textContent = ''; el.hidden = true; return; }
    el.hidden = false;
    // The clock itself hangs on the board; this line says when the window shuts.
    el.innerHTML = ms !== null && ms <= 5 * 86400000
      ? `<span class="auc-countdown-label">${esc(end.label)}</span><span class="auc-sr"> (${esc(fmtCountdown(ms))})</span>`
      : `<span class="auc-countdown-label">${esc(end.label)}</span>`;
  }

  /**
   * The auction's scoreboard: time left in the open window, then the signed-in
   * team's balance (from the wallet), what its leading bids commit, and what is
   * left to bid with. Presentation only; the figures are the ones renderWBBar used.
   */
  function renderBoard() {
    const el = document.getElementById('aucBoard');
    if (!el || typeof window.scoreboardHTML !== 'function') return;
    const cols = [];
    const end = phaseClock();
    const ms  = end ? end.ms : null;
    if (ms !== null && ms <= 5 * 86400000) {
      const mins = Math.max(0, Math.floor(ms / 60000));
      const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
      cols.push(d > 0
        ? { label: end.verb, plates: [String(d), String(h)], keys: ['Days', 'Hrs'] }
        : { label: end.verb, plates: [String(h), String(m).padStart(2, '0')], keys: ['Hrs', 'Min'] });
    }
    if (_myTeam) {
      const balance   = getWalletBalance(_myTeam);
      const committed = _db && _board.me ? _board.me.committed : computeCommitted(_myTeam, _state?.bids || []);
      cols.push({ label: 'Balance', plates: [balance === null ? '—' : `$${balance}`], href: 'wizbucks.html' });
      cols.push({ label: 'Committed', plates: [`$${committed}`] });
      cols.push({ label: 'Available', plates: [balance === null ? '—' : `$${Math.max(0, balance - committed)}`] });
    }
    el.innerHTML = cols.length
      ? window.scoreboardHTML(cols, { label: _myTeam ? `${_myTeam} auction scoreboard` : 'Auction clock', cls: 'auc-board' })
      : '';
  }

  function renderPhase() {
    const banner  = document.getElementById('phaseBanner');
    const titleEl = document.getElementById('phaseTitle');
    const subEl   = document.getElementById('phaseSub');
    if (!banner) return;

    const cfgs = {
      ob_window:  { cls:'phase-ob',    title:'Opening bids are open',       sub:'$10 minimum, one opening bid per team this week' },
      cb_window:  { cls:'phase-cb',    title:'Challenges are open',         sub:'Raise the high bid by $5 or more, one challenge per prospect a day' },
      ob_final:   { cls:'phase-match', title:'Match or forfeit',            sub:'Opening bidders: match the high challenge or let the prospect go' },
      processing: { cls:'phase-proc',  title:'Results are being processed', sub:'Winners post to Transactions once the commissioner signs off' },
      off_week:   { cls:'phase-off',   title:'No auction this week',        sub:'The portal opens Monday at 3pm ET during the regular season' },
      error:      { cls:'phase-off',   title:'Auction status unavailable',  sub:'The auction data could not be loaded. Refresh to try again.' },
    };
    if (_db) {
      // What the database auction does differently from the 2026 copy above
      if (_board.week_status === 'resolved') {
        cfgs.processing = { cls:'phase-proc', title:'Results are in', sub:'Winners paid the amounts below and the prospects are on their farm teams' };
      } else {
        cfgs.processing = { cls:'phase-proc', title:'Results are being worked out', sub:'Bidding closed Sunday at 10:00am ET. Winners post here within a few minutes.' };
      }
      if (betweenWindows()) {
        cfgs.off_week = { cls:'phase-off', title:'Challenges are closed', sub:'Opening bidders can match or forfeit from Saturday 12:00am ET' };
      }
      renderRulesDb();
    }
    const key = _loadError ? 'error' : (cfgs[_phase] ? _phase : 'off_week');
    const cfg = cfgs[key];
    banner.className  = 'auc-phase-banner ' + cfg.cls;
    if (titleEl) titleEl.textContent = cfg.title;
    if (subEl)   subEl.textContent   = cfg.sub;

    banner.querySelectorAll('.auc-sched-item').forEach(item => {
      const on = !_loadError && item.dataset.phase === _phase;
      item.classList.toggle('is-current', on);
      if (on) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
    });
    renderCountdown();
  }

  /** The rules as the auction service enforces them (database auction only). */
  function renderRulesDb() {
    const grid = document.querySelector('.auc-rules-grid');
    if (!grid || grid.dataset.db) return;
    grid.dataset.db = '1';
    const minOb = _board.min_ob ?? 10, raise = _board.min_raise ?? 5;
    grid.innerHTML = `
      <div class="auc-rule"><strong>Opening bid (OB)</strong>: $${esc(minOb)} minimum. One per team each week and one per prospect,
        Mon 3pm to end of day Tue ET. An opening bid nobody challenges wins at the amount bid.</div>
      <div class="auc-rule"><strong>Challenge bid (CB)</strong>: at least $${esc(raise)} over the high bid, or the same amount if you sit
        lower in the standings than the high bidder. One per prospect a day, unless you still hold the high bid.
        On Friday you can only challenge a prospect you already challenged this week. Wed 12:00am to Fri 9:00pm ET.</div>
      <div class="auc-rule"><strong>Saturday match</strong>: the opening bidder may match the top challenge and win at that amount,
        or forfeit, until Sunday 10:00am ET. A decision is final, and no decision is a forfeit.</div>
      <div class="auc-rule"><strong>No ties</strong>: an equal bid belongs to the team lower in the standings (left column).
        Bids cannot be withdrawn, and WizBucks held by your high bids cannot be bid again. A team that cannot pay
        for every win gives up wins until it can, and each one passes to the next bidder.</div>`;
  }

  // ── WB bar ─────────────────────────────────────────────────────────────────
  function renderWBBar() {
    const bar = document.getElementById('wbBar');
    if (!bar) return;
    bar.style.display = '';

    const loginPrompt = document.getElementById('wbLoginPrompt');
    bar.classList.toggle('is-guest', !_myTeam);
    if (_myTeam) {
      if (loginPrompt) loginPrompt.style.display = 'none';
      const bids      = _state?.bids || [];
      const balance   = getWalletBalance(_myTeam);
      const committed = computeCommitted(_myTeam, bids);
      const teamEl    = document.getElementById('wbTeamLabel');
      if (teamEl) teamEl.innerHTML = teamTag(_myTeam);
      setText('wbCommitted', `$${committed}`);
      renderBoard();
      if (balance === null) {
        // No wallet entry: say so instead of showing a balance of $0.
        setText('wbTotal', '—');
        setText('wbAvailable', '—');
      } else {
        setText('wbTotal', `$${balance}`);
        setText('wbAvailable', `$${Math.max(0, balance - committed)}`);
      }
    } else {
      if (loginPrompt) loginPrompt.style.display = '';
      ['wbTeamLabel','wbTotal','wbCommitted','wbAvailable'].forEach(id => setText(id, '—'));
      renderBoard();
    }
  }

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  // ── Lots ───────────────────────────────────────────────────────────────────
  /** One record per prospect up for auction, with everything both layouts need. */
  function buildLots(bids) {
    return getActiveProspectIds(bids).map(pid => {
      const ob     = getOB(pid, bids);
      const winner = computeWinner(pid, bids);
      const obTeam = ob?.team || '';
      const teams  = [...new Set(bids.filter(b => String(b.prospect_id) === pid).map(b => b.team))];
      const teamBids = teams.map(t => getTeamBid(pid, t, bids)).filter(Boolean)
        .sort((a, b) => (Number(b.amount) - Number(a.amount)) || (_priority.indexOf(a.team) - _priority.indexOf(b.team)));
      const myBid  = _myTeam ? getTeamBid(pid, _myTeam, bids) : null;
      const canBid = canBidOnProspect(pid, bids);
      const highCB = winner && winner.team !== obTeam ? winner : null;

      let status = null;
      if (_myTeam && winner?.team === _myTeam) {
        status = { kind: 'lead', text: `You lead at $${winner.amount}` };
      } else if (myBid && winner) {
        status = { kind: 'outbid', text: `Outbid at $${winner.amount} · your bid $${myBid.amount}` };
      }

      // Why this team cannot challenge right now (challenge window only)
      let blocked = '';
      if (_phase === 'cb_window' && _myTeam && !canBid && obTeam !== _myTeam) {
        if (isFridaySpoiler(_myTeam, pid, bids)) blocked = 'Friday bids need an earlier challenge on this prospect';
        else if (alreadyCBToday(_myTeam, pid, bids)) blocked = 'You have already challenged this prospect today';
      }

      // Database auction: the opening bidder's Match or Forfeit, once made, is final and public
      const decision = _db ? (boardProspect(pid)?.decision || null) : null;
      let decided = '';
      if (decision && highCB) {
        const who = !!_myTeam && obTeam === _myTeam ? 'You' : obTeam;
        decided = decision === 'match'
          ? `${who} matched at $${highCB.amount}. This is final.`
          : `${who} forfeited. ${highCB.team} leads at $${highCB.amount}.`;
      }

      // A match beats the challenge it matched, so "you lead" would mislead the challenger
      if (decision === 'match' && highCB && _myTeam) {
        if (obTeam === _myTeam) status = { kind: 'lead', text: `You matched at $${highCB.amount}` };
        else if (highCB.team === _myTeam) status = { kind: 'outbid', text: `${obTeam} matched your $${highCB.amount}` };
      }

      return { pid, ob, obTeam, winner, teamBids, myBid, canBid, highCB, status, blocked, decided,
               isMine: !!_myTeam && obTeam === _myTeam, pos: resolvePos(pid) };
    });
  }

  function bidButtonHTML(lot, cls) {
    return `<button type="button" class="${cls}" data-bid="${esc(lot.pid)}">${lot.myBid ? 'Raise' : 'Challenge'}</button>`;
  }

  function matchButtonsHTML(lot) {
    return `<button type="button" class="auc-match-btn" data-pid="${esc(lot.pid)}" data-action="match">Match $${lot.highCB.amount}</button>` +
           `<button type="button" class="auc-forfeit-btn" data-pid="${esc(lot.pid)}" data-action="forfeit">Forfeit</button>`;
  }

  /** Phone and tablet: one ruled block per prospect, bids listed high to low. */
  function lotListHTML(lots) {
    return `<div class="auc-lots">` + lots.map(lot => {
      const pos = lot.pos ? `<span class="prospect-pos">${esc(lot.pos)}</span>` : '';
      const bidsHTML = lot.teamBids.map(b => {
        const lead = lot.winner?.team === b.team;
        return `<li class="auc-lot-bid${lead ? ' winning' : ''}${b.team === _myTeam ? ' mine' : ''}">
          ${teamTag(b.team)}<span class="auc-bid-amount">$${esc(b.amount)}</span><span class="auc-bid-marker">${esc(b.bid_type)}</span>${lead ? '<span class="auc-lot-lead">leads</span>' : ''}
        </li>`;
      }).join('');

      let actions = '';
      if (_phase === 'cb_window' && lot.canBid) actions = bidButtonHTML(lot, 'auc-lot-btn');
      else if (lot.blocked) actions = `<span class="auc-lot-note">${esc(lot.blocked)}</span>`;
      else if (lot.decided) actions = `<span class="auc-lot-note">${esc(lot.decided)}</span>`;
      else if (_phase === 'ob_final' && lot.isMine) {
        actions = lot.highCB ? matchButtonsHTML(lot) : `<span class="auc-lot-note">No challengers. Your opening bid stands.</span>`;
      }

      return `<article class="auc-lot${lot.isMine ? ' my-row' : ''}">
        <div class="auc-lot-head">
          <div class="auc-lot-name">${pos}${prospectLink(lot.pid)}</div>
          <div class="auc-lot-high"><span class="auc-lot-high-label">High bid</span>${typeof window.slotHTML === 'function' ? window.slotHTML(lot.winner ? '$' + lot.winner.amount : '–') : `<span class="auc-lot-high-amt">${lot.winner ? '$' + esc(lot.winner.amount) : '–'}</span>`}</div>
        </div>
        <div class="auc-lot-meta">Opened by ${teamTag(lot.obTeam)}<span class="auc-lot-time">${lot.ob?.timestamp ? esc(fmtTime(lot.ob.timestamp)) : ''}</span></div>
        ${lot.status ? `<div class="auc-lot-status ${lot.status.kind}">${esc(lot.status.text)}</div>` : ''}
        <ul class="auc-lot-bids">${bidsHTML}</ul>
        ${actions ? `<div class="auc-lot-actions">${actions}</div>` : ''}
      </article>`;
    }).join('') + `</div>`;
  }

  /** Desktop: the full grid, one column per team in priority order. */
  function gridTableHTML(lots) {
    const cols     = _priority;
    const showSat  = _phase === 'ob_final' && lots.some(l => l.isMine || l.decided);

    // Database auction: a team's balance is its own business, so the column is left out
    let hdr = `<th class="th-claim">Prospect</th><th class="th-team">OB by</th>${_db ? '' : '<th class="th-balance">WB Bal</th>'}<th class="th-spend">Committed</th><th class="th-time">OB Time</th>`;
    cols.forEach((abbr, i) => {
      hdr += `<th class="th-bid${abbr === _myTeam ? ' my-col' : ''}"><div class="th-team-badge">${teamTag(abbr)}<span class="th-priority">P${i + 1}</span></div></th>`;
    });
    if (showSat) hdr += `<th class="th-sat">Saturday</th>`;

    const bids = _state?.bids || [];
    let body = '';
    for (const lot of lots) {
      body += `<tr class="${lot.isMine ? 'my-row' : ''}">
        <td class="td-claim">${lot.pos ? `<span class="prospect-pos">${esc(lot.pos)}</span>` : ''}${prospectLink(lot.pid)}</td>
        <td class="td-team">${teamTag(lot.obTeam)}</td>
        ${_db ? '' : `<td class="td-balance">${fmtBalance(lot.obTeam)}</td>`}
        <td class="td-spend">$${computeCommitted(lot.obTeam, bids)}</td>
        <td class="td-time">${lot.ob?.timestamp ? esc(fmtTime(lot.ob.timestamp)) : '–'}</td>`;

      for (const team of cols) {
        const bid      = lot.teamBids.find(b => b.team === team);
        const isWinner = lot.winner?.team === team;
        const mine     = team === _myTeam;
        const cls = 'auc-bid-cell' + (isWinner ? ' winning' : '') + (mine ? ' my-col' : '') + (mine && bid && !isWinner ? ' my-bid' : '');
        let content = bid
          ? `<span class="auc-bid-amount">$${esc(bid.amount)}</span><span class="auc-bid-marker">${esc(bid.bid_type)}</span>`
          : `<span class="auc-bid-empty">–</span>`;
        if (mine && _phase === 'cb_window' && lot.canBid) {
          content = (bid ? content : '') + bidButtonHTML(lot, 'auc-cell-btn');
        }
        body += `<td class="${cls}"${isWinner ? ' title="Leading bid"' : ''}>${content}</td>`;
      }

      if (showSat) {
        body += lot.isMine
          ? (lot.decided ? `<td class="auc-match-cell"><span class="auc-lot-note">${esc(lot.decided)}</span></td>`
            : lot.highCB ? `<td class="auc-match-cell">${matchButtonsHTML(lot)}</td>` : `<td class="auc-match-cell"><span class="auc-lot-note">No challengers</span></td>`)
          : (lot.decided ? `<td class="auc-match-cell"><span class="auc-lot-note">${esc(lot.decided)}</span></td>` : `<td></td>`);
      }
      body += `</tr>`;
    }

    let foot = `<td colspan="${_db ? 4 : 5}" class="td-total-label">Leading totals</td>`;
    for (const team of cols) {
      const total = lots.reduce((s, lot) => lot.winner?.team === team ? s + lot.winner.amount : s, 0);
      foot += `<td class="td-total${total > 0 ? ' has-total' : ''}${team === _myTeam ? ' my-col' : ''}">$${total}</td>`;
    }
    if (showSat) foot += `<td></td>`;

    return `<div class="auc-table-scroll">
      <table class="auc-table">
        <thead><tr>${hdr}</tr></thead>
        <tbody>${body}</tbody>
        <tfoot><tr>${foot}</tr></tfoot>
      </table>
    </div>`;
  }

  /** Opening-bid entry: one search field and one button, the same on every screen. */
  function obFormHTML(bids, lots) {
    if (_phase !== 'ob_window' || !_myTeam) return '';
    const myOB = bids.find(b => b.team === _myTeam && b.bid_type === 'OB');
    if (myOB) {
      return `<div class="auc-ob-form is-done"><div class="auc-ob-form-title">Your opening bid is in</div>
        <p class="auc-ob-form-sub">${prospectLink(myOB.prospect_id)} at $${esc(myOB.amount)}. Each team places one opening bid a week.</p></div>`;
    }
    const activeUpids = new Set(lots.map(l => l.pid));
    _obEligible = _db ? [] : _players
      .filter(p => p.upid && !activeUpids.has(String(p.upid)))
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    return `<div class="auc-ob-form">
      <label class="auc-ob-form-title" for="newProspectSearch">Place your opening bid</label>
      <p class="auc-ob-form-sub">One per team each week, $10 minimum. Search for an unowned prospect.</p>
      <div class="auc-ob-form-row">
        <div class="auc-prospect-search-wrap">
          <input type="text" class="auc-prospect-search" id="newProspectSearch" placeholder="Search prospect…" autocomplete="off">
          <input type="hidden" id="newProspectUpid">
          <div class="auc-prospect-results" id="prospectResults"></div>
        </div>
        <button type="button" class="auc-add-ob-btn" id="placeNewOB">Place bid</button>
      </div>
    </div>`;
  }

  // ── Main grid ──────────────────────────────────────────────────────────────
  function renderGrid() {
    const wrapper = document.getElementById('auctionGridWrapper');
    if (!wrapper) return;

    if (_loadError) {
      wrapper.innerHTML = `<div class="auc-empty" role="alert"><p class="auc-empty-title">The auction could not be loaded</p>
        <p>Check your connection and try again. No bids have been changed.</p>
        <button type="button" class="auc-lot-btn" id="auctionRetry">Try again</button></div>`;
      document.getElementById('auctionRetry')?.addEventListener('click', refresh);
      return;
    }

    const bids = _state?.bids || [];

    if (_phase === 'off_week' && !betweenWindows()) {
      wrapper.innerHTML = ''; // the banner above already says there is no auction this week
      return;
    }

    const lots = buildLots(bids);

    if (_phase === 'processing') {
      if (_db && _board.summary) renderResultsDb(wrapper, _board.summary);
      else renderProcessingView(wrapper, lots);
      return;
    }

    const empty = _phase === 'ob_window'
      ? 'No opening bids yet this week.'
      : 'No prospects were opened for bidding this week.';

    wrapper.innerHTML = noticeHTML() + obFormHTML(bids, lots) + (lots.length
      ? lotListHTML(lots) + gridTableHTML(lots)
      : `<div class="auc-empty"><p class="auc-empty-title">${empty}</p></div>`);

    // Events — pass UPID as pid, resolve name for display
    wrapper.querySelectorAll('[data-bid]').forEach(btn => {
      btn.addEventListener('click', () => openBidModal(btn.dataset.bid, resolveName(btn.dataset.bid), 'CB'));
    });
    document.getElementById('placeNewOB')?.addEventListener('click', () => {
      const upid = document.getElementById('newProspectUpid')?.value;
      if (!upid) { document.getElementById('newProspectSearch')?.focus(); return; }
      openBidModal(upid, resolveName(upid), 'OB');
    });
    _bindProspectSearch();
    wrapper.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', () => handleMatchForfeit(btn.dataset.pid, btn.dataset.action));
    });
  }

  /** Database auction: the week as it resolved. Final; the service has charged and assigned. */
  function renderResultsDb(wrapper, summary) {
    const how = { OB_ONLY: 'Opening bid, no challengers', OB_MATCH: 'Opening bidder matched', CB_WIN: 'Challenge bid' };
    const amount = v => typeof window.slotHTML === 'function' ? window.slotHTML('$' + v, 'slot-sm') : '$' + esc(v);
    const rows = (summary.results || []).map(r => `<tr class="${r.team === _myTeam ? 'my-row' : ''}">
        <td class="td-claim">${prospectLink(r.upid)}<span class="auc-result-how">${esc(how[r.outcome] || '')}</span></td>
        <td class="td-team">${teamTag(r.team)}</td>
        <td class="td-balance">${amount(r.amount)}</td>
      </tr>`).join('') + (summary.unsold || []).map(u => `<tr>
        <td class="td-claim">${esc(u.name)}<span class="auc-result-how">Not sold: ${esc(u.reason)}</span></td>
        <td class="td-team">–</td><td class="td-balance">–</td>
      </tr>`).join('');
    wrapper.innerHTML = `
      <p class="auc-results-note">Final results for the week of ${esc(summary.week_start)}. Opening bids return Monday at 3pm ET.</p>
      <table class="auc-results-table">
        <thead><tr><th class="th-claim">Prospect</th><th class="th-team">Winner</th><th class="th-balance">Paid</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="3" class="auc-results-empty">No bids this week</td></tr>'}</tbody>
      </table>`;
  }

  // A message from the auction service about the last action (database auction only)
  let _notice = null;
  function noticeHTML() {
    if (!_notice) return '';
    return `<p class="auc-notice${_notice.bad ? ' is-bad' : ''}" role="${_notice.bad ? 'alert' : 'status'}">${esc(_notice.text)}</p>`;
  }

  function renderProcessingView(wrapper, lots) {
    const rows = lots.map(lot => `<tr class="${lot.winner?.team === _myTeam ? 'my-row' : ''}">
        <td class="td-claim">${lot.pos ? `<span class="prospect-pos">${esc(lot.pos)}</span>` : ''}${prospectLink(lot.pid)}</td>
        <td class="td-team">${lot.winner ? teamTag(lot.winner.team) : '–'}</td>
        <td class="td-balance">${lot.winner ? '$' + esc(lot.winner.amount) : '–'}</td>
      </tr>`).join('');
    wrapper.innerHTML = `
      <p class="auc-results-note">Leading bids at the close. Final results post to <a href="transactions.html">Transactions</a>.</p>
      <table class="auc-results-table">
        <thead><tr><th class="th-claim">Prospect</th><th class="th-team">Winner</th><th class="th-balance">Amount</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="3" class="auc-results-empty">No bids this week</td></tr>'}</tbody>
      </table>`;
  }

  // ── Prospect search (OB form) ────────────────────────────────────────────────
  function _bindProspectSearch() {
    const input   = document.getElementById('newProspectSearch');
    const hidden  = document.getElementById('newProspectUpid');
    const results = document.getElementById('prospectResults');
    if (!input || !results) return;

    let _debounce = null;

    input.addEventListener('input', () => {
      clearTimeout(_debounce);
      hidden.value = '';  // clear selection when typing
      _debounce = setTimeout(() => _showResults(input.value.trim()), 120);
    });

    input.addEventListener('focus', () => {
      if (input.value.trim()) _showResults(input.value.trim());
      // On phones, lift the form to the top so the results clear the keyboard and tab bar
      if (window.innerWidth < 768) input.closest('.auc-ob-form')?.scrollIntoView({ block: 'start' });
    });

    // Close on outside click (bound once; the form is re-rendered on refresh)
    if (!_searchCloseBound) {
      _searchCloseBound = true;
      document.addEventListener('click', e => {
        if (e.target.closest('.auc-prospect-search-wrap')) return;
        const open = document.getElementById('prospectResults');
        if (open) open.style.display = 'none';
      });
    }

    async function _showResults(q) {
      if (!q) { results.style.display = 'none'; return; }
      const lower = q.toLowerCase();
      let hits;
      if (_db) {
        // Who can take an opening bid is the service's call: ask it
        if (q.length < 2) { results.style.display = 'none'; return; }
        try {
          const r = await fetch(`${API}/api/auction/prospects?q=${encodeURIComponent(q)}`, { cache: 'no-store' });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          hits = ((await r.json()).prospects || []).map(p => ({ upid: p.upid, name: p.name, position: p.positions }));
        } catch {
          results.innerHTML = '<div class="auc-sr-empty">Search is not answering. Try again in a moment.</div>';
          results.style.display = 'block';
          return;
        }
        if (input.value.trim() !== q) return; // a newer search is already on its way
        const open = new Set((_board?.prospects || []).map(p => String(p.upid)));
        hits = hits.filter(p => !open.has(String(p.upid)));
        for (const p of hits) if (!_byUpid[String(p.upid)]) _byUpid[String(p.upid)] = p;
      } else hits = _obEligible.filter(p =>
        (p.name || '').toLowerCase().includes(lower)
      ).slice(0, 25);

      if (!hits.length) {
        results.innerHTML = '<div class="auc-sr-empty">No matching prospects</div>';
        results.style.display = 'block';
        return;
      }

      results.innerHTML = hits.map(p =>
        `<button type="button" class="auc-sr-item" data-upid="${esc(String(p.upid))}">
          <span class="auc-sr-name">${esc(p.name)}</span>
          ${p.position ? `<span class="auc-sr-pos">${esc(p.position)}</span>` : ''}
        </button>`
      ).join('');
      results.style.display = 'block';

      results.querySelectorAll('.auc-sr-item').forEach(item => {
        item.addEventListener('click', () => {
          hidden.value = item.dataset.upid;
          input.value = item.querySelector('.auc-sr-name').textContent;
          results.style.display = 'none';
        });
      });
    }
  }

  // ── Can bid on prospect? ─────────────────────────────────────────────────────────────
  function canBidOnProspect(prospectId, bids) {
    if (!_myTeam) return false;
    const ob = getOB(prospectId, bids);
    if (!ob || ob.team === _myTeam) return false;
    if (_phase === 'cb_window') {
      if (isFridaySpoiler(_myTeam, prospectId, bids)) return false;
      if (alreadyCBToday(_myTeam, prospectId, bids)) {
        // Same-day raises are allowed only when the team is still the high bidder.
        const winner = computeWinner(prospectId, bids);
        if (winner?.team !== _myTeam) return false;
      }
      return true;
    }
    return false;
  }

  // ── Bid modal ──────────────────────────────────────────────────────────────
  function openBidModal(prospectId, prospectName, defaultType) {
    if (!_myTeam) { window.location.href = 'login.html'; return; }
    _notice = null;
    _modal = { prospectId: String(prospectId), prospectName };

    const bids  = _state?.bids || [];
    const ob    = getOB(prospectId, bids);
    const myOB  = bids.find(b => b.team === _myTeam && b.bid_type === 'OB');

    const allowOB = _phase === 'ob_window' && !myOB && !ob;
    const isHighBidder = computeWinner(prospectId, bids)?.team === _myTeam;
    const allowCB = _phase === 'cb_window'
                    && ob && ob.team !== _myTeam
                    && (!alreadyCBToday(_myTeam, prospectId, bids) || isHighBidder)
                    && !isFridaySpoiler(_myTeam, prospectId, bids);

    if (!allowOB && !allowCB) {
      const reason = _phase === 'ob_window' && myOB ? 'You already placed your OB this week.'
        : isFridaySpoiler(_myTeam, prospectId, bids) ? 'Friday bids require a prior CB on this prospect earlier in the week.'
        : alreadyCBToday(_myTeam, prospectId, bids) ? 'You already challenged this prospect today.'
        : ob?.team === _myTeam ? "You can't challenge your own OB."
        : 'No bid action available right now.';
      alert(reason);
      return;
    }

    const activeType = defaultType === 'OB' && allowOB ? 'OB'
                     : defaultType === 'CB' && allowCB ? 'CB'
                     : allowOB ? 'OB' : 'CB';

    const btnOB = document.getElementById('typeOB');
    const btnCB = document.getElementById('typeCB');
    if (btnOB) { btnOB.disabled = !allowOB; btnOB.classList.toggle('active', activeType === 'OB'); }
    if (btnCB) { btnCB.disabled = !allowCB; btnCB.classList.toggle('active', activeType === 'CB'); }

    setText('bidModalProspect', prospectName);
    // Start from the minimum each time, not the amount left over from another prospect
    const amtReset = document.getElementById('bidAmount');
    if (amtReset) amtReset.value = '';
    refreshModalInfo(prospectId, activeType, bids);

    document.getElementById('bidModal').style.display = 'flex';
    document.getElementById('bidAmount')?.focus();
  }

  function refreshModalInfo(prospectId, bidType, bids) {
    const winner  = computeWinner(prospectId, bids);
    const ob      = getOB(prospectId, bids);
    const myBid   = getTeamBid(prospectId, _myTeam, bids);
    const amtEl   = document.getElementById('bidAmount');
    const hintEl  = document.getElementById('bidAmountHint');
    const infoEl  = document.getElementById('bidModalInfo');

    let minAmt = 10, info = '';
    const minOb    = _db ? (_board.min_ob ?? 10) : 10;
    const minRaise = _db ? (_board.min_raise ?? 5) : 5;

    if (bidType === 'OB') {
      minAmt = minOb;
      info = `Originating bid \u00B7 $${minOb} minimum \u00B7 Committed bids cannot be removed.`;
    } else {
      const high = winner?.amount ?? (ob ? Number(ob.amount) : 10);
      // Priority match: a lower-seeded team (earlier in _priority = worse record)
      // may match at the current high amount instead of raising +$5.
      const highTeam = winner?.team ?? ob?.team;
      const myPIdx   = _myTeam ? _priority.indexOf(_myTeam) : -1;
      const hiPIdx   = highTeam ? _priority.indexOf(highTeam) : -1;
      const canPriorityMatch = myPIdx >= 0 && hiPIdx >= 0 && myPIdx < hiPIdx;
      minAmt = canPriorityMatch ? high : high + minRaise;
      if (canPriorityMatch) {
        info = `Current high: $${high} \u00B7 Priority match available \u2014 you may bid $${high} (worse standings = higher CB priority)`;
      } else {
        info = `Current high: $${high} \u00B7 Minimum raise: $${minRaise} \u2192 bid at least $${minAmt}`;
      }
      if (myBid) info += ` \u00B7 Your current bid: $${myBid.amount}`;
      info += ' \u00B7 Committed bids cannot be removed.';
    }

    let available = _myTeam ? Math.max(0, getBalance(_myTeam) - computeCommitted(_myTeam, bids)) : 0;
    if (_db && _board.me) available = Math.max(0, _board.me.available);
    // For CB raises: if team's existing bid is the current winner, that committed
    // amount is replaced (not added to) by the new bid — add it back to available.
    if (bidType === 'CB' && myBid && winner && winner.team === _myTeam) {
      available = Math.max(0, available + winner.amount);
    }
    const maxAmt = _db ? Math.max(minAmt, available) : Math.max(minAmt, Math.floor(available / 5) * 5);

    // Not enough WizBucks for the minimum: say so before the manager tries to submit.
    // (Database auction with no balance on the board: let the service answer.)
    const short     = available < minAmt && !(_db && !_board.me);
    const submitBtn = document.getElementById('bidSubmitBtn');
    const errEl     = document.getElementById('bidModalError');
    if (submitBtn) submitBtn.disabled = short;
    if (short) showErr(errEl, `The minimum bid is $${minAmt} and you have $${available} available.`);
    else if (errEl) errEl.style.display = 'none';

    if (hintEl)  hintEl.textContent  = _db
      ? (_board.me ? `min $${minAmt} \u00B7 you have $${available} available` : `min $${minAmt}`)
      : short
      ? `$5 increments \u00B7 min $${minAmt}`
      : `$5 increments \u00B7 min $${minAmt} \u00B7 max $${maxAmt}`;
    if (infoEl)  infoEl.textContent  = info;
    if (amtEl) {
      amtEl.min   = minAmt;
      amtEl.max   = maxAmt;
      amtEl.value = Math.min(maxAmt, Math.ceil(Math.max(minAmt, Number(amtEl.value) || minAmt) / 5) * 5);
    }
  }

  // ── Submit — sends UPID as prospect_id ─────────────────────────────────────
  async function submitBid() {
    const btn    = document.getElementById('bidSubmitBtn');
    const errEl  = document.getElementById('bidModalError');
    const amtEl  = document.getElementById('bidAmount');
    const btnOB  = document.getElementById('typeOB');

    const bidType = btnOB?.classList.contains('active') ? 'OB' : 'CB';
    const amount  = Math.round(Number(amtEl?.value || 0));
    if (errEl) errEl.style.display = 'none';

    if (_db) {
      // Every rule is the service's; the page only refuses what is not a bid at all
      if (!amount || amount <= 0) return showErr(errEl, 'Enter a bid amount in whole WizBucks.');
    } else if (!amount || amount <= 0 || amount % 5 !== 0)
      return showErr(errEl, 'Amount must be a positive multiple of $5.');

    const bids      = _state?.bids || [];
    let available = getBalance(_myTeam) - computeCommitted(_myTeam, bids);
    // For CB raises: if team's existing bid is the current winner, the new bid
    // replaces that commitment — adjust available to reflect the incremental cost.
    if (bidType === 'CB') {
      const existingWin = computeWinner(_modal.prospectId, bids);
      if (existingWin && existingWin.team === _myTeam) {
        available += existingWin.amount;
      }
    }
    if (!_db && amount > available)
      return showErr(errEl, `Insufficient WizBucks. You have $${Math.max(0, available)} available.`);

    const session = typeof authManager !== 'undefined' ? authManager.getSession?.() : null;
    const token   = session?.token;
    if (!token) { window.location.href = 'login.html'; return; }

    btn.disabled = true;
    btn.textContent = 'Placing\u2026';

    try {
      const res = await fetch(`${API}/api/auction/bid`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ team: _myTeam, prospect_id: _modal.prospectId, amount, bid_type: bidType }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || body.error || `HTTP ${res.status}`);
      }
      document.getElementById('bidModal').style.display = 'none';
      if (_db) {
        const done = await res.json().catch(() => ({}));
        _notice = { text: done.message || `Bid placed: $${amount} on ${_modal.prospectName}.` };
      } else if (typeof window.showToast === 'function')
        window.showToast(`Bid placed: $${amount} ${bidType} on ${_modal.prospectName}`);
      await refresh();
    } catch (err) {
      // A network failure arrives as a bare TypeError; tell the manager what it means.
      showErr(errEl, err instanceof TypeError
        ? 'Could not reach the auction server. Your bid was not placed. Try again.'
        : String(err.message || err));
    } finally {
      btn.disabled = false;
      btn.textContent = 'Place bid';
    }
  }

  // ── Match / Forfeit ────────────────────────────────────────────────────────
  async function handleMatchForfeit(prospectId, action) {
    if (!_myTeam) return;
    const name = resolveName(prospectId);
    const label = action === 'match' ? 'Match the high bid' : 'Forfeit';
    if (!confirm(`${label} for ${name}?\nThis cannot be undone.`)) return;
    _notice = null;

    const session = typeof authManager !== 'undefined' ? authManager.getSession?.() : null;
    const token   = session?.token;
    if (!token) { window.location.href = 'login.html'; return; }

    try {
      const res = await fetch(`${API}/api/auction/match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ team: _myTeam, prospect_id: prospectId, decision: action, source: 'web' }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || body.error || `HTTP ${res.status}`);
      }
      if (_db) {
        const done = await res.json().catch(() => ({}));
        _notice = { text: done.message || (action === 'match' ? `You matched on ${name}.` : `You forfeited on ${name}.`) };
      } else if (typeof window.showToast === 'function')
        window.showToast(action === 'match' ? `Matched bid for ${name}` : `Forfeited ${name}`);
      await refresh();
    } catch (err) {
      if (_db) {
        _notice = { bad: true, text: err instanceof TypeError
          ? 'Could not reach the auction server. Your decision was not recorded. Try again.'
          : `Your decision was not recorded. ${err.message || err}` };
        renderGrid();
      } else alert('Error: ' + (err.message || err));
    }
  }

  // ── Refresh ────────────────────────────────────────────────────────────────
  async function refresh() {
    await loadAll();
    renderPhase();
    renderWBBar();
    renderGrid();
  }

  /** The 30-second refresh must not wipe a bid the manager is in the middle of entering. */
  function isEntering() {
    if (document.getElementById('bidModal')?.style.display === 'flex') return true;
    const search = document.getElementById('newProspectSearch');
    return !!search && (document.activeElement === search || !!search.value);
  }

  // ── Utils ──────────────────────────────────────────────────────────────────
  // No hardcoded fallback — priority is always derived from standings at load time

  function esc(s) {
    return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function fmtTime(ts) {
    try {
      return new Date(ts).toLocaleString('en-US', {
        timeZone: 'America/New_York', month:'numeric', day:'numeric',
        hour:'numeric', minute:'2-digit', hour12: true,
      });
    } catch { return String(ts).slice(0,16); }
  }

  function showErr(el, msg) {
    if (el) { el.textContent = msg; el.style.display = 'block'; }
  }

  function closeBidModal() {
    const modal = document.getElementById('bidModal');
    if (modal) modal.style.display = 'none';
  }

  // ── Init ───────────────────────────────────────────────────────────────────
  window.initAuctionPage = async function initAuctionPage() {
    // Standings (column order) and the WizBucks wallet come from main.js
    await whenHubReady();
    await refresh();

    if (_tick) clearInterval(_tick);
    _tick = setInterval(() => { if (isEntering()) renderCountdown(); else refresh(); }, 30000);

    document.getElementById('bidModalClose')?.addEventListener('click', closeBidModal);
    document.getElementById('bidModal')?.addEventListener('click', e => {
      if (e.target.id === 'bidModal') closeBidModal();
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeBidModal();
    });
    document.getElementById('bidSubmitBtn')?.addEventListener('click', submitBid);

    document.getElementById('bidModal')?.addEventListener('click', e => {
      const btn = e.target.closest('.auc-type-btn');
      if (!btn || btn.disabled) return;
      document.querySelectorAll('.auc-type-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      refreshModalInfo(_modal.prospectId, btn.dataset.type, _state?.bids || []);
    });

    document.getElementById('bidModal')?.addEventListener('click', e => {
      const btn = e.target.closest('.auc-amt-btn');
      if (!btn) return;
      const input = document.getElementById('bidAmount');
      const min   = Number(input.min) || 10;
      const max = Number(input.max) || 9999;
      let val = Math.round(((Number(input.value) || min) + Number(btn.dataset.delta)) / 5) * 5;
      input.value = Math.min(max, Math.max(min, val));
    });
  };

})();
