/**
 * FBP Hub - Live Draft Tracker
 * Real-time draft monitoring and updates
 */

// ============================================
// Draft page behavior
// - This page is accessible to everyone.
// - If there is no active draft payload from the API, we still render the
//   draft page in "planning" mode so managers can prep (pool/grid/order).
// ============================================

let DRAFT_STATE = {
    draftData: null,
    draftPool: null,
    draftOrder: null, // Loaded from draft_order_2026.json
    userTeam: null,
    updateInterval: null,
    timerInterval: null,
    // Default to keeper draft; managers can switch to prospect view if needed.
    // draft.html will override this if FBPHub.draftInitialMode is set to
    // 'prospect' by the preflight script.
    mode: 'keeper', // 'keeper' or 'prospect'
    initializedFromHint: false,
    // Enriched prospect data for the Draft Pool (from prospect_tags.json)
    tagsByUpid: {},
    prospectTagsLoaded: false,
    // Prospect PAD drop detection (aligned with draft-preview logic)
    droppedUpids: new Set(),
    // Guard so we only wire clock sticky behavior once
    clockStickyInitialized: false,
    // Guard so we don't duplicate event listeners when re-running initDraft()
    viewToggleInitialized: false,
    picksTabsInitialized: false,
    poolFiltersInitialized: false,
    // Draft pool sort state (mirrors draft-preview defaults)
    poolSort: { field: 'fv', direction: 'asc' }
};

/**
 * Return the draft-order slots to use for the current mode.
 *
 * draft_order_2026.json entries include a "draft" field (e.g. "prospect", "keeper");
 * if it matches the current mode, we filter to it. Otherwise we fall back
 * to the full list.
 *
 * For keeper draft, also applies buy-in and tax filtering:
 * - Rounds 1-3: only buyin_purchased=true
 * - Rounds 4+: only taxed_out=false
 */
function getDraftOrderSlotsForMode() {
    const slots = Array.isArray(DRAFT_STATE.draftOrder) ? DRAFT_STATE.draftOrder : [];
    const mode = (DRAFT_STATE.mode || '').toLowerCase();
    if (!mode) return slots;

    // If the JSON includes a "draft" field, treat it as authoritative and
    // return an empty list when the selected mode has no entries.
    const hasDraftField = slots.some(s => (s.draft || '').trim());
    if (!hasDraftField) return slots;

    let filtered = slots.filter(s => (s.draft || '').toLowerCase() === mode);
    
    // For keeper draft, apply additional filtering.
    // Must match backend (draft_manager.py load_draft_order) exactly so
    // that pick_index values align between API and frontend slots.
    if (mode === 'keeper') {
        filtered = filtered.filter(slot => {
            // Exclude picks filled by keepers
            if (slot.result === 'keeper') return false;
            // Exclude taxed-out picks
            if (slot.taxed_out === true) return false;
            // Exclude unpurchased buy-in picks
            if (slot.buyin_required && !slot.buyin_purchased) return false;
            return true;
        });
    }
    
    return filtered;
}

/**
 * Build a minimal "planning" draft payload so the draft page can render
 * (pool/grid/order/upcoming) even when the API has no active draft.
 */
function buildPlanningDraftData() {
    const season = new Date().getFullYear();
    const slots = getDraftOrderSlotsForMode();
    const order = slots.map(s => s.team).filter(Boolean);
    const totalRounds = slots.reduce((max, s) => Math.max(max, s.round || 0), 0);

    return {
        _planning: true,
        status: 'pre_draft',
        raw_status: 'planning',
        draft_type: DRAFT_STATE.mode || 'prospect',
        season: season,
        current_round: 1,
        current_pick: 0,
        current_team: null,
        picks: [],
        draft_order: order,
        total_rounds: totalRounds,
        pick_clock_seconds: 240
    };
}

function ensureDraftData() {
    if (DRAFT_STATE.draftData) return;
    DRAFT_STATE.draftData = buildPlanningDraftData();
}

function isActiveDraftPayload(draft) {
    return !!draft && draft.status === 'active_draft';
}

function getCurrentPickIndex(draft) {
    if (!draft) return null;
    if (Number.isInteger(draft.current_pick_index)) return draft.current_pick_index;

    // Fallback: DraftManager.current_pick_index tracks how many picks have
    // been made, which matches draft.picks.length for a well-formed payload.
    if (Array.isArray(draft.picks)) return draft.picks.length;
    return null;
}

function getCurrentOverallPickNumber(draft) {
    if (!draft) return null;
    if (Number.isInteger(draft.current_pick_overall)) return draft.current_pick_overall;
    const idx = getCurrentPickIndex(draft);
    if (idx != null) return idx + 1;

    // Legacy fallback (may be per-round pick number, not overall)
    return (draft.current_pick != null) ? draft.current_pick : null;
}

/**
 * Initialize draft page
 */
async function initDraft() {
    // If backend pre-detected an active draft type, honor it on first load
    // only. After that, allow managers to switch views locally.
    if (!DRAFT_STATE.initializedFromHint && window.FBPHub && FBPHub.draftInitialMode && (FBPHub.draftInitialMode === 'keeper' || FBPHub.draftInitialMode === 'prospect')) {
        DRAFT_STATE.mode = FBPHub.draftInitialMode;
        DRAFT_STATE.initializedFromHint = true;
    }

    // Sync toggle UI with current mode (ensures Prospect is visibly active
    // when the prospect draft is live)
    updateDraftModeUI();

    console.log('🎯 Initializing draft tracker...', DRAFT_STATE.mode);

    // Clear any previous polling/timer loops (initDraft can be re-run via setDraftMode)
    if (DRAFT_STATE.updateInterval) clearInterval(DRAFT_STATE.updateInterval);
    if (DRAFT_STATE.timerInterval) clearInterval(DRAFT_STATE.timerInterval);

    // Get user team (optional - can view draft without auth)
    if (typeof authManager !== 'undefined' && authManager.isAuthenticated()) {
        DRAFT_STATE.userTeam = authManager.getTeam();
    }

    // Load schedule/config if API is available (for labels under toggle)
    await loadDraftConfig();

    // Load draft order from static JSON file
    await loadDraftOrder();

    // Load draft data for current mode (may be null if there is no active draft)
    await loadDraftData(DRAFT_STATE.mode);
    ensureDraftData();

    // Load prospect tags + PAD drop data, then wire pool filters and render.
    await loadProspectTagsForDraft();
    await loadDroppedProspectsForDraft();

    if (!DRAFT_STATE.poolFiltersInitialized) {
        setupDraftPoolFilters();
        DRAFT_STATE.poolFiltersInitialized = true;
    }

    await displayDraftPool();

    // Always show the main draft UI; we keep the draft page usable even when
    // the API has no active draft so managers can plan ahead.
    const inactiveEl = document.getElementById('draftInactive');
    const contentEl = document.getElementById('draftContent');
    if (contentEl) contentEl.style.display = 'block';
    if (inactiveEl) inactiveEl.style.display = 'none';

    // Initialize display (works for both planning + active drafts)
    updateDraftHeader();
    updateOnTheClock();
    displayRecentPicks();
    displayUpcomingPicks();

    if (!DRAFT_STATE.viewToggleInitialized) {
        setupViewToggle();
        DRAFT_STATE.viewToggleInitialized = true;
    }
    if (!DRAFT_STATE.picksTabsInitialized) {
        setupPicksTabs();
        DRAFT_STATE.picksTabsInitialized = true;
    }

    // Poll for updates so the page can transition from planning → active when
    // the backend draft actually starts.
    DRAFT_STATE.updateInterval = setInterval(refreshDraftData, 5000);

    // Start timer countdown (no-op unless status=active_draft and raw_status=active)
    startPickTimer();

    // Set up sticky clock banner once
    setupClockSticky();
}

/**
 * Load draft order from draft_order_2026.json
 */
async function loadDraftOrder() {
    try {
        const response = await fetch('data/draft_order_2026.json');
        if (response.ok) {
            const data = await response.json();
            DRAFT_STATE.draftOrder = data;
            console.log('✅ Loaded draft order:', data.length, 'total picks');
        } else {
            console.warn('Could not load draft_order_2026.json');
        }
    } catch (e) {
        console.error('Error loading draft order:', e);
    }
}

/**
 * Load draft configuration (scheduled dates) from /api/draft/config.
 * This populates the helper text under the Keeper/Prospect toggle.
 */
async function loadDraftConfig() {
    const apiBase = FBPHub.config?.apiBase || null;
    if (!apiBase) return; // nothing to do without API

    try {
        const url = new URL('/api/draft/config', apiBase);
        const response = await fetch(url.toString(), {
            cache: 'no-store',
        });
        if (!response.ok) return;
        const cfg = await response.json();

        const el = document.getElementById('draftSchedule');
        if (!el) return;

        const keeperDate = cfg?.keeper?.scheduled_date ? new Date(cfg.keeper.scheduled_date) : null;
        const prospectDate = cfg?.prospect?.scheduled_date ? new Date(cfg.prospect.scheduled_date) : null;

        function fmt(d) {
            if (!d) return 'TBD';
            return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: ET_TZ });
        }

        el.textContent = `Keeper Draft: ${fmt(keeperDate)}  •  Prospect Draft: ${fmt(prospectDate)}`;
    } catch (e) {
        console.error('Error loading draft config', e);
    }
}

/**
 * Load draft data for the given draft type ('keeper' or 'prospect').
 */
async function loadDraftData(draftType) {
    const apiBase = FBPHub.config?.apiBase || null;

    try {
        if (apiBase) {
            // Prefer live API via Cloudflare Worker → Render → health.py
            const url = new URL('/api/draft/active', apiBase);
            url.searchParams.set('draft_type', draftType || 'keeper');
            // Cache-bust to avoid any intermediate caching (Worker/CDN/etc.)
            url.searchParams.set('_ts', String(Date.now()));

            const response = await fetch(url.toString(), {
                cache: 'no-store',
            });
            if (response.ok) {
                const data = await response.json();
                DRAFT_STATE.draftData = data || null;
            } else {
                console.warn('API /api/draft/active returned', response.status);
                DRAFT_STATE.draftData = null;
            }
        } else {
            // Fallback: static JSON for local testing
            const basePath = (typeof FBPHub !== 'undefined' && FBPHub.config?.dataPath)
                ? FBPHub.config.dataPath
                : './data/';
            const response = await fetch(`${basePath}draft_active.json`, {
                cache: 'no-store',
                headers: { 'Cache-Control': 'no-cache' },
            });
            if (response.ok) {
                const data = await response.json();
                DRAFT_STATE.draftData = data || null;
            } else {
                console.warn('draft_active.json not found or not OK; assuming no active draft');
                DRAFT_STATE.draftData = null;
            }
        }
    } catch (e) {
        console.error('Error loading draft data', e);
        DRAFT_STATE.draftData = null;
    }
    
    // Note: we no longer fetch draft_pool.json. The live draft UI is driven
    // entirely by the /api/draft/active payload from the bot API. If we
    // ever want a local "pool" view, we can derive it from combined_players
    // (FBPHub.data.players) instead of a separate JSON file.
}

/**
 * Refresh draft data
 */
async function refreshDraftData() {
    const oldDraft = DRAFT_STATE.draftData;
    const oldStatus = oldDraft?.status;
    const oldPickIndex = getCurrentPickIndex(oldDraft);
    const oldClock = oldDraft?.clock_started_at;

    await loadDraftData(DRAFT_STATE.mode);

    // If the API doesn't have an active draft, stay in planning mode.
    if (!DRAFT_STATE.draftData) {
        ensureDraftData();
    }

    const draft = DRAFT_STATE.draftData;

    // No timers in planning mode.
    if (!isActiveDraftPayload(draft)) {
        if (DRAFT_STATE.timerInterval) {
            clearInterval(DRAFT_STATE.timerInterval);
            DRAFT_STATE.timerInterval = null;
        }
        updateDraftHeader();
        updateOnTheClock();
        displayUpcomingPicks();
        return;
    }

    // Transition planning → active: refresh everything once.
    if (oldStatus !== 'active_draft' && draft.status === 'active_draft') {
        updateDraftHeader();
        updateOnTheClock();
        displayRecentPicks();
        displayUpcomingPicks();
        startPickTimer();
        return;
    }

    const newPickIndex = getCurrentPickIndex(draft);
    const newClock = draft.clock_started_at;

    const pickChanged = oldPickIndex !== newPickIndex;
    const clockChanged = oldClock !== newClock;

    if (pickChanged) {
        console.log('📢 New pick detected!');
        updateDraftHeader();
        updateOnTheClock();
        displayRecentPicks();
        displayUpcomingPicks();
        // Re-render draft pool so the just-drafted player is removed
        displayDraftPool();

        // Show notification
        showPickNotification();
        return;
    }

    // If the clock was restarted (pause/resume/forklift toggle/etc.), refresh
    // the banner so the countdown syncs even without a new pick.
    if (clockChanged) {
        updateOnTheClock();
    }

    // Keep upcoming list fresh regardless.
    displayUpcomingPicks();
}

/**
 * Update draft header
 */
function updateDraftHeader() {
    const draft = DRAFT_STATE.draftData;
    if (!draft) return;
    
    // Update title
    const draftTypeText = draft.draft_type === 'keeper' ? 'Keeper' : 'Prospect';
    document.getElementById('draftTitle').textContent = `${draft.season} ${draftTypeText} Draft`;

    // Update status badge
    const statusEl = document.getElementById('draftStatus');
    if (statusEl) {
        const statusSpan = statusEl.querySelector('span');
        let label = 'Pre-draft';
        switch (draft.status) {
            case 'active_draft':
                label = (draft.raw_status === 'paused') ? 'Paused' : 'Draft in progress';
                break;
            case 'draft_day':
                label = 'Draft day';
                break;
            case 'post_draft':
                label = 'Draft complete';
                break;
            case 'pre_draft':
            default:
                label = 'Pre-draft';
        }
        if (statusSpan) {
            statusSpan.textContent = label;
        }
    }
}

/**
 * Update on-the-clock display
 */
function updateOnTheClock() {
    const draft = DRAFT_STATE.draftData;
    const teamEl = document.getElementById('clockTeam');
    const nameEl = document.getElementById('clockTeamName');
    const quickPickSection = document.getElementById('quickPickSection');
    const timerDisplay = document.getElementById('timerDisplay');
    const timerBar = document.getElementById('timerBar');
    const clockRoundEl = document.getElementById('clockRound');
    const clockPickEl = document.getElementById('clockPickOverall');
    const clockNextEl = document.getElementById('clockNext');

    if (!draft || draft.status !== 'active_draft' || !draft.current_team) {
        // No active draft or no current team: clear clock state
        if (teamEl) teamEl.textContent = '--';
        if (nameEl) nameEl.textContent = 'No team on the clock';
        if (quickPickSection) quickPickSection.style.display = 'none';
        if (DRAFT_STATE.timerInterval) {
            clearInterval(DRAFT_STATE.timerInterval);
            DRAFT_STATE.timerInterval = null;
        }
        if (timerDisplay) timerDisplay.textContent = '--:--';
        if (timerBar) timerBar.style.width = '0%';
        if (clockRoundEl) clockRoundEl.textContent = '-';
        if (clockPickEl) clockPickEl.textContent = '-';
        if (clockNextEl) clockNextEl.textContent = 'Next Pick: —';
        return;
    }

    const clockTeam = draft.current_team;
    const teamName = TEAM_NAMES[clockTeam] || clockTeam;

    // Desktop: abbrev still available via #clockTeam; on mobile we hide it via CSS
    if (teamEl) teamEl.textContent = clockTeam;
    // Show full name + abbreviation on a single line
    if (nameEl) nameEl.textContent = `${teamName} (${clockTeam})`;
    // Compact single-line OTC format (timer updates live via startPickTimer)
    const overall = getCurrentOverallPickNumber(draft);
    if (clockRoundEl) clockRoundEl.textContent = '';
    if (clockPickEl) {
        const pk = overall != null ? `P${overall}` : '-';
        const displayName = window.innerWidth <= 767 ? clockTeam : `${teamName} (${clockTeam})`;
        clockPickEl.textContent = `OTC: ${displayName} - R${draft.current_round || '-'} - ${pk} - --:--`;
    }

    // Compute next pick
    if (clockNextEl && Array.isArray(draft.draft_order)) {
        const order = draft.draft_order;
        const currentIndex = getCurrentPickIndex(draft);
        const nextIndex = (currentIndex != null) ? currentIndex + 1 : null;

        if (nextIndex != null && nextIndex >= 0 && nextIndex < order.length) {
            const nextTeam = order[nextIndex];
            const nextName = TEAM_NAMES[nextTeam] || nextTeam;
            clockNextEl.textContent = window.innerWidth <= 767
                ? `Next Pick: ${nextTeam}`
                : `Next Pick: ${nextName} (P${nextIndex + 1})`;
        } else {
            clockNextEl.textContent = 'Next Pick: —';
        }
    }

    // Apply solid team colors to the on-the-clock banner
    const banner = document.getElementById('clockBanner');
    if (banner && FBPHub && FBPHub.data) {
        const tc = (FBPHub.data.teamColors && FBPHub.data.teamColors[clockTeam]) || null;
        const background = tc && tc.primary ? tc.primary : getTeamColor(clockTeam);
        const border = tc && tc.secondary ? tc.secondary : background;
        banner.style.background = background;
        banner.style.borderColor = border;
        
        // Auto-adjust text color based on background luminance
        if (typeof getContrastTextColor === 'function') {
            const textColor = getContrastTextColor(background);
            banner.style.color = textColor;
            // Also update all text elements within the banner
            const textElements = banner.querySelectorAll('.clock-label, .clock-team-name, .clock-team, .clock-center-labels, .clock-center-values span, .clock-time-value, .clock-next');
            textElements.forEach(el => {
                el.style.color = textColor;
            });
        }
    }

    // Show quick pick if it's user's turn
    if (quickPickSection) {
        if (DRAFT_STATE.userTeam && DRAFT_STATE.userTeam.abbreviation === clockTeam) {
            quickPickSection.style.display = 'block';
        } else {
            quickPickSection.style.display = 'none';
        }
    }

    // Restart timer only when active
    startPickTimer();
}

/**
 * Start pick timer countdown
 */
function startPickTimer() {
    if (DRAFT_STATE.timerInterval) {
        clearInterval(DRAFT_STATE.timerInterval);
    }
    
    const draft = DRAFT_STATE.draftData;
    // Only run countdown when the draft is truly active (not paused).
    if (!draft || !draft.clock_started_at || draft.status !== 'active_draft' || draft.raw_status !== 'active') {
        // No active timer - show placeholder
        const timerEl = document.getElementById('timerDisplay');
        const timerBar = document.getElementById('timerBar');
        if (timerEl) timerEl.textContent = '--:--';
        if (timerBar) timerBar.style.width = '0%';
        return;
    }
    let clockStarted = new Date(draft.clock_started_at);
    const timeLimit = draft.pick_clock_seconds || 240; // 4 minutes to match Discord bot
    
    // If clock started in the future, use current time instead
    const now = new Date();
    if (clockStarted > now) {
        console.warn('⚠️ Clock started in future! Using current time instead. Bot sent:', draft.clock_started_at);
        clockStarted = now;
    }
    
    // Debug logging
    console.log('⏱️ Timer starting:', {
        clock_started_at: draft.clock_started_at,
        clockStarted: clockStarted,
        pick_clock_seconds: draft.pick_clock_seconds,
        timeLimit: timeLimit,
        now: now
    });
    
    DRAFT_STATE.timerInterval = setInterval(() => {
        const now = new Date();
        let elapsed = Math.floor((now - clockStarted) / 1000);
        
        let remaining = Math.max(0, timeLimit - elapsed);
        
        // Cap at 59:59 maximum display (shouldn't happen with 4min limit)
        if (remaining > 3599) {
            console.error('Timer showing invalid time:', remaining, 'seconds. Resetting to limit.');
            remaining = timeLimit;
        }
        
        // Update timer display
        const minutes = Math.floor(remaining / 60);
        const seconds = remaining % 60;
        const timeLabel = `${minutes}:${seconds.toString().padStart(2, '0')}`;
        const timerEl = document.getElementById('timerDisplay');
        if (timerEl) timerEl.textContent = timeLabel;

        // Update compact OTC line with live timer (all screen sizes)
        const clockRoundEl = document.getElementById('clockRound');
        const clockPickEl = document.getElementById('clockPickOverall');
        if (clockRoundEl && clockPickEl && draft?.current_round != null && draft.current_pick != null) {
            clockRoundEl.textContent = '';
            const overall = getCurrentOverallPickNumber(draft);
            const overallLabel = overall != null ? `P ${overall}` : `P ${draft.current_pick}`;
            const draftTeamName = TEAM_NAMES[draft.current_team] || draft.current_team;
            const displayName = window.innerWidth <= 767 ? draft.current_team : `${draftTeamName} (${draft.current_team})`;
            clockPickEl.textContent = `OTC: ${displayName} - R${draft.current_round} - ${overallLabel} - ${timeLabel}`;
        }
        
        // Update timer bar
        const percentage = (remaining / timeLimit) * 100;
        document.getElementById('timerBar').style.width = `${percentage}%`;
        
        // Color based on time remaining
        const timerBar = document.getElementById('timerBar');
        // The bar keeps the theme's accent fill and turns to the banner's
        // own text colour for the last minute.
        timerBar.style.backgroundColor = remaining < 60 ? 'currentColor' : '';
        
        if (remaining === 0) {
            clearInterval(DRAFT_STATE.timerInterval);
        }
    }, 1000);
}

/**
 * Display draft picks view (delegates to All Picks / My Picks renderers).
 */
function displayRecentPicks() {
    renderAllPicks();
    renderMyPicks();
}

/**
 * Render "All Picks" grouped by round (with FYPD/DC labels).
 */
function renderAllPicks() {
    const container = document.getElementById('allPicksList');
    const countEl = document.getElementById('picksCount');
    const draft = DRAFT_STATE.draftData;

    if (!container || !countEl) return;

    if (!draft || !Array.isArray(draft.picks) || draft.picks.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-hourglass-start"></i>
                <p>No picks have been made yet</p>
            </div>
        `;
        countEl.textContent = '0 picks';
        return;
    }

    const picks = draft.picks;
    const totalPicks = picks.length;
    const maxPicks = Array.isArray(draft.draft_order) ? draft.draft_order.length : null;

    countEl.textContent = maxPicks ? `${totalPicks} / ${maxPicks}` : `${totalPicks} picks`;

    // Group by round
    const byRound = {};
    picks.forEach(pick => {
        const rd = pick.round || 1;
        if (!byRound[rd]) byRound[rd] = [];
        byRound[rd].push(pick);
    });

    let html = '';
    Object.keys(byRound).map(Number).sort((a, b) => a - b).forEach(rd => {
        const roundPicks = byRound[rd];
        if (!roundPicks || roundPicks.length === 0) return;

        const rawType = roundPicks[0]?.round_type || (rd <= 2 ? 'fypd' : 'dc');
        const roundType = rawType === 'fypd' ? 'FYPD' : 'DC';
        const roundTypeClass = rawType === 'fypd' ? 'fypd' : 'dc';

        html += `
            <div class="round-header">
                <span>Round ${rd}</span>
                <span class="round-type-badge ${roundTypeClass}">${roundType}</span>
            </div>
        `;

        const myTeamAbbr = DRAFT_STATE.userTeam?.abbreviation;

        roundPicks
            .slice()
            .sort((a, b) => (a.pick_number || 0) - (b.pick_number || 0))
            .forEach(pick => {
                const isMyPick = myTeamAbbr && pick.team === myTeamAbbr;
                html += `
                    <div class="pick-result-card ${isMyPick ? 'my-pick' : ''}">
                        <div class="pick-result-number">${rd}.${pick.pick_number}</div>
                        <div class="pick-result-team">${teamLinkHTML(pick.team)}</div>
                        <div class="pick-result-player">${playerLinkHTML(pick.player_name)}</div>
                        <div class="pick-result-type">${roundType}</div>
                    </div>
                `;
            });
    });

    container.innerHTML = html;
}

/**
 * Render "My Picks" list for the authenticated manager.
 */
function renderMyPicks() {
    const container = document.getElementById('myPicksList');
    const draft = DRAFT_STATE.draftData;

    if (!container) return;

    if (!draft || !Array.isArray(draft.picks)) {
        container.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-hourglass-start"></i>
                <p>No active draft data available</p>
            </div>
        `;
        return;
    }

    const myTeam = DRAFT_STATE.userTeam?.abbreviation;
    if (!myTeam) {
        container.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-user-circle"></i>
                <p>Log in to see your picks</p>
            </div>
        `;
        return;
    }

    const myPicks = draft.picks.filter(p => p.team === myTeam);

    if (myPicks.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-clipboard"></i>
                <p>${myTeam} hasn't made any picks yet</p>
            </div>
        `;
        return;
    }

    container.innerHTML = myPicks
        .slice()
        .sort((a, b) => {
            const ai = Number.isInteger(a.pick_index) ? a.pick_index : null;
            const bi = Number.isInteger(b.pick_index) ? b.pick_index : null;
            if (ai != null && bi != null) return ai - bi;

            const ar = a.round || 0;
            const br = b.round || 0;
            if (ar !== br) return ar - br;

            return (a.pick_number || 0) - (b.pick_number || 0);
        })
        .map(pick => {
            const rawType = pick.round_type || (pick.round <= 2 ? 'fypd' : 'dc');
            const roundType = rawType === 'fypd' ? 'FYPD' : 'DC';

            const overall = Number.isInteger(pick.pick_index) ? (pick.pick_index + 1) : null;
            const label = overall != null
                ? `PK ${overall} (Rd ${pick.round}, Pk ${pick.pick_number})`
                : `Rd ${pick.round}, Pk ${pick.pick_number}`;

            return `
                <div class="pick-result-card my-pick">
                    <div class="pick-result-number">${label}</div>
                    <div class="pick-result-player">${pick.player_name}</div>
                    <div class="pick-result-team">${pick.team}</div>
                    <div class="pick-result-type">${roundType}</div>
                </div>
            `;
        })
        .join('');
}

/**
 * Setup main view toggle (Pool / Picks / Grid / Order)
 */
function setupViewToggle() {
    const viewBtns = document.querySelectorAll('.view-btn');
    const views = document.querySelectorAll('.draft-view');
    
    viewBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetView = btn.dataset.view;
            
            viewBtns.forEach(b => b.classList.remove('active'));
            views.forEach(v => v.classList.remove('active'));
            
            btn.classList.add('active');
            document.getElementById(`${targetView}-view`).classList.add('active');
            
            // Load view-specific content
            if (targetView === 'pool') {
                displayDraftPool();
            } else if (targetView === 'grid') {
                displayDraftGrid();
            } else if (targetView === 'order') {
                displayDraftOrder();
            } else if (targetView === 'recent') {
                displayRecentPicks();
            }
        });
    });
}

/**
 * Setup picks sub-tabs (All Picks / My Picks)
 */
function setupPicksTabs() {
    const tabButtons = document.querySelectorAll('.picks-tab-btn');
    const allList = document.getElementById('allPicksList');
    const myList = document.getElementById('myPicksList');

    if (!tabButtons.length || !allList || !myList) return;

    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const view = btn.dataset.picksView;

            tabButtons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            if (view === 'my') {
                myList.classList.add('active');
                allList.classList.remove('active');
            } else {
                allList.classList.add('active');
                myList.classList.remove('active');
            }
        });
    });
}

/**
 * Display full draft grid
 * Uses draft_order_2026.json as the source of truth for grid layout
 */
function displayDraftGrid() {
    const draft = DRAFT_STATE.draftData;
    const container = document.getElementById('draftGrid');
    if (!container) return;

    const selector = document.getElementById('roundSelector');
    if (!selector) return;

    // Must have draft order loaded from draft_order_2026.json
    if (!DRAFT_STATE.draftOrder || DRAFT_STATE.draftOrder.length === 0) {
        container.innerHTML = '<div class="empty-state">Draft order not loaded. Please ensure draft_order_2026.json exists.</div>';
        return;
    }

    const orderSlots = getDraftOrderSlotsForMode();
    if (!orderSlots.length) {
        container.innerHTML = '<div class="empty-state">Draft order not available for this draft type.</div>';
        return;
    }

    // Build a map of made picks by slot index for easy lookup.
    // pick_index from the API is the 0-based index into the filtered
    // draft order, which matches orderSlots exactly.
    const picksByIndex = new Map();
    if (draft && Array.isArray(draft.picks)) {
        draft.picks.forEach(p => {
            const idx = p.pick_index;
            if (idx != null && (p.player_name || '')) {
                picksByIndex.set(idx, p);
            }
        });
    }

    // Group draft order by round
    const orderByRound = {};
    orderSlots.forEach((slot, idx) => {
        const r = slot.round;
        if (!orderByRound[r]) orderByRound[r] = [];
        orderByRound[r].push({ ...slot, globalIndex: idx });
    });

    const rounds = Object.keys(orderByRound).map(Number).sort((a, b) => a - b);
    const maxRound = Math.max(...rounds);

    // Build round selector
    selector.innerHTML = '';
    for (let i = 1; i <= maxRound; i++) {
        const option = document.createElement('option');
        option.value = i;
        option.textContent = `Round ${i}`;
        if (draft && i === draft.current_round) option.selected = true;
        selector.appendChild(option);
    }

    selector.onchange = (e) => {
        const value = e.target.value;
        const roundNum = value === 'current' ? 'current' : parseInt(value, 10);
        scrollToRound(roundNum);
    };

    // Determine current pick index for highlighting (only meaningful when active).
    // current_pick_index from the API is the 0-based slot index into the
    // filtered draft order, matching orderSlots / globalIndex.
    const currentPickIndex = getCurrentPickIndex(draft) ?? -1;

    // Build grid HTML using draft order as the source of truth
    let gridHTML = '';
    rounds.forEach(round => {
        const roundSlots = orderByRound[round] || [];
        
        // For keeper draft: rounds 1-3 are VC (Veteran Contract) rounds
        // For prospect draft: legacy FYPD/DC labels (though keeper is now default)
        let roundLabel = `Round ${round}`;
        if (DRAFT_STATE.mode === 'keeper' && round <= 3) {
            roundLabel += ' — VC';
        } else if (DRAFT_STATE.mode === 'prospect') {
            const roundType = roundSlots[0]?.round_type === 'fypd' ? 'FYPD' : 'DC';
            roundLabel += ` — ${roundType}`;
        }

        const picksHTML = roundSlots.map(slot => {
            const team = slot.team;
            const overallPick = slot.globalIndex + 1;
            const pick = picksByIndex.get(slot.globalIndex) || null;

            const isCurrent = slot.globalIndex === currentPickIndex;
            const isPicked = !!pick;
            const playerName = pick ? pick.player_name : '—';

            const metaParts = [`#${overallPick}`];
            if (pick?.position) metaParts.push(pick.position);
            if (pick?.mlb_team) metaParts.push(pick.mlb_team);
            const meta = metaParts.join(' • ');

            return `
                <div class="grid-pick ${isCurrent ? 'current' : ''} ${isPicked ? 'picked' : ''}">
                    <div class="grid-pick-team">${team || ''}</div>
                    <div class="grid-pick-player">${isPicked && pick?.player_name ? playerLinkHTML(pick.player_name) : playerName}</div>
                    <div class="grid-pick-meta">${meta}</div>
                </div>
            `;
        }).join('');

        gridHTML += `
            <div class="draft-round" id="round-${round}">
                <div class="draft-round-header">
                    <div class="draft-round-title">${roundLabel} (${roundSlots.length} picks)</div>
                </div>
                <div class="draft-round-picks">
                    ${picksHTML}
                </div>
            </div>
        `;
    });

    container.innerHTML = gridHTML;
}

/**
 * Display draft order
 */
function displayDraftOrder() {
    const draft = DRAFT_STATE.draftData;
    const container = document.getElementById('draftOrderList');
    if (!draft || !container) return;

    // If the payload includes team_slots (BC/DC slots per team), use that
    // as the primary source so we can present a consolidated summary.
    const teamSlots = draft.team_slots && typeof draft.team_slots === 'object'
        ? draft.team_slots
        : null;

    if (teamSlots) {
        const orderList = Array.isArray(draft.draft_order) ? draft.draft_order : [];
        const firstIndex = {};
        orderList.forEach((team, idx) => {
            if (firstIndex[team] === undefined) firstIndex[team] = idx;
        });

        const teams = Object.keys(teamSlots).sort((a, b) => {
            const ia = firstIndex[a] ?? 9999;
            const ib = firstIndex[b] ?? 9999;
            if (ia !== ib) return ia - ib;
            return a.localeCompare(b);
        });

        container.innerHTML = teams.map(team => {
            const slot = teamSlots[team] || {};
            const bcSlots = slot.bc_slots ?? 0;
            const dcSlots = slot.dc_slots ?? 0;
            const bcUsed = slot.bc_used ?? 0;
            const dcUsed = slot.dc_used ?? 0;

            return `
                <div class="order-team-card">
                    <div class="order-team-info">
                        <div class="order-position">${team}</div>
                        <div>
                            <div class="order-team-name">${TEAM_NAMES[team] || team}</div>
                            <div class="order-team-sub">
                                BC: ${bcUsed}/${bcSlots} &middot; DC: ${dcUsed}/${dcSlots}
                            </div>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
        return;
    }

    // Fallback: simple view based on how many total picks each team owns.
    const countsByTeam = {};
    (draft.draft_order || []).forEach(team => {
        countsByTeam[team] = (countsByTeam[team] || 0) + 1;
    });

    const teamsInOrder = Object.keys(countsByTeam).sort((a, b) => {
        const ia = (draft.draft_order || []).indexOf(a);
        const ib = (draft.draft_order || []).indexOf(b);
        return ia - ib;
    });

    container.innerHTML = teamsInOrder.map((team, idx) => {
        const totalPicks = countsByTeam[team] || 0;
        const teamPicks = (draft.picks || []).filter(p => p.team === team);

        return `
            <div class="order-team-card">
                <div class="order-team-info">
                    <div class="order-position">${idx + 1}</div>
                    <div>
                        <div class="order-team-name">${team} - ${TEAM_NAMES[team] || team}</div>
                        <div class="order-team-sub">
                            Total slots: ${totalPicks}
                        </div>
                    </div>
                </div>
                <div class="order-picks-count">${teamPicks.length} selected</div>
            </div>
        `;
    }).join('');
}

/**
 * Scroll to specific round
 */
function scrollToRound(roundNum) {
    if (roundNum === 'current') {
        roundNum = DRAFT_STATE.draftData.current_round;
    }
    
    const roundEl = document.getElementById(`round-${roundNum}`);
    if (roundEl) {
        roundEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}

/**
 * Helper: position matching for draft pool filters (same semantics as
 * draft-preview: supports composite roles like P/INF/OF/LHP/RHP).
 */
function draftPoolMatchesPosition(playerPos, filterPos) {
    if (!playerPos) return false;
    const pos = playerPos.toUpperCase();
    const filter = filterPos.toUpperCase();
    const posParts = pos.split(/[,/]/).map(p => p.trim());

    if (posParts.includes(filter)) return true;

    if (filter === 'P') {
        return posParts.some(p => ['SP', 'RP', 'LHP', 'RHP', 'SHP', 'P', 'MIRP', 'SIRP'].includes(p));
    }
    if (filter === 'LHP') return posParts.some(p => p === 'LHP' || p.includes('LHP'));
    if (filter === 'RHP') return posParts.some(p => ['RHP', 'SHP', 'SIRP', 'MIRP'].includes(p) || p.includes('RHP'));
    if (filter === 'INF') return posParts.some(p => ['1B', '2B', '3B', 'SS', 'IF', 'INF'].includes(p));
    if (filter === 'OF') return posParts.some(p => ['OF', 'LF', 'CF', 'RF'].includes(p));
    if (filter === 'C') return posParts.includes('C');

    return posParts.includes(filter);
}

/**
 * Sort draft pool prospects in-place using the same semantics as
 * draft-preview (rank/name/org/pos/FV/badges/status) but driven by
 * DRAFT_STATE.poolSort.
 */
function sortDraftPoolProspects(prospects, fvYear, isFypdRound) {
    const sort = DRAFT_STATE.poolSort || { field: 'rank', direction: 'asc' };
    const { field } = sort;
    let { direction } = sort;

    // In FYPD rounds, default rank sort should respect FYPD rank first
    if (!direction) direction = field === 'rank' ? 'asc' : 'desc';
    const mult = direction === 'asc' ? 1 : -1;

    prospects.sort((a, b) => {
        let aVal, bVal;

        switch (field) {
            case 'rank': {
                // Prioritize: fypd_rank > rank > large number (unranked last)
                const aRank = isFypdRound ? (a.fypd_rank || a.rank || 99999) : (a.rank || 99999);
                const bRank = isFypdRound ? (b.fypd_rank || b.rank || 99999) : (b.rank || 99999);
                return mult * (aRank - bRank);
            }
            case 'name':
                return mult * (a.name || '').localeCompare(b.name || '');
            case 'org':
                return mult * (a.org || '').localeCompare(b.org || '');
            case 'position':
                return mult * (a.position || '').localeCompare(b.position || '');
            case 'fv':
                aVal = a.fv?.[fvYear] || 0;
                bVal = b.fv?.[fvYear] || 0;
                // Match draft-preview behavior: higher FV first when "ascending"
                return mult * (bVal - aVal);
            case 'badges':
                aVal = a.badges?.length || 0;
                bVal = b.badges?.length || 0;
                // Match draft-preview behavior: more badges first when "ascending"
                return mult * (bVal - aVal);
            case 'status':
                aVal = draftPoolPrimaryStatus(a.status);
                bVal = draftPoolPrimaryStatus(b.status);
                return mult * aVal.localeCompare(bVal);
            default:
                return 0;
        }
    });
}

/**
 * Map a status array to a primary label for sorting priority.
 */
function draftPoolPrimaryStatus(statusArr) {
    if (!statusArr || statusArr.length === 0) return 'Standard';
    if (statusArr.includes('dropped')) return 'Dropped';
    if (statusArr.includes('debuted')) return 'Debuted';
    if (statusArr.includes('fypd')) return 'FYPD';
    if (statusArr.includes('int_signee')) return 'INT';
    return 'Standard';
}

/**
 * Attach click handlers to sortable headers in the live draft pool.
 */
function setupDraftPoolSorting() {
    const headers = document.querySelectorAll('#draftPoolList .prospect-table th.sortable');
    if (!headers.length) return;

    headers.forEach(header => {
        header.onclick = null; // clear any existing inline listeners on re-render
        header.addEventListener('click', () => {
            const field = header.dataset.sort;
            const sort = DRAFT_STATE.poolSort || { field: 'rank', direction: 'asc' };

            if (sort.field === field) {
                sort.direction = sort.direction === 'asc' ? 'desc' : 'asc';
            } else {
                sort.field = field;
                sort.direction = field === 'rank' ? 'asc' : 'desc';
            }

            DRAFT_STATE.poolSort = sort;
            displayDraftPool();
        });
    });
}

/**
 * Update sort icons / visual state on the live draft pool headers.
 */
function updateDraftPoolSortIndicators() {
    const headers = document.querySelectorAll('#draftPoolList .prospect-table th.sortable');
    if (!headers.length) return;

    const sort = DRAFT_STATE.poolSort || { field: 'rank', direction: 'asc' };

    headers.forEach(header => {
        const field = header.dataset.sort;
        const icon = header.querySelector('i');
        if (!icon) return;

        if (field === sort.field) {
            icon.className = sort.direction === 'asc' ? 'fas fa-sort-up' : 'fas fa-sort-down';
            header.classList.add('sorted');
        } else {
            icon.className = 'fas fa-sort';
            header.classList.remove('sorted');
        }
    });
}

/**
 * Scroll behavior for the draft page:
 * 1. Nav bar scrolls normally, then gets pushed off screen by the clock banner.
 * 2. Clock banner becomes fixed at top:0 when scrolled past.
 * 3. Draft pool table headers stick below the clock banner.
 */
function setupClockSticky() {
    if (DRAFT_STATE.clockStickyInitialized) return;
    const banner = document.getElementById('clockBanner');
    if (!banner) return;

    DRAFT_STATE.clockStickyInitialized = true;

    const nav = document.querySelector('.mobile-nav');

    // Capture the banner's original document Y offset
    const initialRect = banner.getBoundingClientRect();
    const initialDocTop = initialRect.top + window.scrollY;

    // Spacer div to prevent layout jump when the banner is taken out of flow
    const placeholder = document.createElement('div');
    placeholder.style.width = '100%';
    placeholder.style.height = `${initialRect.height}px`;
    placeholder.style.display = 'none';
    banner.parentNode.insertBefore(placeholder, banner.nextSibling);

    let isFixed = false;
    let _rafId = null;

    const onScroll = () => {
        if (_rafId) return;
        _rafId = requestAnimationFrame(() => {
            _rafId = null;

            const scrollTop = window.scrollY || window.pageYOffset || 0;
            const navHeight = nav ? nav.offsetHeight : 0;
            const shouldStick = scrollTop + navHeight >= initialDocTop;

            placeholder.style.height = `${banner.offsetHeight}px`;

            if (shouldStick && !isFixed) {
                const rect = banner.getBoundingClientRect();
                placeholder.style.display = 'block';
                banner.style.position = 'fixed';
                banner.style.top = '5px';
                if (window.innerWidth <= 767) {
                    banner.style.left = '0';
                    banner.style.width = '100%';
                } else {
                    banner.style.left = `${rect.left + window.scrollX}px`;
                    banner.style.width = `${rect.width}px`;
                }
                banner.style.zIndex = '190';
                isFixed = true;
                if (nav) nav.classList.add('nav-hidden');
            } else if (!shouldStick && isFixed) {
                banner.style.position = '';
                banner.style.top = '';
                banner.style.left = '';
                banner.style.width = '';
                banner.style.zIndex = '';
                placeholder.style.display = 'none';
                isFixed = false;
                if (nav) nav.classList.remove('nav-hidden');
            }
        });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    onScroll();
}

/**
 * Load prospect_tags.json into DRAFT_STATE.tagsByUpid for enriched FV /
 * badge / status info in the draft pool. Safe no-op if the file is missing.
 */
async function loadProspectTagsForDraft() {
    try {
        const response = await fetch('data/prospect_tags.json');
        if (!response.ok) {
            console.warn('No prospect_tags.json available for draft pool');
            return;
        }
        const data = await response.json();
        const players = data.players || (Array.isArray(data) ? data : []);

        DRAFT_STATE.tagsByUpid = {};
        players.forEach(p => {
            if (p.upid) {
                DRAFT_STATE.tagsByUpid[String(p.upid)] = p;
            }
        });
        DRAFT_STATE.prospectTagsLoaded = true;
        console.log(`✅ Draft pool: loaded ${players.length} prospect tags`);
    } catch (e) {
        console.warn('Could not load prospect_tags.json for draft pool:', e);
    }
}

/**
 * Load player_log.json and compute the set of prospects dropped during PAD
 * (same heuristic as draft-preview). Used to tag prospects with 'dropped'
 * status in the live draft pool.
 */
async function loadDroppedProspectsForDraft() {
    try {
        const response = await fetch('data/player_log.json');
        if (!response.ok) {
            console.log('No player_log.json available for draft pool');
            return;
        }
        const log = await response.json();
        const currentYear = new Date().getFullYear();
        const dropped = new Set();

        log.forEach(entry => {
            const entryDate = entry.date || entry.timestamp || '';
            const ts = entryDate ? new Date(entryDate) : null;
            if (!ts || !entry.upid) return;

            const entryYear = ts.getFullYear();
            const entryMonth = ts.getMonth() + 1; // 1-12
            const isPADPeriod = entryYear === currentYear && entryMonth === 2; // February

            const eventStr = (entry.event || '').toLowerCase();
            const typeStr = (entry.type || '').toLowerCase();
            const updateStr = (entry.update_type || '').toLowerCase();

            const isDropped = eventStr.includes('drop') ||
                              typeStr.includes('drop') ||
                              updateStr.includes('drop') ||
                              (((entry.contract_type === '' || entry.contract_type == null)
                                 && entry.player_type === 'Farm'));

            if (isPADPeriod && isDropped) {
                dropped.add(String(entry.upid));
            }
        });

        DRAFT_STATE.droppedUpids = dropped;
        console.log(`✅ Draft pool: loaded ${dropped.size} dropped prospects from player_log.json`);
    } catch (e) {
        console.log('No player_log.json available for draft pool (draft page)');
    }
}

/**
 * Build the base eligible keeper pool from combined_players.json (source of truth).
 * Stats are merged from keeper_pool_2026.json by UPID when available.
 * Returns all unowned MLB players sorted by rank.
 */
async function buildDraftPoolKeepers() {
    const draft = DRAFT_STATE.draftData;
    if (!FBPHub?.data?.players) return [];

    // Load stats lookup from keeper_pool_2026.json (cached)
    if (!DRAFT_STATE._keeperStatsMap) {
        DRAFT_STATE._keeperStatsMap = {};
        try {
            const response = await fetch('data/keeper_pool_2026.json');
            if (response.ok) {
                const pool = await response.json();
                pool.forEach(p => {
                    if (p.upid && p.stats_2025) {
                        DRAFT_STATE._keeperStatsMap[String(p.upid)] = p.stats_2025;
                    }
                });
            }
        } catch (e) {
            console.warn('Could not load keeper_pool_2026.json for stats:', e);
        }
    }

    const draftedNames = new Set(
        Array.isArray(draft?.picks)
            ? draft.picks.map(p => (p.player_name || '').toLowerCase()).filter(Boolean)
            : []
    );

    const keepers = [];

    FBPHub.data.players.forEach(player => {
        // Keeper pool = MLB player_type only
        if (player.player_type !== 'MLB') return;

        // Skip OWNED players
        const hasManager = (player.manager || '').trim();
        const hasFbpTeam = (player.FBP_Team || '').trim();
        const hasContract = (player.contract_type || '').trim();
        const emptyValues = ['None', '(empty)', 'none', ''];
        if ((hasManager && !emptyValues.includes(hasManager)) || (hasFbpTeam && !emptyValues.includes(hasFbpTeam)) || hasContract) return;

        // Skip already drafted
        if (draftedNames.has((player.name || '').toLowerCase())) return;

        const upid = String(player.upid || '');
        keepers.push({
            ...player,
            stats_2025: DRAFT_STATE._keeperStatsMap[upid] || null
        });
    });

    // Sort by rank (lower is better), then alphabetically
    keepers.sort((a, b) => {
        const aRank = typeof a.rank === 'number' ? a.rank : Infinity;
        const bRank = typeof b.rank === 'number' ? b.rank : Infinity;
        if (aRank !== bRank) return aRank - bRank;
        return (a.name || '').localeCompare(b.name || '');
    });

    return keepers;
}

/**
 * Build the base eligible prospect pool from FBPHub.data.players, applying
 * only hard eligibility rules (Farm, unowned, no contract, undrafted).
 *
 * All constitution-level rules are enforced here. View-specific filters
 * (status/position/badges/search) are layered on top in displayDraftPool().
 */
function buildDraftPoolProspects() {
    const draft = DRAFT_STATE.draftData;
    if (!FBPHub?.data?.players) return [];

    const draftedNames = new Set(
        Array.isArray(draft?.picks)
            ? draft.picks.map(p => (p.player_name || '').toLowerCase()).filter(Boolean)
            : []
    );

    const prospects = [];
    const processedUpids = new Set();

    FBPHub.data.players.forEach(player => {
        if (player.player_type !== 'Farm') return;

        // Skip OWNED prospects (has a manager or FBP_Team)
        const hasManager = player.manager && player.manager !== 'None' && (player.manager || '').trim();
        const hasFbpTeam = player.FBP_Team && player.FBP_Team !== 'None' && (player.FBP_Team || '').trim();
        if (hasManager || hasFbpTeam) return;

        // Extra safety: skip anyone with an active prospect contract. In
        // theory these should only exist on owned players, but this guard
        // keeps eligibility aligned with the bot's rules.
        const hasContract = (player.contract_type || '').trim();
        if (hasContract) return;

        // Skip already drafted in this draft
        if (draftedNames.has((player.name || '').toLowerCase())) return;

        const upid = String(player.upid || '');
        if (!upid || processedUpids.has(upid)) return;
        processedUpids.add(upid);

        const tagData = DRAFT_STATE.tagsByUpid?.[upid] || {};
        const badges = tagData.badges || [];

        // Use status array from prospect_tags.json (primary source of truth)
        let statusArr = tagData.status || [];
        
        // Fallback: compute status if not in prospect_tags
        if (!statusArr.length) {
            if (player.fypd === true) statusArr.push('fypd');
            if (player.debuted === true) statusArr.push('debuted');
            if (badges.some(b => (b.type || '').includes('INT'))) statusArr.push('int_signee');
            if (DRAFT_STATE.droppedUpids && DRAFT_STATE.droppedUpids.has(upid)) statusArr.push('dropped');
            if (!statusArr.length) statusArr.push('standard');
        }

        prospects.push({
            upid: player.upid,
            name: player.name,
            org: player.team || tagData.org || '-',
            position: player.position || tagData.position || '-',
            fv: tagData.fv || {},
            badges: badges,
            badgeCount: badges.length,
            status: statusArr,
            rank: tagData.rank || player.rank,
            fypd_rank: player.fypd_rank,
            age: tagData.age || player.age,
            fypd: player.fypd,
            // For slide-in panel + ownership context
            team: player.team,
            player_type: player.player_type,
            manager: player.manager,
            contract_type: player.contract_type,
            years_simple: player.years_simple,
            level: player.level || player.mlb_level
        });
    });

    return prospects;
}

/**
 * Render status badges based on the merged status array for a prospect.
 */
function renderDraftPoolStatusBadges(statusArr) {
    if (!statusArr || statusArr.length === 0) {
        return '<span class="status-badge status-standard">STND</span>';
    }
    const badgeMap = {
        'fypd': { cls: 'status-fypd', label: 'FYPD' },
        'int_signee': { cls: 'status-int', label: 'INT' },
        'debuted': { cls: 'status-debuted', label: 'DEBU' },
        'dropped': { cls: 'status-dropped', label: 'DROP' },
        'standard': { cls: 'status-standard', label: 'STND' }
    };
    return statusArr.map(s => {
        const b = badgeMap[s] || { cls: 'status-standard', label: 'STND' };
        return `<span class="status-badge ${b.cls}">${b.label}</span>`;
    }).join('');
}

/**
 * Draft pool paging. Every matching row is rendered, so search, sorting and
 * the heat map (which grades each stat against the whole list) keep working;
 * rows past the current page are hidden until "Show more" is pressed.
 */
const DRAFT_POOL_PAGE = 100;
let draftPoolShown = DRAFT_POOL_PAGE;
let draftPoolSignature = '';

function draftPoolPageLimit(signature) {
    // A new search, filter, sort or mode starts again from the first page;
    // a live-draft refresh of the same list keeps what is already open.
    if (signature !== draftPoolSignature) {
        draftPoolSignature = signature;
        draftPoolShown = DRAFT_POOL_PAGE;
    }
    return draftPoolShown;
}

function draftPoolPagerHTML(total) {
    const shown = Math.min(draftPoolShown, total);
    if (total <= shown) return '';
    const next = Math.min(DRAFT_POOL_PAGE, total - shown);
    return `
        <div class="pool-pager" data-total="${total}">
            <span class="pool-pager-count">Showing ${shown} of ${total}</span>
            <button type="button" class="pool-pager-btn" data-pool-more>Show ${next} more</button>
        </div>
    `;
}

function showMoreDraftPool(poolList) {
    const hiddenRows = Array.from(poolList.querySelectorAll('tbody > tr[hidden]'));
    hiddenRows.slice(0, DRAFT_POOL_PAGE).forEach(row => row.removeAttribute('hidden'));
    draftPoolShown += DRAFT_POOL_PAGE;
    const pager = poolList.querySelector('.pool-pager');
    if (!pager) return;
    const total = Number(pager.dataset.total) || 0;
    const html = draftPoolPagerHTML(total);
    if (html) pager.outerHTML = html; else pager.remove();
}

document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pool-more]');
    if (!btn) return;
    const poolList = btn.closest('#draftPoolList');
    if (poolList) showMoreDraftPool(poolList);
});


/**
 * Display draft pool (live view) with enriched filters + FYPD-only rounds
 * 1–2. This keeps the underlying eligibility identical to the previous
 * implementation while upgrading the UX.
 */
async function displayDraftPool() {
    const draft = DRAFT_STATE.draftData;
    const poolList = document.getElementById('draftPoolList');
    const countEl = document.getElementById('draftPoolCount');

    if (!poolList || !countEl) return;

    if (!FBPHub?.data?.players) return;

    const searchTerm = (document.getElementById('draftPoolSearch')?.value || '').toLowerCase();
    
    // Keeper mode: simpler filters (position, team, search)
    if (DRAFT_STATE.mode === 'keeper') {
        const posFilter = document.getElementById('poolPositionFilter')?.value || 'any';
        const teamFilter = document.getElementById('poolTeamFilter')?.value || 'any';
        
        let available = await buildDraftPoolKeepers();
        
        // Position filter
        if (posFilter !== 'any') {
            available = available.filter(p => {
                const playerPos = (p.position || '').toUpperCase();
                const filter = posFilter.toUpperCase();
                
                // Direct match
                if (playerPos === filter) return true;
                
                // Multi-position players
                const positions = playerPos.split(/[,\/]/).map(pos => pos.trim());
                if (positions.includes(filter)) return true;
                
                // Position group matches
                if (filter === 'OF' && positions.some(pos => ['LF', 'CF', 'RF', 'OF'].includes(pos))) return true;
                if (filter === 'UTIL' && positions.some(pos => !['SP', 'RP', 'P'].includes(pos))) return true;
                if (filter === 'P' && positions.some(pos => ['SP', 'RP', 'P', 'LHP', 'RHP'].includes(pos))) return true;
                
                return false;
            });
        }
        
        // Team filter
        if (teamFilter !== 'any') {
            available = available.filter(p => (p.team || '').toUpperCase() === teamFilter.toUpperCase());
        }
        
        // Search
        if (searchTerm) {
            available = available.filter(p =>
                (p.name || '').toLowerCase().includes(searchTerm) ||
                (p.team || '').toLowerCase().includes(searchTerm) ||
                (p.position || '').toLowerCase().includes(searchTerm)
            );
        }
        
        // Apply sorting if set
        if (DRAFT_STATE.keeperPoolSort) {
            sortKeeperPool(available);
        }
        
        countEl.textContent = `${available.length} players`;

        if (!available.length) {
            poolList.innerHTML = '<div class="empty-state">No eligible players match your filters</div>';
            return;
        }

        const keeperSort = DRAFT_STATE.keeperPoolSort;
        const pageLimit = draftPoolPageLimit(['keeper', searchTerm, posFilter, teamFilter, keeperSort?.field, keeperSort?.direction].join('|'));

        // Helper to get stat value or '-'
        const getStat = (player, statKey) => {
            const stats = player.stats_2025;
            if (!stats || stats[statKey] == null) return '-';
            return stats[statKey];
        };

        // Detect pitcher by position
        const isPitcher = (player) => {
            const pos = (player.position || '').toUpperCase();
            const tokens = pos.split(/[,\/]/).map(p => p.trim()).filter(Boolean);
            if (!tokens.length) return false;
            const pitcherTokens = ['SP', 'RP', 'P', 'LHP', 'RHP', 'SHP', 'MIRP', 'SIRP'];
            return tokens.every(t => pitcherTokens.includes(t));
        };

        // Per-player stat helper: only show stats for the player's type
        const getHitStat = (player, key) => isPitcher(player) ? '-' : getStat(player, key);
        const getPitchStat = (player, key) => isPitcher(player) ? getStat(player, key) : '-';
        
        // Render keeper table with grouped HITTING / PITCHING headers
        const tableHTML = `
            <div class="draft-pool-table-wrapper">
                <table class="prospect-table draft-pool-table keeper-stats-table">
                    <thead>
                        <tr class="stat-group-row">
                            <th class="sticky-col-rk" colspan="1"></th>
                            <th class="sticky-col-name" colspan="1"></th>
                            <th colspan="3"></th>
                            <th colspan="11" class="stat-group-header stat-group-hitting">HITTING</th>
                            <th colspan="11" class="stat-group-header stat-group-pitching">PITCHING</th>
                        </tr>
                        <tr>
                            <th class="sortable sticky-col-rk" data-sort="rank">RK <i class="fas fa-sort"></i></th>
                            <th class="sortable sticky-col-name" data-sort="name">PLAYER <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="team">TEAM <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="position">POS <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="age">AGE <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="H/AB">H/AB <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="R">R <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="H">H <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="HR">HR <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="RBI">RBI <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="SB">SB <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="BB">BB <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="K">K <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="TB">TB <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="AVG">AVG <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="OPS">OPS <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="APP">APP <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="IP">IP <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="ER">ER <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="HR_P">HR <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="K_P">K <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="TB_P">TB <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="ERA">ERA <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="K/9">K/9 <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="H/9">H/9 <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="BB/9">BB/9 <i class="fas fa-sort"></i></th>
                            <th class="sortable" data-sort="QS">QS <i class="fas fa-sort"></i></th>
                        </tr>
                    </thead>
                    <tbody>
                        ${available.map((p, idx) => {
                            const profileLink = (typeof createPlayerLink === 'function') ? createPlayerLink(p) : '#';
                            
                            return `
                                <tr class="prospect-row"${idx >= pageLimit ? ' hidden' : ''}
                                    data-player-id="${p.upid || ''}"
                                    data-player-name="${(p.name || '').replace(/"/g, '&quot;')}">
                                    <td class="prospect-rank sticky-col-rk">${typeof p.rank === 'number' ? p.rank : '-'}</td>
                                    <td class="prospect-name sticky-col-name">
                                        <a href="${profileLink}" class="prospect-name-link${(p.name || '').length > 17 ? ' long-name-shrink' : ''}">${p.name || 'Unknown'}</a>
                                    </td>
                                    <td class="prospect-org">${p.team || '-'}</td>
                                    <td class="prospect-pos">${p.position || '-'}</td>
                                    <td class="prospect-age">${p.age || '—'}</td>
                                    <td>${getHitStat(p, 'H/AB')}</td>
                                    <td>${getHitStat(p, 'R')}</td>
                                    <td>${getHitStat(p, 'H')}</td>
                                    <td>${getHitStat(p, 'HR')}</td>
                                    <td>${getHitStat(p, 'RBI')}</td>
                                    <td>${getHitStat(p, 'SB')}</td>
                                    <td>${getHitStat(p, 'BB')}</td>
                                    <td>${getHitStat(p, 'K')}</td>
                                    <td>${getHitStat(p, 'TB')}</td>
                                    <td>${getHitStat(p, 'AVG')}</td>
                                    <td>${getHitStat(p, 'OPS')}</td>
                                    <td>${getPitchStat(p, 'APP')}</td>
                                    <td>${getPitchStat(p, 'IP')}</td>
                                    <td>${getPitchStat(p, 'ER')}</td>
                                    <td>${getPitchStat(p, 'HR_P')}</td>
                                    <td>${getPitchStat(p, 'K_P')}</td>
                                    <td>${getPitchStat(p, 'TB_P')}</td>
                                    <td>${getPitchStat(p, 'ERA')}</td>
                                    <td>${getPitchStat(p, 'K/9')}</td>
                                    <td>${getPitchStat(p, 'H/9')}</td>
                                    <td>${getPitchStat(p, 'BB/9')}</td>
                                    <td>${getPitchStat(p, 'QS')}</td>
                                </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            </div>
            ${draftPoolPagerHTML(available.length)}
        `;

        poolList.innerHTML = tableHTML;
        
        // Wire up sortable headers
        setupKeeperPoolSorting();
        return;
    }
    
    // Prospect mode filters
    const fvYear = document.getElementById('poolFvYear')?.value || '2025';
    const statusFilter = document.getElementById('poolStatusFilter')?.value || 'any';
    const posFilter = document.getElementById('poolPositionFilter')?.value || 'any';
    const badgeFilter = document.getElementById('poolBadgeFilter')?.value || 'any';

    const currentRound = draft?.current_round || 1;
    const isFypdRound = isActiveDraftPayload(draft) && currentRound <= 2;

    let available = buildDraftPoolProspects();

    // Enforce FYPD-only in Rounds 1–2 (constitution rule).
    if (isFypdRound) {
        available = available.filter(p => !!p.fypd);
    }

    // Status filter
    if (statusFilter !== 'any') {
        available = available.filter(p => {
            const arr = p.status || [];
            if (statusFilter === 'standard') return !arr.includes('dropped');
            return arr.includes(statusFilter);
        });
    }

    // Position filter
    if (posFilter !== 'any') {
        available = available.filter(p => draftPoolMatchesPosition(p.position, posFilter));
    }

    // Badge filter (matches exact badge type from prospect_tags.json)
    if (badgeFilter !== 'any') {
        available = available.filter(p =>
            p.badges?.some(b => b.type === badgeFilter)
        );
    }

    // Text search
    if (searchTerm) {
        available = available.filter(p =>
            (p.name || '').toLowerCase().includes(searchTerm) ||
            (p.org || '').toLowerCase().includes(searchTerm) ||
            (p.position || '').toLowerCase().includes(searchTerm)
        );
    }

    // Sorting: delegate to shared sorter so behavior matches draft-preview.
    sortDraftPoolProspects(available, fvYear, isFypdRound);

    countEl.textContent = `${available.length} players`;

    if (!available.length) {
        poolList.innerHTML = '<div class="empty-state">No eligible players match your filters</div>';
        return;
    }

    const prospectSort = DRAFT_STATE.draftPoolSort || DRAFT_STATE.poolSort;
    const prospectLimit = draftPoolPageLimit(['prospect', searchTerm, fvYear, statusFilter, posFilter, badgeFilter, isFypdRound, prospectSort?.field, prospectSort?.direction].join('|'));

    // Render as table; rows keep the preview-player-row structure so
    // draft-enhancements.js can keep wiring click handlers.
    const tableHTML = `
        <table class="prospect-table draft-pool-table">
            <thead>
                <tr>
                    <th class="sortable" data-sort="name">PROSPECT <i class="fas fa-sort"></i></th>
                    <th class="sortable" data-sort="org">ORG <i class="fas fa-sort"></i></th>
                    <th class="sortable" data-sort="position">POS <i class="fas fa-sort"></i></th>
                    <th class="sortable" data-sort="fv">FV <i class="fas fa-sort"></i></th>
                    <th class="sortable" data-sort="badges">BADGES <i class="fas fa-sort"></i></th>
                    <th class="sortable" data-sort="status">STATUS <i class="fas fa-sort"></i></th>
                </tr>
            </thead>
            <tbody>
                ${available.map((p, idx) => {
                    const rank = (isFypdRound ? (p.fypd_rank || p.rank) : p.rank) || idx + 1;
                    const fv = p.fv?.[fvYear] || '-';
                    const profileLink = (typeof createPlayerLink === 'function') ? createPlayerLink(p) : '#';
                    const isFypd = !!p.fypd;

                    return `
                        <tr class="prospect-row${isFypd ? ' prospect-row-fypd' : ''}"${idx >= prospectLimit ? ' hidden' : ''}
                            data-player-id="${p.upid || ''}" data-player-name="${(p.name || '').replace(/"/g, '&quot;')}">
                            <td class="prospect-name">
                                <a href="${profileLink}" class="prospect-name-link${(p.name || '').length > 16 ? ' long-name' : ''}">${p.name || 'Unknown'}</a>
                            </td>
                            <td class="prospect-org">${p.org || '-'}</td>
                            <td class="prospect-pos">${p.position || '-'}</td>
                            <td class="prospect-fv">${fv}</td>
                            <td class="prospect-badges">${p.badgeCount || 0}</td>
                            <td class="prospect-status">
                                <div class="status-wrapper">${renderDraftPoolStatusBadges(p.status)}</div>
                            </td>
                        </tr>
                    `;
                }).join('')}
            </tbody>
        </table>
        ${draftPoolPagerHTML(available.length)}
    `;

    poolList.innerHTML = tableHTML;

    // Wire sorting and update sort indicators on each render
    setupDraftPoolSorting();
    updateDraftPoolSortIndicators();
}

/**
 * Setup sortable headers for keeper pool table
 */
function setupKeeperPoolSorting() {
    const headers = document.querySelectorAll('.keeper-stats-table th.sortable');
    if (!headers.length) return;
    
    headers.forEach(header => {
        header.style.cursor = 'pointer';
        header.addEventListener('click', () => {
            const field = header.dataset.sort;
            if (!field) return;
            
            // Toggle sort direction
            const currentDir = DRAFT_STATE.keeperPoolSort?.field === field 
                ? DRAFT_STATE.keeperPoolSort.direction 
                : 'asc';
            const newDir = currentDir === 'asc' ? 'desc' : 'asc';
            
            DRAFT_STATE.keeperPoolSort = { field, direction: newDir };
            
            // Re-render with new sort
            displayDraftPool();
        });
    });
}

/**
 * Sort keeper pool players by the current sort field/direction
 */
function sortKeeperPool(players) {
    if (!DRAFT_STATE.keeperPoolSort) return;
    
    const { field, direction } = DRAFT_STATE.keeperPoolSort;
    const multiplier = direction === 'asc' ? 1 : -1;
    
    players.sort((a, b) => {
        let aVal, bVal;
        
        // Handle stats that are nested in stats_2025
        const statFields = ['H/AB', 'R', 'H', 'HR', 'RBI', 'SB', 'BB', 'K', 'TB', 'AVG', 'OPS',
                           'APP', 'IP', 'ER', 'HR_P', 'K_P', 'TB_P', 'ERA', 'K/9', 'H/9', 'BB/9', 'QS'];
        
        if (statFields.includes(field)) {
            aVal = a.stats_2025?.[field];
            bVal = b.stats_2025?.[field];
            
            // Convert to numbers for numeric stats
            if (typeof aVal === 'string' && !field.includes('/')) {
                aVal = parseFloat(aVal);
            }
            if (typeof bVal === 'string' && !field.includes('/')) {
                bVal = parseFloat(bVal);
            }
        } else {
            aVal = a[field];
            bVal = b[field];
        }
        
        // Handle nulls/undefined (push to end)
        if (aVal == null && bVal == null) return 0;
        if (aVal == null) return 1;
        if (bVal == null) return -1;
        
        // Numeric comparison
        if (typeof aVal === 'number' && typeof bVal === 'number') {
            return (aVal - bVal) * multiplier;
        }
        
        // String comparison
        const aStr = String(aVal).toLowerCase();
        const bStr = String(bVal).toLowerCase();
        return aStr.localeCompare(bStr) * multiplier;
    });
}

/**
 * Update filter visibility based on current draft mode.
 * Keeper mode: show only Position and Team filters
 * Prospect mode: show all filters
 */
function updateFilterVisibility() {
    const isKeeper = DRAFT_STATE.mode === 'keeper';
    
    // Get filter groups by their parent elements
    const fvYearGroup = document.getElementById('poolFvYear')?.closest('.filter-group');
    const statusGroup = document.getElementById('poolStatusFilter')?.closest('.filter-group');
    const badgeGroup = document.getElementById('poolBadgeFilter')?.closest('.filter-group');
    
    // Hide prospect-specific filters in keeper mode
    if (fvYearGroup) fvYearGroup.style.display = isKeeper ? 'none' : 'flex';
    if (statusGroup) statusGroup.style.display = isKeeper ? 'none' : 'flex';
    if (badgeGroup) badgeGroup.style.display = isKeeper ? 'none' : 'flex';
}

/**
 * Wire up the dropdown filters so any change re-renders the pool.
 */
function setupDraftPoolFilters() {
    ['poolFvYear', 'poolStatusFilter', 'poolPositionFilter', 'poolBadgeFilter'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('change', () => displayDraftPool());
    });

    const searchInput = document.getElementById('draftPoolSearch');
    if (searchInput) {
        searchInput.addEventListener('input', () => displayDraftPool());
    }
    
    // Set initial filter visibility
    updateFilterVisibility();
}

/**
 * Display upcoming picks (sidebar card)
 */
function displayUpcomingPicks() {
    const draft = DRAFT_STATE.draftData;
    const listEl = document.getElementById('upcomingList');
    if (!draft || !listEl) return;

    const order = Array.isArray(draft.draft_order) ? draft.draft_order : [];
    const currentIndex = getCurrentPickIndex(draft);

    if (!order.length || currentIndex == null || currentIndex >= order.length) {
        listEl.innerHTML = '<div class="upcoming-pick">No upcoming picks.</div>';
        return;
    }

    const maxUpcoming = 6;
    const items = [];
    for (let idx = currentIndex + 1; idx <= Math.min(currentIndex + maxUpcoming, order.length - 1); idx++) {
        const team = order[idx];
        items.push({ pick: idx + 1, team });
    }

    listEl.innerHTML = items.map(item => {
        const teamName = TEAM_NAMES[item.team] || item.team;
        return `
            <div class="upcoming-pick">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <div>
                        <div style="font-family: var(--font-title); font-weight:700;">${teamName}</div>
                        <div class="upcoming-team">${item.team}</div>
                    </div>
                    <div style="text-align:right; font-family: var(--font-mono); font-size: var(--text-sm);">
                        PK ${item.pick}
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

/**
 * Show pick notification
 */
function showPickNotification() {
    const lastPick = DRAFT_STATE.draftData.picks[DRAFT_STATE.draftData.picks.length - 1];
    
    if (!lastPick) return;
    
    const notification = document.createElement('div');
    notification.className = 'draft-notification';
    notification.innerHTML = `
        <div class="draft-notification-team">${lastPick.team} selects</div>
        <div class="draft-notification-player">${lastPick.player_name} (${lastPick.position})</div>
    `;
    
    document.body.appendChild(notification);
    setTimeout(() => {
        notification.classList.add('is-leaving');
        setTimeout(() => notification.remove(), 300);
    }, 5000);
}

/**
 * Submit quick pick - delegates to requestWebPick if available
 */
function submitQuickPick() {
    const playerName = document.getElementById('quickPickSearch').value.trim();
    
    if (!playerName) {
        alert('Enter player name');
        return;
    }
    
    // Use the web pick request flow from draft-enhancements.js
    if (typeof requestWebPick === 'function') {
        requestWebPick(playerName);
    } else {
        alert('Draft pick submission not available. Please use Discord.');
    }
}

/**
 * Helper functions
 */
const ET_TZ = 'America/New_York';

function formatTime(isoString) {
    const date = new Date(isoString);
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: ET_TZ });
}

function formatTimeAgo(isoString) {
    const date = new Date(isoString);
    const seconds = Math.floor((new Date() - date) / 1000);
    
    if (seconds < 60) return `${seconds}s ago`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
}

function setDraftMode(mode) {
    if (mode !== 'keeper' && mode !== 'prospect') return;
    DRAFT_STATE.mode = mode;

    // Update button UI + sliding thumb
    updateDraftModeUI();

    // Reset timers and reload state
    if (DRAFT_STATE.updateInterval) clearInterval(DRAFT_STATE.updateInterval);
    if (DRAFT_STATE.timerInterval) clearInterval(DRAFT_STATE.timerInterval);

    initDraft();
}

function updateDraftModeUI() {
    const toggle = document.querySelector('.draft-mode-toggle');
    if (toggle) {
        toggle.dataset.mode = DRAFT_STATE.mode;
    }
    const buttons = document.querySelectorAll('.mode-btn');
    buttons.forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === DRAFT_STATE.mode);
    });
}

// Expose functions
window.initDraft = initDraft;
window.scrollToRound = scrollToRound;
window.submitQuickPick = submitQuickPick;
window.setDraftMode = setDraftMode;

// Cleanup on page unload
window.addEventListener('beforeunload', () => {
    if (DRAFT_STATE.updateInterval) clearInterval(DRAFT_STATE.updateInterval);
    if (DRAFT_STATE.timerInterval) clearInterval(DRAFT_STATE.timerInterval);
});
