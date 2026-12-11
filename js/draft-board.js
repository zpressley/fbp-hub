/**
 * FBP Hub - Draft Board
 * Personal player rankings and draft planning
 */

let BOARD_STATE = {
    userTeam: null,
    targets: [],
    watchList: [],
    availablePlayers: [],
    selectedPlayer: null,
    draggedElement: null,
    draftType: 'keeper',
    draftStatus: 'pre',
    cipherK: 0  // Caesar shift value from API
};

// ---- Cipher helpers ----
function decodeUpid(encoded, k) {
    return String(encoded).split('').map(ch => {
        const d = parseInt(ch);
        return isNaN(d) ? ch : String((d - k + 10) % 10);
    }).join('');
}

function encodeUpid(upid, k) {
    return String(upid).split('').map(ch => {
        const d = parseInt(ch);
        return isNaN(d) ? ch : String((d + k) % 10);
    }).join('');
}


/**
 * Initialize draft board
 */
async function initDraftBoard() {
    console.log('📋 Initializing draft board...');
    
    // Check authentication
    if (typeof authManager === 'undefined' || !authManager.isAuthenticated()) {
        document.getElementById('authRequired').style.display = 'flex';
        return;
    }
    
    BOARD_STATE.userTeam = authManager.getTeam();

    // Determine initial draft type from URL (keeper default)
    const params = new URLSearchParams(window.location.search);
    BOARD_STATE.draftType = params.get('type') === 'prospect' ? 'prospect' : 'keeper';

    document.getElementById('boardContent').style.display = 'block';

    // Load board data
    await loadBoardData();

    // Load available players
    await loadAvailablePlayers();

    // Display board
    displayTargets();
    displayAvailablePlayers();
    displayWatchList();

    // Setup filters & draft-type toggle
    setupFilters();
    setupDraftTypeToggle();
    updateDraftPhaseStatus();
}

/**
 * Load board data
 */
async function loadBoardData() {
    const teamAbbr = BOARD_STATE.userTeam?.abbreviation;
    const apiBase = (typeof FBPHub !== 'undefined' && FBPHub.config?.apiBase)
        ? FBPHub.config.apiBase
        : null;

    // Prefer live board from bot API so Discord /board and web stay in sync.
    if (apiBase && teamAbbr) {
        try {
            const url = new URL(`/api/draft/boards/${teamAbbr}`, apiBase);
            const response = await fetch(url.toString(), {
                headers: { 'Content-Type': 'application/json' },
                cache: 'no-store',
            });
            if (response.ok) {
                const data = await response.json();
                const encodedIds = data.board || [];
                const k = data.k || 0;
                BOARD_STATE.cipherK = k;

                // Decode shifted UPIDs and resolve to player objects
                const players = (FBPHub.data && FBPHub.data.players) || [];
                BOARD_STATE.targets = encodedIds.map((encoded, idx) => {
                    const realUpid = decodeUpid(encoded, k);
                    const player = players.find(p => String(p.upid) === realUpid) || {};
                    return {
                        rank: idx + 1,
                        player_name: player.name || `Unknown (${realUpid})`,
                        upid: realUpid,
                        encoded: encoded,
                        position: player.position,
                        mlb_team: player.team,
                        target_round: null,
                        notes: '',
                        taken: false,
                    };
                });

                // Watch list remains client-only for now; load from localStorage if present.
                const saved = localStorage.getItem(`draft_board_${teamAbbr}`);
                if (saved) {
                    const parsed = JSON.parse(saved);
                    BOARD_STATE.watchList = parsed.watch_list || [];
                }
                return;
            }
        } catch (e) {
            console.warn('Failed to load board from API, falling back to local data', e);
        }
    }

    // Fallback: the copy saved on this device. (There is no static
    // data/draft_boards/<team>.json in this repo, so asking for one only
    // produced a 404 on every visit.)
    try {
        const saved = localStorage.getItem(`draft_board_${teamAbbr}`);
        if (saved) {
            const data = JSON.parse(saved);
            BOARD_STATE.targets = data.targets || [];
            BOARD_STATE.watchList = data.watch_list || [];
        }
    } catch (e) {
        // Unreadable saved copy: start with an empty board.
    }
}

/**
 * Load available players from combined_players based on draft context
 */
async function loadAvailablePlayers() {
    if (!FBPHub.data?.players) {
        console.warn('No player data loaded for draft board');
        BOARD_STATE.availablePlayers = [];
        return;
    }

    const players = FBPHub.data.players;
    let pool = [];

    if (BOARD_STATE.draftType === 'prospect') {
        // Prospect draft: mirror live draft pool eligibility as closely as
        // possible using combined_players data:
        //   - Farm prospects only
        //   - Unowned (no manager / FBP_Team)
        //   - No active prospect contract (BC/DC/PC)
        pool = players.filter(p => p.player_type === 'Farm');
        pool = pool.filter(p => {
            const manager = (p.manager || '').trim();
            const fbpTeam = (p.FBP_Team || '').trim();
            const hasManager = manager && manager.toLowerCase() !== 'none';
            const hasFbpTeam = fbpTeam && fbpTeam.toLowerCase() !== 'none';
            if (hasManager || hasFbpTeam) return false;

            const hasContract = (p.contract_type || '').trim();
            return !hasContract;
        });
    } else {
        // Keeper draft: MLB players not currently on an FBP roster
        pool = players.filter(p => p.player_type === 'MLB' && (!p.FBP_Team || p.FBP_Team === ''));
    }

    BOARD_STATE.availablePlayers = pool.map(p => ({
        upid: p.upid,
        name: p.name,
        position: p.position,
        mlb_team: p.team,
        age: p.age,
        available: true
    }));
}

/**
 * Display targets list
 */
function displayTargets() {
    const container = document.getElementById('targetsList');
    
    if (BOARD_STATE.targets.length === 0) {
        container.innerHTML = `
            <div class="empty-board">
                <p>Your board is empty. Add players from the list of available players, or with Add Player.</p>
            </div>
        `;
        const emptyCount = document.getElementById('targetCount');
        if (emptyCount) emptyCount.textContent = '0 players';
        return;
    }
    
    document.getElementById('targetCount').textContent = `${BOARD_STATE.targets.length} players`;
    
    container.innerHTML = BOARD_STATE.targets.map((target, idx) => {
        const pickedClass = target.taken ? 'picked' : '';
        const pickedBadge = target.taken 
            ? `<span class="picked-badge">Picked by ${target.taken_by} (#${target.taken_at_pick})</span>`
            : '';
        
        return `
            <div class="board-player-card ${pickedClass}" draggable="true" data-index="${idx}">
                <div class="board-player-header">
                    <div class="board-player-rank">${idx + 1}</div>
                    <div class="board-player-name">${target.player_name}</div>
                    <div class="board-player-actions">
                        ${!target.taken ? `<button class="btn-icon" type="button" onclick="removeTarget(${idx})">Remove</button>` : ''}
                    </div>
                </div>
                <div class="board-player-meta">
                    <span>${target.position}</span>
                    <span>${target.mlb_team}</span>
                    ${target.target_round ? `<span>Target: RD ${target.target_round}</span>` : ''}
                    ${pickedBadge}
                </div>
                ${target.notes ? `<div class="board-player-notes">${target.notes}</div>` : ''}
            </div>
        `;
    }).join('');
    
    // Setup drag and drop
    setupDragAndDrop();
}

/**
 * Setup drag and drop
 */
function setupDragAndDrop() {
    const cards = document.querySelectorAll('.board-player-card:not(.picked)');
    
    cards.forEach(card => {
        card.addEventListener('dragstart', handleDragStart);
        card.addEventListener('dragover', handleDragOver);
        card.addEventListener('drop', handleDrop);
        card.addEventListener('dragend', handleDragEnd);
    });
}

function handleDragStart(e) {
    BOARD_STATE.draggedElement = this;
    this.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
}

function handleDragOver(e) {
    if (e.preventDefault) e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    return false;
}

function handleDrop(e) {
    if (e.stopPropagation) e.stopPropagation();
    
    if (BOARD_STATE.draggedElement !== this) {
        const fromIndex = parseInt(BOARD_STATE.draggedElement.dataset.index);
        const toIndex = parseInt(this.dataset.index);
        
        // Reorder array
        const item = BOARD_STATE.targets.splice(fromIndex, 1)[0];
        BOARD_STATE.targets.splice(toIndex, 0, item);
        
        // Redisplay
        displayTargets();
    }
    
    return false;
}

function handleDragEnd(e) {
    this.classList.remove('dragging');
}

/**
 * Display available players
 */
function displayAvailablePlayers() {
    const container = document.getElementById('availableList');
    const hideFilter = document.getElementById('hidePickedToggle')?.checked;
    const searchQuery = document.getElementById('availableSearch')?.value.toLowerCase() || '';
    const posFilter = document.getElementById('positionFilter')?.value || '';

    // A finished draft has no picks left to make, so there is nobody to list.
    if (BOARD_STATE.draftStatus === 'post') {
        container.innerHTML = '<div class="empty-board"><p>This draft is finished, so there are no players left to pick.</p></div>';
        return;
    }
    
    let players = BOARD_STATE.availablePlayers.filter(p => p.available);
    
    // Filter by search
    if (searchQuery) {
        players = players.filter(p => 
            p.name.toLowerCase().includes(searchQuery) ||
            (p.position || '').toLowerCase().includes(searchQuery) ||
            (p.mlb_team || '').toLowerCase().includes(searchQuery)
        );
    }

    // Filter by canonical position (C, 1B, 2B, SS, 3B, CF, OF, DH, SP, RP, P)
    if (posFilter) {
        if (typeof positionMatchesFilter === 'function') {
            players = players.filter(p => positionMatchesFilter(p.position, posFilter));
        } else {
            // Fallback: simple substring match
            const upper = posFilter.toUpperCase();
            players = players.filter(p => (p.position || '').toUpperCase().includes(upper));
        }
    }
    
    // Hide picked if enabled
    if (hideFilter) {
        const pickedUpids = BOARD_STATE.targets
            .filter(t => t.taken)
            .map(t => t.upid);
        players = players.filter(p => !pickedUpids.includes(p.upid));
    }
    
    if (players.length === 0) {
        container.innerHTML = '<div class="empty-board"><p>No available players match.</p></div>';
        return;
    }

    const shownCount = Math.min(50, players.length);
    const countNote = players.length > shownCount
        ? `<p class="available-note">Showing ${shownCount} of ${players.length}. Search or pick a position to narrow the list.</p>`
        : '';

    container.innerHTML = players.slice(0, 50).map(player => `
        <div class="board-player-card">
            <div class="board-player-header">
                <div class="board-player-name">${player.name}</div>
                <div class="board-player-actions">
                    <button class="btn-icon btn-icon-add" type="button" onclick="quickAddToBoard('${player.upid}')" aria-label="Add ${String(player.name || '').replace(/"/g, '&quot;')} to board">Add</button>
                </div>
            </div>
            <div class="board-player-meta">
                <span>${player.position}</span>
                <span>${player.mlb_team}</span>
                ${player.age ? `<span>Age ${player.age}</span>` : ''}
            </div>
        </div>
    `).join('') + countNote;
}

/**
 * Display watch list
 */
function displayWatchList() {
    const container = document.getElementById('watchList');
    
    if (BOARD_STATE.watchList.length === 0) {
        container.innerHTML = '<div class="empty-board"><p>No players on your watch list.</p></div>';
        return;
    }
    
    container.innerHTML = BOARD_STATE.watchList.map((player, idx) => `
        <div class="board-player-card">
            <div class="board-player-header">
                <div class="board-player-name">${player.player_name}</div>
                <div class="board-player-actions">
                    <button class="btn-icon" type="button" onclick="removeFromWatch(${idx})">Remove</button>
                </div>
            </div>
            ${player.notes ? `<div class="board-player-notes">${player.notes}</div>` : ''}
        </div>
    `).join('');
}

/**
 * Add player to board (modal)
 */
function addPlayerToBoard() {
    document.getElementById('addPlayerModal').classList.add('active');
    document.getElementById('modalPlayerSearch').focus();
    
    // Setup search
    const searchInput = document.getElementById('modalPlayerSearch');
    searchInput.addEventListener('input', searchAvailablePlayers);
}

/**
 * Search available players
 */
function searchAvailablePlayers() {
    const query = document.getElementById('modalPlayerSearch').value.toLowerCase();
    const results = document.getElementById('modalSearchResults');
    
    if (!query || query.length < 2) {
        results.innerHTML = '';
        return;
    }
    
    const matches = BOARD_STATE.availablePlayers
        .filter(p => p.name.toLowerCase().includes(query))
        .slice(0, 10);
    
    results.innerHTML = matches.map(player => `
        <div class="search-result-item" onclick="selectPlayerForBoard('${player.upid}')">
            <div class="search-result-name">${player.name}</div>
            <div class="search-result-meta">${player.position} &middot; ${player.mlb_team}</div>
        </div>
    `).join('');
}

/**
 * Select player for board
 */
function selectPlayerForBoard(upid) {
    const player = BOARD_STATE.availablePlayers.find(p => p.upid === upid);
    if (!player) return;
    
    BOARD_STATE.selectedPlayer = player;
    
    document.getElementById('selectedPlayerPreview').style.display = 'block';
    document.getElementById('selectedPlayerInfo').innerHTML = `
        <div class="selected-player-card">
            <div class="search-result-name">${player.name}</div>
            <div class="search-result-meta">${player.position} &middot; ${player.mlb_team}</div>
        </div>
    `;
    document.getElementById('confirmAddBtn').disabled = false;
}

/**
 * Confirm add player
 */
function confirmAddPlayer() {
    const player = BOARD_STATE.selectedPlayer;
    const targetRound = document.getElementById('targetRound').value;
    const notes = document.getElementById('playerNotes').value;
    
    BOARD_STATE.targets.push({
        rank: BOARD_STATE.targets.length + 1,
        player_name: player.name,
        upid: player.upid,
        position: player.position,
        mlb_team: player.mlb_team,
        target_round: targetRound ? parseInt(targetRound) : null,
        notes: notes,
        taken: false
    });
    
    closeAddPlayerModal();
    displayTargets();
    persistBoardLocal();
}

/**
 * Close add player modal
 */
function closeAddPlayerModal() {
    document.getElementById('addPlayerModal').classList.remove('active');
    document.getElementById('modalPlayerSearch').value = '';
    document.getElementById('targetRound').value = '';
    document.getElementById('playerNotes').value = '';
    document.getElementById('selectedPlayerPreview').style.display = 'none';
    document.getElementById('confirmAddBtn').disabled = true;
    BOARD_STATE.selectedPlayer = null;
}

/**
 * Quick add to board
 */
function quickAddToBoard(upid) {
    const player = BOARD_STATE.availablePlayers.find(p => p.upid === upid);
    if (!player) return;
    
    BOARD_STATE.targets.push({
        rank: BOARD_STATE.targets.length + 1,
        player_name: player.name,
        upid: player.upid,
        position: player.position,
        mlb_team: player.mlb_team,
        target_round: null,
        notes: '',
        taken: false
    });
    
    displayTargets();
    persistBoardLocal();
}

/**
 * Remove target
 */
function removeTarget(index) {
    if (confirm(`Remove ${BOARD_STATE.targets[index].player_name} from board?`)) {
        BOARD_STATE.targets.splice(index, 1);
        displayTargets();
        persistBoardLocal();
    }
}

/**
 * Remove from watch list
 */
function removeFromWatch(index) {
    BOARD_STATE.watchList.splice(index, 1);
    displayWatchList();
    persistBoardLocal();
}

/**
 * Save board (explicit Save button)
 *
 * - Persists the latest state locally.
 * - Pushes the canonical board (names only) to the bot API immediately so
 *   Discord /board and the website can stay in sync.
 */
function saveBoard() {
    const teamAbbr = BOARD_STATE.userTeam.abbreviation;
    const k = BOARD_STATE.cipherK || 0;

    // Always persist locally first
    persistBoardLocal();

    const apiBase = (typeof FBPHub !== 'undefined' && FBPHub.config?.apiBase)
        ? FBPHub.config.apiBase
        : null;

    if (apiBase) {
        const url = new URL(`/api/draft/boards/${teamAbbr}`, apiBase);
        // Send encoded UPIDs (re-encode real UPIDs before sending)
        const encodedBoard = BOARD_STATE.targets.map(t => encodeUpid(t.upid, k));
        fetch(url.toString(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ team: teamAbbr, board: encodedBoard }),
        }).catch(err => {
            console.warn('Failed to sync board to API:', err);
        });
    }

    console.log('💾 Board saved + synced to bot');
    showToast('Draft board saved! Discord /board may take a moment to update.', 'success');
}

/**
 * Persist the current board state locally only (no API call).
 * This is used for auto-saves when editing the board so we avoid
 * triggering a Git-backed sync on every small change.
 */
function persistBoardLocal() {
    const teamAbbr = BOARD_STATE.userTeam.abbreviation;

    const boardData = {
        team: teamAbbr,
        draft_id: 'fbp_keeper_draft_2026',
        last_updated: new Date().toISOString(),
        targets: BOARD_STATE.targets,
        watch_list: BOARD_STATE.watchList
    };

    localStorage.setItem(`draft_board_${teamAbbr}`, JSON.stringify(boardData));
}

/**
 * Clear board
 */
function clearBoard() {
    if (confirm('Clear your entire draft board? This cannot be undone.')) {
        BOARD_STATE.targets = [];
        BOARD_STATE.watchList = [];
        displayTargets();
        displayWatchList();
        persistBoardLocal();
    }
}

/**
 * Setup filters
 */
function setupFilters() {
    const posFilter = document.getElementById('positionFilter');
    const hideToggle = document.getElementById('hidePickedToggle');
    const searchInput = document.getElementById('availableSearch');
    
    if (posFilter) posFilter.addEventListener('change', displayAvailablePlayers);
    if (hideToggle) hideToggle.addEventListener('change', displayAvailablePlayers);
    if (searchInput) searchInput.addEventListener('input', displayAvailablePlayers);
}

/**
 * Setup draft type toggle (keeper vs prospect)
 */
function setupDraftTypeToggle() {
    const buttons = document.querySelectorAll('.draft-type-btn');
    if (!buttons.length) return;

    const applyActive = () => {
        buttons.forEach(btn => {
            const type = btn.dataset.type;
            btn.classList.toggle('active', type === BOARD_STATE.draftType);
        });
    };

    applyActive();

    buttons.forEach(btn => {
        btn.addEventListener('click', async () => {
            const type = btn.dataset.type;
            if (!type || type === BOARD_STATE.draftType) return;
            BOARD_STATE.draftType = type;
            BOARD_STATE.draftStatus = 'pre'; // until this draft's status is checked below
            applyActive();
            await loadAvailablePlayers();
            displayAvailablePlayers();
            updateDraftPhaseStatus();
        });
    });
}

/**
 * Update draft phase status (pre/active/post).
 *
 * Live status now comes exclusively from the bot API via /api/draft/active;
 * the old data/draft_active.json file is no longer consulted for this view.
 */
async function updateDraftPhaseStatus() {
    const statusEl = document.getElementById('draftPhaseStatus');
    if (!statusEl) return;

    const apiBase = (typeof FBPHub !== 'undefined' && FBPHub.config?.apiBase)
        ? FBPHub.config.apiBase
        : null;

    // Without an API base (e.g., pure file view), default to pre-draft so we
    // never show "active" based on stale static files.
    if (!apiBase) {
        statusEl.textContent = 'Pre-draft';
        return;
    }

    try {
        const url = new URL('/api/draft/active', apiBase);
        url.searchParams.set('draft_type', BOARD_STATE.draftType);
        const resp = await fetch(url.toString(), { cache: 'no-store' });
        if (!resp.ok) {
            statusEl.textContent = 'Pre-draft';
            return;
        }
        const data = await resp.json();
        let label = 'Pre-draft';
        switch (data.status) {
            case 'active_draft':
            case 'draft_day':
                label = 'Draft in progress';
                break;
            case 'post_draft':
                label = 'Draft complete';
                break;
            case 'pre_draft':
            default:
                label = 'Pre-draft';
        }
        statusEl.textContent = label;
        const wasPost = BOARD_STATE.draftStatus === 'post';
        BOARD_STATE.draftStatus = data.status === 'post_draft' ? 'post' : 'pre';
        if (wasPost !== (BOARD_STATE.draftStatus === 'post')) displayAvailablePlayers();
    } catch (e) {
        statusEl.textContent = 'Pre-draft';
    }
}

/**
 * Toast notification
 */
function showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = 'draft-toast' + (type === 'success' ? '' : ' is-error');
    toast.textContent = message;
    
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
}

// Expose functions
window.initDraftBoard = initDraftBoard;
window.addPlayerToBoard = addPlayerToBoard;
window.closeAddPlayerModal = closeAddPlayerModal;
window.selectPlayerForBoard = selectPlayerForBoard;
window.confirmAddPlayer = confirmAddPlayer;
window.quickAddToBoard = quickAddToBoard;
window.removeTarget = removeTarget;
window.removeFromWatch = removeFromWatch;
window.saveBoard = saveBoard;
window.clearBoard = clearBoard;
