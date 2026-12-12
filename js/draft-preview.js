/**
 * FBP Hub - Draft Preview
 * Shows available players before draft starts
 */

let PREVIEW_STATE = {
    allPlayers: [],
    fypdPlayers: [],
    seasonDates: null,
    statsByUpid: {},
    fypdByUpid: {},
    tagsByUpid: {},  // Lookup for prospect_tags by UPID
    top100Upids: new Set(),
    droppedUpids: new Set(),  // Players dropped during PAD
    playerLog: [],
    currentTab: 'keeper',
    fypdOnly: false,
    // New prospect tags system
    prospectTags: [],
    prospectFilters: {
        fvYear: '2024',
        status: 'any',
        position: 'any',
        badgeType: 'any',
        search: ''
    },
    prospectSort: { field: 'rank', direction: 'asc' },  // Default to rank ascending
    prospectPage: 0,
    prospectPageSize: 100,  // Increased from 50
    filteredProspects: []
};

/**
 * Initialize draft preview
 */
async function initDraftPreview() {
    console.log('👁️ Initializing draft preview...');
    
    // Load data
    await loadPreviewData();
    
    // Update draft status
    updateDraftStatus();

    // Setup View Picks modal/button
    setupPicksModal();
    
    // Setup tabs
    setupTabs();
    
    // Setup filters
    setupFilters();
    
    // Display initial view - default to keeper tab
    const keeperTab = document.querySelector('.view-btn[data-tab="keeper"]');
    if (keeperTab) {
        keeperTab.click();
    } else {
        await displayKeeperPreview();
    }
}

/**
 * Load preview data
 */
async function loadPreviewData() {
    // Load all players
    if (typeof FBPHub !== 'undefined' && FBPHub.data?.players) {
        PREVIEW_STATE.allPlayers = FBPHub.data.players;
    }
    
    // Load FYPD rankings if available
    try {
        const response = await fetch('data/fypd_2026_rankings.json');
        if (response.ok) {
            const data = await response.json();
            PREVIEW_STATE.fypdPlayers = data.players || [];
            PREVIEW_STATE.fypdByUpid = {};
            PREVIEW_STATE.fypdPlayers.forEach(p => {
                if (p.upid != null) {
                    PREVIEW_STATE.fypdByUpid[String(p.upid)] = p;
                }
            });
        }
    } catch (e) {
        console.log('No FYPD rankings available');
    }
    
    // Load season dates (now from data/season_dates.json)
    try {
        const response = await fetch('data/season_dates.json');
        if (response.ok) {
            PREVIEW_STATE.seasonDates = await response.json();
        }
    } catch (e) {
        console.log('No season dates available');
    }

    // Load Top 100 prospects list for badge + rank awareness
    PREVIEW_STATE.top100Upids = new Set();
    try {
        const response = await fetch('data/top100_prospects.json');
        if (response.ok) {
            const list = await response.json();
            list.forEach(p => {
                if (p.upid != null) {
                    PREVIEW_STATE.top100Upids.add(String(p.upid));
                }
            });
        }
    } catch (e) {
        console.log('No top100_prospects.json available');
    }
    
    // Load prospect tags database (new badge/filter system)
    try {
        const response = await fetch('data/prospect_tags.json');
        if (response.ok) {
            const data = await response.json();
            PREVIEW_STATE.prospectTags = data.players || [];
            
            // Build lookup by UPID
            PREVIEW_STATE.tagsByUpid = {};
            PREVIEW_STATE.prospectTags.forEach(p => {
                if (p.upid) {
                    PREVIEW_STATE.tagsByUpid[String(p.upid)] = p;
                }
            });
            
            console.log(`✅ Loaded ${PREVIEW_STATE.prospectTags.length} prospects from prospect_tags.json`);
        }
    } catch (e) {
        console.log('No prospect_tags.json available');
    }
    
    // Load player_log.json to identify dropped prospects
    try {
        const response = await fetch('data/player_log.json');
        if (response.ok) {
            PREVIEW_STATE.playerLog = await response.json();
            
            // Find prospects dropped during PAD (this year)
            const currentYear = new Date().getFullYear();
            PREVIEW_STATE.droppedUpids = new Set();
            
            PREVIEW_STATE.playerLog.forEach(entry => {
                const entryDate = entry.date || entry.timestamp || '';
                const entryYear = new Date(entryDate).getFullYear();
                const entryMonth = new Date(entryDate).getMonth() + 1; // 1-12
                
                // PAD period is February
                const isPADPeriod = entryYear === currentYear && entryMonth === 2;
                
                // Check for drop indicators
                const isDropped = (entry.event || '').toLowerCase().includes('drop') ||
                                (entry.type || '').toLowerCase().includes('drop') ||
                                (entry.update_type || '').toLowerCase().includes('drop') ||
                                ((entry.contract_type === '' || entry.contract_type === null) && entry.player_type === 'Farm');
                
                if (isPADPeriod && isDropped && entry.upid) {
                    PREVIEW_STATE.droppedUpids.add(String(entry.upid));
                }
            });
            
            console.log(`✅ Loaded player log - ${PREVIEW_STATE.droppedUpids.size} dropped prospects identified`);
        }
    } catch (e) {
        console.log('No player_log.json available');
    }

    // Load 2025 player stats database (player_stats.json or fallback file)
    PREVIEW_STATE.statsByUpid = {};
    try {
        let resp = await fetch('data/player_stats.json');
        if (!resp.ok) {
            // Fallback to the 2025-specific file created by build_player_stats_database.py
            resp = await fetch('data/player_stats_2025.json');
        }
        if (resp.ok) {
            const db = await resp.json();
            if (db && db.stats_by_upid) {
                PREVIEW_STATE.statsByUpid = db.stats_by_upid;
            }
        }
    } catch (e) {
        console.log('No player stats database available for draft preview');
    }
}

/**
 * Update draft status banner
 */
function updateDraftStatus() {
    const statusBadge = document.getElementById('draftStatus');
    const statusText = document.getElementById('statusText');
    const draftInfo = document.getElementById('draftInfo');
    
    if (!PREVIEW_STATE.seasonDates) {
        statusText.textContent = 'Pre-draft';
        draftInfo.innerHTML = `
            <div class="round-display">
                <span class="round-label">Keeper draft</span>
                <span class="round-number">TBD</span>
            </div>
            <div class="pick-display">
                <span class="pick-label">Prospect draft</span>
                <span class="pick-number">TBD</span>
            </div>
        `;
        return;
    }
    
    // Today's local calendar date (toISOString would give the UTC date, a day
    // ahead every evening in Eastern time).
    const _now = new Date();
    const today = `${_now.getFullYear()}-${String(_now.getMonth() + 1).padStart(2, '0')}-${String(_now.getDate()).padStart(2, '0')}`;
    const keeperDate = PREVIEW_STATE.seasonDates.keeper_draft;
    const prospectDate = PREVIEW_STATE.seasonDates.prospect_draft;
    
    // Determine status
    let status = 'Pre-draft';
    let statusClass = 'pre-draft';
    
    if (today === keeperDate || today === prospectDate) {
        status = 'Draft day';
        statusClass = 'draft-day';
    } else if (today > keeperDate) {
        status = 'Draft complete';
        statusClass = 'post-draft';
    } else if (today > prospectDate && today < keeperDate) {
        status = 'Between drafts';
        statusClass = 'pre-draft';
    }
    
    statusBadge.className = `draft-status-badge ${statusClass}`;
    statusText.textContent = status;
    
    // Update draft info
    draftInfo.innerHTML = `
        <div class="round-display">
            <span class="round-label">Keeper draft</span>
            <span class="round-number">${formatDate(keeperDate)}</span>
        </div>
        <div class="pick-display">
            <span class="pick-label">Prospect draft</span>
            <span class="pick-number">${formatDate(prospectDate)}</span>
        </div>
    `;
}

/**
 * Setup tabs
 */
function setupTabs() {
    const tabs = document.querySelectorAll('.view-btn');
    const views = document.querySelectorAll('.draft-view');
    
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const targetTab = tab.dataset.tab;
            
            tabs.forEach(t => t.classList.remove('active'));
            views.forEach(v => v.classList.remove('active'));
            
            tab.classList.add('active');
            document.getElementById(`${targetTab}-view`).classList.add('active');
            
            PREVIEW_STATE.currentTab = targetTab;
            
            // Display appropriate content
            if (targetTab === 'keeper') {
                displayKeeperPreview();
            } else {
                displayProspectPreview();
            }
        });
    });
}

/**
 * Setup filters
 */
function setupFilters() {
    const keeperSearch = document.getElementById('keeperSearch');
    const keeperPositionFilter = document.getElementById('keeperPositionFilter');
    const keeperTeamFilter = document.getElementById('keeperTeamFilter');
    const prospectSearch = document.getElementById('prospectSearch');
    
    if (keeperSearch) {
        keeperSearch.addEventListener('input', displayKeeperPreview);
    }
    
    if (keeperPositionFilter) {
        keeperPositionFilter.addEventListener('change', displayKeeperPreview);
    }
    
    if (keeperTeamFilter) {
        keeperTeamFilter.addEventListener('change', displayKeeperPreview);
    }
    
    // New prospect filter system
    if (prospectSearch) {
        prospectSearch.addEventListener('input', (e) => {
            PREVIEW_STATE.prospectFilters.search = e.target.value.toLowerCase();
            PREVIEW_STATE.prospectPage = 0;
            displayProspectPreview();
        });
    }
    
    // FV Year filter
    const fvYearFilter = document.getElementById('fvYearFilter');
    if (fvYearFilter) {
        fvYearFilter.addEventListener('change', (e) => {
            PREVIEW_STATE.prospectFilters.fvYear = e.target.value;
            PREVIEW_STATE.prospectPage = 0;
            displayProspectPreview();
        });
    }
    
    // Status filter
    const statusFilter = document.getElementById('statusFilter');
    if (statusFilter) {
        statusFilter.addEventListener('change', (e) => {
            PREVIEW_STATE.prospectFilters.status = e.target.value;
            PREVIEW_STATE.prospectPage = 0;
            displayProspectPreview();
        });
    }
    
    // Position filter
    const positionFilter = document.getElementById('positionFilter');
    if (positionFilter) {
        positionFilter.addEventListener('change', (e) => {
            PREVIEW_STATE.prospectFilters.position = e.target.value;
            PREVIEW_STATE.prospectPage = 0;
            displayProspectPreview();
        });
    }
    
    // Badge Type filter
    const badgeTypeFilter = document.getElementById('badgeTypeFilter');
    if (badgeTypeFilter) {
        badgeTypeFilter.addEventListener('change', (e) => {
            PREVIEW_STATE.prospectFilters.badgeType = e.target.value;
            PREVIEW_STATE.prospectPage = 0;
            displayProspectPreview();
        });
    }
    
    // Setup table sorting
    setupProspectTableSorting();
}

/**
 * Setup prospect table column sorting
 */
function setupProspectTableSorting() {
    const headers = document.querySelectorAll('.prospect-table th.sortable');
    headers.forEach(header => {
        header.addEventListener('click', () => {
            const field = header.dataset.sort;
            if (PREVIEW_STATE.prospectSort.field === field) {
                // Toggle direction
                PREVIEW_STATE.prospectSort.direction = 
                    PREVIEW_STATE.prospectSort.direction === 'asc' ? 'desc' : 'asc';
            } else {
                PREVIEW_STATE.prospectSort.field = field;
                // Rank uses ascending by default (lower rank = better), others vary
                PREVIEW_STATE.prospectSort.direction = (field === 'rank') ? 'asc' : 'desc';
            }
            PREVIEW_STATE.prospectPage = 0;
            displayProspectPreview();
        });
    });
}

const KEEPER_PREVIEW_PAGE = 100;

function keeperPagerHTML(total) {
    const shown = Math.min(PREVIEW_STATE.keeperShown || KEEPER_PREVIEW_PAGE, total);
    if (total <= shown) return '';
    const next = Math.min(KEEPER_PREVIEW_PAGE, total - shown);
    return `
        <div class="pool-pager" data-total="${total}">
            <span class="pool-pager-count">Showing ${shown} of ${total}</span>
            <button type="button" class="pool-pager-btn" data-keeper-more>Show ${next} more</button>
        </div>
    `;
}

document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-keeper-more]');
    if (!btn) return;
    const grid = btn.closest('#keeperGrid');
    if (!grid) return;
    Array.from(grid.querySelectorAll('tbody > tr[hidden]')).slice(0, KEEPER_PREVIEW_PAGE).forEach(row => row.removeAttribute('hidden'));
    PREVIEW_STATE.keeperShown = (PREVIEW_STATE.keeperShown || KEEPER_PREVIEW_PAGE) + KEEPER_PREVIEW_PAGE;
    const pager = grid.querySelector('.pool-pager');
    if (!pager) return;
    const html = keeperPagerHTML(Number(pager.dataset.total) || 0);
    if (html) pager.outerHTML = html; else pager.remove();
});

/**
 * Display keeper draft preview
 */
async function displayKeeperPreview() {
    const searchTerm = document.getElementById('keeperSearch')?.value.toLowerCase() || '';
    const positionFilter = document.getElementById('keeperPositionFilter')?.value || 'any';
    const teamFilter = document.getElementById('keeperTeamFilter')?.value || 'any';
    
    // Load stats lookup from keeper_pool_2026.json (cached)
    if (!PREVIEW_STATE.keeperStatsMap) {
        PREVIEW_STATE.keeperStatsMap = {};
        try {
            const response = await fetch('data/keeper_pool_2026.json');
            if (response.ok) {
                const pool = await response.json();
                pool.forEach(p => {
                    if (p.upid && p.stats_2025) {
                        PREVIEW_STATE.keeperStatsMap[String(p.upid)] = p.stats_2025;
                    }
                });
            }
        } catch (e) {
            console.warn('Could not load keeper_pool_2026.json for stats:', e);
        }
    }
    
    // Build eligible keeper pool from combined_players.json (source of truth)
    if (!FBPHub?.data?.players) {
        console.error('combined_players.json not loaded');
        return;
    }
    
    let available = [];
    FBPHub.data.players.forEach(player => {
        // Keeper pool = MLB player_type only
        if (player.player_type !== 'MLB') return;
        
        // Skip OWNED players
        const hasManager = (player.manager || '').trim();
        const hasFbpTeam = (player.FBP_Team || '').trim();
        const hasContract = (player.contract_type || '').trim();
        const emptyValues = ['None', '(empty)', 'none', ''];
        if ((hasManager && !emptyValues.includes(hasManager)) || (hasFbpTeam && !emptyValues.includes(hasFbpTeam)) || hasContract) return;
        
        const upid = String(player.upid || '');
        available.push({
            ...player,
            stats_2025: PREVIEW_STATE.keeperStatsMap?.[upid] || null
        });
    });
    
    // Apply position filter
    if (positionFilter !== 'any') {
        available = available.filter(p => {
            const playerPos = (p.position || '').toUpperCase();
            const filter = positionFilter.toUpperCase();
            
            // Direct match
            if (playerPos === filter) return true;
            
            // Multi-position players (e.g., "2B,SS" or "OF,CF")
            const positions = playerPos.split(/[,\/]/).map(pos => pos.trim());
            if (positions.includes(filter)) return true;
            
            // Position group matches
            if (filter === 'OF' && positions.some(pos => ['LF', 'CF', 'RF', 'OF'].includes(pos))) return true;
            if (filter === 'UTIL' && positions.some(pos => !['SP', 'RP', 'P'].includes(pos))) return true;
            if (filter === 'P' && positions.some(pos => ['SP', 'RP', 'P', 'LHP', 'RHP'].includes(pos))) return true;
            
            return false;
        });
    }
    
    // Apply team filter
    if (teamFilter !== 'any') {
        available = available.filter(p => (p.team || '').toUpperCase() === teamFilter.toUpperCase());
    }
    
    // Apply search
    if (searchTerm) {
        available = available.filter(p =>
            p.name.toLowerCase().includes(searchTerm) ||
            (p.position || '').toLowerCase().includes(searchTerm) ||
            (p.team || '').toLowerCase().includes(searchTerm)
        );
    }
    
    // Sort by rank (lower is better), then alphabetically
    available.sort((a, b) => {
        const aRank = typeof a.rank === 'number' ? a.rank : Infinity;
        const bRank = typeof b.rank === 'number' ? b.rank : Infinity;
        if (aRank !== bRank) return aRank - bRank;
        return (a.name || '').localeCompare(b.name || '');
    });
    
    
    // Apply sorting if keeper sort state exists
    if (PREVIEW_STATE.keeperSort) {
        sortKeeperPlayers(available);
    }
    
    // Update count
    document.getElementById('keeperCount').textContent = `${available.length} players`;
    
    // Display
    const container = document.getElementById('keeperGrid');

    if (available.length === 0) {
        container.innerHTML = '<div class="empty-state">No available keeper players</div>';
        return;
    }

    // Paging: every row is rendered so search and sorting cover the whole
    // list, but rows past the current page stay hidden until "Show more".
    const keeperSignature = [searchTerm, positionFilter, teamFilter, PREVIEW_STATE.keeperSort?.field, PREVIEW_STATE.keeperSort?.direction].join('|');
    if (keeperSignature !== PREVIEW_STATE.keeperSignature) {
        PREVIEW_STATE.keeperSignature = keeperSignature;
        PREVIEW_STATE.keeperShown = KEEPER_PREVIEW_PAGE;
    }
    const keeperLimit = PREVIEW_STATE.keeperShown || KEEPER_PREVIEW_PAGE;
    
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
    
    // Render table with grouped HITTING / PITCHING headers (matches draft pool format)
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
                            <tr class="prospect-row"${idx >= keeperLimit ? ' hidden' : ''}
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
        ${keeperPagerHTML(available.length)}
    `;

    container.innerHTML = tableHTML;
    
    // Wire up sortable headers
    setupKeeperSorting();
    
    // Update sort indicators to reflect current state
    updateKeeperSortIndicators();
}

/**
 * Setup sortable headers for keeper pool table
 */
function setupKeeperSorting() {
    const headers = document.querySelectorAll('.keeper-stats-table th.sortable');
    if (!headers.length) return;
    
    headers.forEach(header => {
        header.style.cursor = 'pointer';
        header.addEventListener('click', () => {
            const field = header.dataset.sort;
            if (!field) return;
            
            // Toggle sort direction
            const currentDir = PREVIEW_STATE.keeperSort?.field === field 
                ? PREVIEW_STATE.keeperSort.direction 
                : 'asc';
            const newDir = currentDir === 'asc' ? 'desc' : 'asc';
            
            PREVIEW_STATE.keeperSort = { field, direction: newDir };
            
            // Re-render with new sort
            displayKeeperPreview();
        });
    });
    
    // Update sort indicators
    updateKeeperSortIndicators();
}

/**
 * Update sort indicators in keeper table headers
 */
function updateKeeperSortIndicators() {
    const headers = document.querySelectorAll('.keeper-stats-table th.sortable');
    if (!headers.length) return;
    
    const sort = PREVIEW_STATE.keeperSort || { field: 'relative_rank', direction: 'asc' };
    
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
 * Sort keeper pool players by the current sort field/direction
 */
function sortKeeperPlayers(players) {
    if (!PREVIEW_STATE.keeperSort) return;
    
    const { field, direction } = PREVIEW_STATE.keeperSort;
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
 * Merge prospect data from combined_players.json and prospect_tags.json
 * Add dropped status from player_log.json
 */
function mergeProspectData() {
    const prospects = [];
    const processedUpids = new Set();
    
    // Start with UNOWNED Farm players from combined_players.json (primary source)
    PREVIEW_STATE.allPlayers.forEach(player => {
        if (player.player_type !== 'Farm') return;
        
        // Skip owned prospects - they're not available for draft
        // Note: Some data has manager='None' (string) instead of null/empty
        const hasManager = player.manager && player.manager !== 'None';
        const hasFbpTeam = player.FBP_Team && player.FBP_Team !== 'None';
        if (hasManager || hasFbpTeam) return;
        
        const upid = String(player.upid || '');
        if (!upid || processedUpids.has(upid)) return;
        
        processedUpids.add(upid);
        
        // Get tags data if available
        const tagData = PREVIEW_STATE.tagsByUpid[upid] || {};
        const badges = tagData.badges || [];
        
        // Use status array from prospect_tags.json (primary source of truth)
        // Falls back to computing from combined_players if not available
        let statusArr = tagData.status || [];
        
        // If no status from tags, build it from combined_players (fallback)
        if (!statusArr.length) {
            if (player.fypd === true) statusArr.push('fypd');
            if (player.debuted === true) statusArr.push('debuted');
            if (badges.some(b => (b.type || '').includes('INT'))) statusArr.push('int_signee');
            if (PREVIEW_STATE.droppedUpids.has(upid)) statusArr.push('dropped');
            if (!statusArr.length) statusArr.push('standard');
        }
        
        // Merge data
        const merged = {
            upid: player.upid,
            name: player.name,
            org: player.team || tagData.org || '-',
            position: player.position || tagData.position || '-',
            
            // FV from tags
            fv: tagData.fv || {},
            
            // Badges from tags
            badges: badges,
            badgeCount: badges.length,
            
            // Computed status array
            status: statusArr,
            
            // Rankings from combined_players
            rank: player.rank,
            fypd_rank: player.fypd_rank,
            
            // Contract info
            manager: player.manager,
            contract_type: player.contract_type,
            years_simple: player.years_simple
        };
        
        prospects.push(merged);
    });
    
    console.log(`✅ Merged ${prospects.length} available (unowned) prospects`);
    return prospects;
}

/**
 * Display prospect draft preview with new filtering system
 */
function displayProspectPreview() {
    const { fvYear, status, position, badgeType, search } = PREVIEW_STATE.prospectFilters;
    
    // Merge data: combine combined_players.json with prospect_tags.json
    let filtered = mergeProspectData();
    
    // Filter by status (status is now an array of tags)
    if (status !== 'any') {
        filtered = filtered.filter(p => {
            const statusArr = p.status || [];
            if (status === 'standard') {
                // Standard = any prospect NOT dropped
                return !statusArr.includes('dropped');
            }
            // Check if player has this status tag
            return statusArr.includes(status);
        });
    }
    
    // Filter by position
    if (position !== 'any') {
        filtered = filtered.filter(p => matchesPosition(p.position, position));
    }
    
    // Filter by badge type
    if (badgeType !== 'any') {
        filtered = filtered.filter(p => 
            p.badges?.some(b => b.type === badgeType)
        );
    }
    
    // Filter by search term
    if (search) {
        filtered = filtered.filter(p =>
            p.name?.toLowerCase().includes(search) ||
            p.org?.toLowerCase().includes(search) ||
            p.position?.toLowerCase().includes(search)
        );
    }
    
    // Sort
    sortProspects(filtered, fvYear);
    
    // Store filtered results
    PREVIEW_STATE.filteredProspects = filtered;
    
    // Update count
    const countEl = document.getElementById('prospectCount');
    if (countEl) {
        countEl.textContent = `${filtered.length} prospects`;
    }
    
    // Calculate pagination
    const startIdx = 0;
    const endIdx = (PREVIEW_STATE.prospectPage + 1) * PREVIEW_STATE.prospectPageSize;
    const displayed = filtered.slice(startIdx, endIdx);
    
    // Render table
    const tbody = document.getElementById('prospectTableBody');
    if (!tbody) return;
    
    if (displayed.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="6" class="empty-state">No prospects match your filters</td>
            </tr>
        `;
        document.getElementById('prospectLoadMore').style.display = 'none';
        return;
    }
    
    tbody.innerHTML = displayed.map(p => renderProspectTableRow(p, fvYear)).join('');
    
    // Show/hide load more
    const loadMoreEl = document.getElementById('prospectLoadMore');
    if (loadMoreEl) {
        loadMoreEl.style.display = endIdx < filtered.length ? 'flex' : 'none';
    }
    
    // Update sort indicators
    updateSortIndicators();
}

/**
 * Check if player position matches filter
 */
function matchesPosition(playerPos, filterPos) {
    if (!playerPos) return false;
    const pos = playerPos.toUpperCase();
    const filter = filterPos.toUpperCase();
    
    // Split compound positions by common delimiters
    const posParts = pos.split(/[,\/]/).map(p => p.trim());
    
    // Direct match on any part
    if (posParts.includes(filter)) return true;
    
    // P matches any pitcher designation
    if (filter === 'P') {
        const pitcherTypes = ['SP', 'RP', 'LHP', 'RHP', 'SHP', 'P', 'MIRP', 'SIRP'];
        return posParts.some(p => pitcherTypes.includes(p));
    }
    
    // LHP matches LHP or any left-handed pitcher indicator
    if (filter === 'LHP') {
        return posParts.some(p => p === 'LHP' || p.includes('LHP'));
    }
    
    // RHP matches RHP or any right-handed pitcher indicator
    if (filter === 'RHP') {
        return posParts.some(p => p === 'RHP' || p.includes('RHP') || p === 'SHP' || p === 'SIRP' || p === 'MIRP');
    }
    
    // INF matches infield positions (but NOT C which is catcher)
    if (filter === 'INF') {
        const infTypes = ['1B', '2B', '3B', 'SS', 'IF', 'INF'];
        return posParts.some(p => infTypes.includes(p));
    }
    
    // OF matches outfield positions
    if (filter === 'OF') {
        const ofTypes = ['OF', 'LF', 'CF', 'RF'];
        return posParts.some(p => ofTypes.includes(p));
    }
    
    // C (catcher) - exact match only, don't match CF
    if (filter === 'C') {
        return posParts.includes('C');
    }
    
    // For other position filters, require exact match only (don't use includes)
    return posParts.includes(filter);
}

/**
 * Sort prospects array in place
 */
function sortProspects(prospects, fvYear) {
    const { field, direction } = PREVIEW_STATE.prospectSort;
    const mult = direction === 'asc' ? 1 : -1;
    
    prospects.sort((a, b) => {
        let aVal, bVal;
        
        switch (field) {
            case 'rank':
                // Prioritize: fypd_rank > rank > infinity (unranked last)
                aVal = a.fypd_rank || a.rank || Infinity;
                bVal = b.fypd_rank || b.rank || Infinity;
                return mult * (aVal - bVal);
            case 'name':
                return mult * (a.name || '').localeCompare(b.name || '');
            case 'org':
                return mult * (a.org || '').localeCompare(b.org || '');
            case 'position':
                return mult * (a.position || '').localeCompare(b.position || '');
            case 'fv':
                aVal = a.fv?.[fvYear] || 0;
                bVal = b.fv?.[fvYear] || 0;
                return mult * (bVal - aVal);  // Higher FV first when ascending
            case 'badges':
                aVal = a.badges?.length || 0;
                bVal = b.badges?.length || 0;
                return mult * (bVal - aVal);  // More badges first when ascending
            case 'status':
                aVal = getPrimaryStatus(a.status);
                bVal = getPrimaryStatus(b.status);
                return mult * aVal.localeCompare(bVal);
            default:
                return 0;
        }
    });
}

/**
 * Get status display strings from status array
 */
function getStatusDisplayArray(statusArr) {
    if (!statusArr || statusArr.length === 0) return ['Standard'];
    
    const displayMap = {
        'fypd': 'FYPD',
        'int_signee': 'INT',
        'debuted': 'Debuted',
        'dropped': 'Dropped'
    };
    
    return statusArr.map(s => displayMap[s] || s);
}

/**
 * Get primary status for sorting (priority: dropped > debuted > fypd > int_signee > standard)
 */
function getPrimaryStatus(statusArr) {
    if (!statusArr || statusArr.length === 0) return 'Standard';
    if (statusArr.includes('dropped')) return 'Dropped';
    if (statusArr.includes('debuted')) return 'Debuted';
    if (statusArr.includes('fypd')) return 'FYPD';
    if (statusArr.includes('int_signee')) return 'INT';
    return 'Standard';
}

/**
 * Render a prospect table row
 */
function renderProspectTableRow(player, fvYear) {
    const rank = player.fypd_rank || player.rank || '-';
    const fv = player.fv?.[fvYear] || '-';
    const badgeCount = player.badges?.length || 0;
    const statusArr = player.status || [];
    const statusBadges = renderStatusBadges(statusArr);
    const isDropped = statusArr.includes('dropped');
    const profileLink = (typeof createPlayerLink === 'function') ? createPlayerLink(player) : '#';
    
    return `
        <tr class="prospect-row${isDropped ? ' prospect-dropped' : ''}">
            <td class="prospect-name">
                <a href="${profileLink}" class="prospect-name-link${(player.name || '').length > 16 ? ' long-name' : ''}">${player.name || 'Unknown'}</a>
            </td>
            <td class="prospect-org">${player.org || '-'}</td>
            <td class="prospect-pos">${player.position || '-'}</td>
            <td class="prospect-fv">${fv}</td>
            <td class="prospect-badges">${badgeCount}</td>
            <td class="prospect-status">
                <div class="status-wrapper">${statusBadges}</div>
            </td>
        </tr>
    `;
}

/**
 * Render multiple status badges
 */
function renderStatusBadges(statusArr) {
    if (!statusArr || statusArr.length === 0) {
        return '<span class="status-badge status-standard">STND</span>';
    }
    
    const badgeMap = {
        'fypd': { class: 'status-fypd', label: 'FYPD' },
        'int_signee': { class: 'status-int', label: 'INT' },
        'debuted': { class: 'status-debuted', label: 'DEBU' },
        'dropped': { class: 'status-dropped', label: 'DROP' },
        'standard': { class: 'status-standard', label: 'STND' }
    };
    
    return statusArr.map(s => {
        const badge = badgeMap[s] || { class: 'status-standard', label: 'STND' };
        return `<span class="status-badge ${badge.class}">${badge.label}</span>`;
    }).join('');
}

/**
 * Get CSS class for a single status tag
 */
function getStatusClass(statusTag) {
    const classMap = {
        'fypd': 'status-fypd',
        'int_signee': 'status-int',
        'debuted': 'status-debuted',
        'dropped': 'status-dropped'
    };
    return classMap[statusTag] || 'status-standard';
}

/**
 * Update sort indicators in table headers
 */
function updateSortIndicators() {
    const headers = document.querySelectorAll('.prospect-table th.sortable');
    headers.forEach(header => {
        const field = header.dataset.sort;
        const icon = header.querySelector('i');
        if (!icon) return;
        
        if (field === PREVIEW_STATE.prospectSort.field) {
            icon.className = PREVIEW_STATE.prospectSort.direction === 'asc' 
                ? 'fas fa-sort-up' 
                : 'fas fa-sort-down';
            header.classList.add('sorted');
        } else {
            icon.className = 'fas fa-sort';
            header.classList.remove('sorted');
        }
    });
}

/**
 * Load more prospects
 */
function loadMoreProspects() {
    PREVIEW_STATE.prospectPage++;
    displayProspectPreview();
}

/**
 * Render a single-line player row for preview lists
 * Rank - Name Team Pos  StatsSummary
 */
function renderPlayerRow(player, isProspect, rank) {
    const fypdInfo = PREVIEW_STATE.fypdPlayers.find(f => String(f.upid) === String(player.upid));
    const isFypd = !!fypdInfo || player.fypd === true;
    const isTop100 = PREVIEW_STATE.top100Upids && PREVIEW_STATE.top100Upids.has(String(player.upid));
    const statsSummary = getPlayerStatsSummary(player);
    const profileLink = (typeof createPlayerLink === 'function') ? createPlayerLink(player) : '#';

    const tags = [];
    if (isFypd && isProspect) {
        tags.push('<span class="preview-fypd-tag">FYPD</span>');
    }
    if (isTop100) {
        tags.push('<span class="preview-top100-tag">Top 100</span>');
    }

    return `
        <div class="preview-player-row${isFypd && isProspect ? ' preview-player-row-fypd' : ''}">
            <div class="preview-row-main">
                <span class="preview-rank">#${rank}</span>
                <a href="${profileLink}" class="preview-name-link">${player.name}</a>
                <span class="preview-team">${player.team || 'FA'}</span>
                <span class="preview-pos">${player.position || ''}</span>
                ${tags.join(' ')}
            </div>
            ${statsSummary ? `<div class="preview-row-stats">${statsSummary}</div>` : ''}
        </div>
    `;
}

/**
 * Build a compact 2025 stat line from player_stats data (if available)
 */
function getPlayerStatsSummary(player) {
    const upid = player.upid ? String(player.upid) : null;
    if (!upid || !PREVIEW_STATE.statsByUpid || !PREVIEW_STATE.statsByUpid[upid]) {
        return '';
    }

    const record = PREVIEW_STATE.statsByUpid[upid];
    const stats = record.stats || {};

    if (record.player_type === 'pitcher') {
        const era = typeof stats.era === 'number' ? stats.era.toFixed(2) : null;
        const whip = typeof stats.whip === 'number' ? stats.whip.toFixed(2) : null;
        const k = stats.strikeOuts;
        const ip = stats.inningsPitched;
        const parts = [];
        if (era) parts.push(`${era} ERA`);
        if (whip) parts.push(`${whip} WHIP`);
        if (typeof k === 'number') parts.push(`${k} K`);
        if (typeof ip === 'number') parts.push(`${ip} IP`);
        return parts.length ? `2025: ${parts.join(', ')}` : '';
    }

    // Default to batter-style line
    const hr = stats.homeRuns;
    const sb = stats.stolenBases;
    const avg = typeof stats.avg === 'number' ? stats.avg.toFixed(3).replace(/^0/, '') : null;
    const obp = typeof stats.obp === 'number' ? stats.obp.toFixed(3).replace(/^0/, '') : null;
    const slg = typeof stats.slg === 'number' ? stats.slg.toFixed(3).replace(/^0/, '') : null;

    const pieces = [];
    if (typeof hr === 'number') pieces.push(`${hr} HR`);
    if (typeof sb === 'number') pieces.push(`${sb} SB`);
    if (avg && obp && slg) pieces.push(`${avg}/${obp}/${slg}`);

    return pieces.length ? `2025: ${pieces.join(', ')}` : '';
}

/**
 * Check if player is contracted
 */
function isContracted(player) {
    const contract = (player.contract_type || '').toLowerCase();
    const years = (player.years_simple || '').toLowerCase();
    
    const indicators = ['bc', 'dc', 'pc', 'blue', 'development', 'purchased'];
    
    return indicators.some(indicator => 
        contract.includes(indicator) || years.includes(indicator)
    );
}

/**
 * Format date (parse as local time to avoid timezone shift)
 */
function formatDate(dateStr) {
    if (!dateStr) return 'TBD';
    // Parse as local time by appending T00:00:00 (avoids UTC interpretation)
    const date = new Date(dateStr + 'T00:00:00');
    return date.toLocaleDateString('en-US', { 
        month: 'short', 
        day: 'numeric'
    });
}

/**
 * Get logged-in user's team abbreviation (if available)
 */
function getUserTeamAbbreviation() {
    try {
        if (typeof authManager !== 'undefined' && authManager.isAuthenticated()) {
            const team = authManager.getTeam();
            return team && team.abbreviation ? team.abbreviation : null;
        }
    } catch (e) {
        console.log('Auth manager not available for draft preview');
    }
    return null;
}

/**
 * Load keeper draft picks for a team from draft_order_2026.json
 * Filters for draft='keeper' picks
 */
async function loadKeeperPicksForTeam(teamAbbr) {
    try {
        const resp = await fetch('data/draft_order_2026.json', { cache: 'no-store' });
        if (!resp.ok) return [];
        const data = await resp.json();
        if (!Array.isArray(data)) return [];
        
        return data
            .filter(p => {
                // Filter for keeper draft picks
                if (p.draft !== 'keeper') return false;
                if (p.current_owner !== teamAbbr) return false;
                
                // Exclude picks already filled by keepers
                if (p.result === 'keeper') return false;
                
                // Exclude taxed out picks
                if (p.taxed_out === true) return false;
                
                // Rounds 1-3: only purchased buy-ins
                if (p.round <= 3) {
                    return p.buyin_purchased === true;
                }
                
                // Rounds 4+: already filtered by taxed_out above
                return true;
            })
            .map(p => ({ round: p.round, pick: p.pick, draft: 'keeper' }))
            .sort((a, b) => (a.round - b.round) || (a.pick - b.pick));
    } catch (e) {
        console.log('No draft_order_2026.json available for keeper picks');
        return [];
    }
}

/**
 * Load prospect draft picks for a team from draft_order_2026.json
 * Filters for draft='prospect' picks
 */
async function loadProspectPicksForTeam(teamAbbr) {
    try {
        const resp = await fetch('data/draft_order_2026.json', { cache: 'no-store' });
        if (!resp.ok) return [];
        const data = await resp.json();
        if (!Array.isArray(data)) return [];
        
        return data
            .filter(p => {
                // Filter for prospect draft picks
                if (p.draft !== 'prospect') return false;
                if (p.current_owner !== teamAbbr) return false;
                
                // Exclude picks already filled by keepers
                if (p.result === 'keeper') return false;
                
                // Exclude taxed out picks
                if (p.taxed_out === true) return false;
                
                return true;
            })
            .map(p => ({ round: p.round, pick: p.pick, round_type: p.round_type || 'prospect' }))
            .sort((a, b) => (a.round - b.round) || (a.pick - b.pick));
    } catch (e) {
        console.log('No draft_order_2026.json available for prospect picks');
        return [];
    }
}

/**
 * Open the My Picks modal and render the current user's picks.
 */
async function openPicksModal() {
    const modal = document.getElementById('picksModal');
    const body = document.getElementById('picksModalBody');
    if (!modal || !body) return;

    body.innerHTML = '<p>Loading your picks...</p>';
    modal.classList.add('active');

    const teamAbbr = getUserTeamAbbreviation();
    if (!teamAbbr) {
        body.innerHTML = `
            <p style="margin-bottom: 1rem;">Please log in to view your draft picks.</p>
            <a href="login.html" class="btn-primary">
                Sign in with Discord
            </a>
        `;
        return;
    }

    const [keeperPicks, prospectPicks] = await Promise.all([
        loadKeeperPicksForTeam(teamAbbr),
        loadProspectPicksForTeam(teamAbbr),
    ]);

    let html = `<p class="picks-count" style="margin-bottom: 1rem;">Team: <strong>${teamAbbr}</strong></p>`;

    if (keeperPicks.length) {
        html += '<h4 style="margin-top:0;">Keeper Draft Picks (2026)</h4>';
        html += '<ul class="simple-list">';
        keeperPicks.forEach(p => {
            html += `<li>Round ${p.round}, Pick ${p.pick}</li>`;
        });
        html += '</ul>';
    }

    if (prospectPicks.length) {
        html += '<h4 style="margin-top:1.5rem;">Prospect Draft Picks (2026)</h4>';
        html += '<ul class="simple-list">';
        prospectPicks.forEach(p => {
            const label = p.round_type === 'fypd' ? 'FYPD' : (p.round_type || 'PROSPECT').toUpperCase();
            html += `<li>Round ${p.round}, Pick ${p.pick} <span class="picks-round-type">(${label})</span></li>`;
        });
        html += '</ul>';
    }

    if (!keeperPicks.length && !prospectPicks.length) {
        html += '<p>No draft picks found for your team yet.</p>';
    }

    body.innerHTML = html;
}

/**
 * Setup View Picks button + modal close handlers.
 */
function setupPicksModal() {
    const btn = document.getElementById('viewPicksButton');
    const modal = document.getElementById('picksModal');
    const closeBtn = document.getElementById('closePicksModal');

    if (btn) {
        btn.addEventListener('click', () => {
            openPicksModal();
        });
    }

    if (closeBtn && modal) {
        closeBtn.addEventListener('click', () => {
            modal.classList.remove('active');
        });
    }

    if (modal) {
        modal.addEventListener('click', (evt) => {
            if (evt.target === modal) {
                modal.classList.remove('active');
            }
        });
    }
}

// Expose globally
window.initDraftPreview = initDraftPreview;
