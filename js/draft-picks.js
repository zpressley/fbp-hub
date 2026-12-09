/**
 * FBP Hub - Draft Picks Tracker
 * Displays keeper draft pick ownership and buy-in status with purchase functionality
 */

// Constants
const BUY_IN_COSTS = {
    1: 55,
    2: 35,
    3: 10
};

// Discord webhook is handled by backend API

// State
let draftData = [];
let keeperPicks = [];
let managersData = null;
let currentUser = null;
let isAdmin = false;

/**
 * Get team color fallback
 */
function getTeamColor(teamAbbr) {
    const teamColors = {
        'WIZ': '#FF8C42',
        'B2J': '#4ECDC4',
        'CFL': '#95E1D3',
        'HAM': '#F38181',
        'JEP': '#AA96DA',
        'LFB': '#FCBAD3',
        'DMN': '#A8E6CF',
        'SAD': '#FFD3B6',
        'DRO': '#FFAAA5',
        'RV': '#FF8B94',
        'TBB': '#A8E6CF',
        'WAR': '#C7CEEA'
    };
    return teamColors[teamAbbr] || '#FF8C42';
}

/**
 * Initialize draft picks page
 */
async function initDraftPicksPage() {
    console.log('🎯 Initializing draft picks page...');
    
    // Load data first (needed to check admin role)
    await loadDraftData();
    
    // Check auth status
    if (typeof authManager !== 'undefined') {
        currentUser = authManager.isAuthenticated() ? authManager.getTeam()?.abbreviation : null;
        
        // Check if current user has admin role from managers.json
        if (currentUser && managersData?.teams?.[currentUser]) {
            isAdmin = managersData.teams[currentUser].role === 'admin';
        }
    }
    
    // Display keeper draft
    displayKeeperDraft();
}

/**
 * Load draft order data
 */
async function loadDraftData() {
    try {
        // Load draft order (contains both prospect and keeper drafts)
        const draftRes = await fetch('./data/draft_order_2026.json');
        if (draftRes.ok) {
            draftData = await draftRes.json();
            keeperPicks = draftData.filter(pick => pick.draft === 'keeper');
            console.log(`✅ Loaded ${keeperPicks.length} keeper draft picks`);
        }
        
        // Load managers data for team info and KAP balances
        const managersRes = await fetch('./config/managers.json');
        if (managersRes.ok) {
            managersData = await managersRes.json();
            console.log('✅ Loaded managers data');
        }
    } catch (error) {
        console.error('Error loading draft data:', error);
    }
}

/**
 * Get full manager display name
 */
function getManagerName(teamAbbr) {
    const teamData = managersData?.teams?.[teamAbbr];
    if (teamData?.name) {
        return `${teamData.name} (${teamAbbr})`;
    }
    return teamAbbr;
}

/**
 * Calculate overall pick number accounting for buy-ins and taxed picks
 */
function calculateOverallPickNumber(pick, allPicks) {
    // Count all non-eliminated picks before this one
    let overallCount = 0;
    for (const p of allPicks) {
        if (p.round > pick.round) break;
        if (p.round === pick.round && p.pick > pick.pick) break;
        
        // Only count if not eliminated (taxed out)
        if (!p.taxed_out) {
            overallCount++;
        }
    }
    return overallCount;
}

/**
 * Display keeper draft as list view with team colors
 */
function displayKeeperDraft() {
    const container = document.getElementById('draftGridContainer');
    if (!container) return;
    
    if (!keeperPicks || keeperPicks.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-exclamation-triangle"></i>
                <p>No keeper draft data available</p>
            </div>
        `;
        return;
    }
    
    // Sort all picks by round and pick number
    const allPicks = [...keeperPicks].sort((a, b) => {
        if (a.round !== b.round) return a.round - b.round;
        return a.pick - b.pick;
    });
    
    console.log(`📊 Displaying ${allPicks.length} keeper picks across ${new Set(allPicks.map(p => p.round)).size} rounds`);
    
    // Check for filter
    const showYourPicks = document.getElementById('yourPicksFilter')?.checked;
    
    let html = '<div class="draft-picks-list">';
    
    // Group by round
    for (let round = 1; round <= 29; round++) {
        const roundPicks = allPicks.filter(p => p.round === round);
        if (roundPicks.length === 0) {
            console.warn(`⚠️ Round ${round} has no picks`);
            continue;
        }
        
        // Filter for user's picks if enabled
        const filteredPicks = showYourPicks && currentUser
            ? roundPicks.filter(p => p.current_owner === currentUser)
            : roundPicks;
        
        if (filteredPicks.length === 0) continue;
        
        console.log(`✅ Round ${round}: ${roundPicks.length} picks`);
        
        const buyInCost = BUY_IN_COSTS[round];
        
        html += `
            <div class="round-group">
                <div class="round-header">
                    <span class="round-title">Round ${round}</span>
                    ${buyInCost ? `<span class="round-buyin">Buy-In: $${buyInCost}</span>` : ''}
                </div>
                <div class="round-picks">
                    ${filteredPicks.map(pick => createPickRow(pick, allPicks)).join('')}
                </div>
            </div>
        `;
    }
    
    html += '</div>';
    container.innerHTML = html;
}


/**
 * Create pick row HTML with website colors and team tag
 * Format: R# - P# (Overall) Manager [Tag]
 */
function createPickRow(pick, allPicks) {
    const team = pick.current_owner;
    const round = pick.round;
    const pickNumber = pick.pick;
    const purchased = pick.buyin_purchased || false;
    const traded = pick.traded || (team !== pick.original_owner);
    const isUserCurrentOwner = currentUser && team === currentUser;
    const isUserOriginalOwner = currentUser && String(pick.original_owner || '').toUpperCase() === String(currentUser || '').toUpperCase();

    // Buy-ins can only be purchased by the ORIGINAL OWNER (and only while they still own the pick).
    // If you acquire another team's pick, you cannot purchase their buy-in.
    const canPurchase = isUserCurrentOwner && isUserOriginalOwner && !purchased && round <= 3;
    
    // Use taxed_out field from data
    const isEliminated = pick.taxed_out || false;
    
    // Calculate overall pick number dynamically
    const overallPick = calculateOverallPickNumber(pick, allPicks);
    
    // Get team colors for tag only
    const teamColors = FBPHub?.data?.teamColors?.[team];
    const teamColor = teamColors?.primary || getTeamColor(team);
    
    // Determine row state classes
    let rowClass = 'pick-row';
    if (isEliminated) rowClass += ' eliminated';
    if (!purchased && round <= 3) rowClass += ' not-purchased';
    if (purchased) rowClass += ' purchased';
    if (traded) rowClass += ' traded';
    
    // Build action/status HTML
    let actionHTML = '';
    
    if (isEliminated) {
        actionHTML = '<span class="pick-status eliminated"><i class="fas fa-ban"></i> Eliminated</span>';
    } else if (round <= 3) {
        if (purchased) {
            actionHTML = '<span class="pick-status purchased"><i class="fas fa-check-circle"></i> Purchased</span>';
            if (isAdmin) {
                actionHTML += `
                    <button class="refund-btn" onclick="showRefundModal(${round}, '${team}', ${pickNumber})">
                        <i class="fas fa-undo"></i> Refund
                    </button>
                `;
            }
        } else if (canPurchase) {
            actionHTML = `
                <button class="buyin-btn" onclick="showBuyinModal(${round}, ${pick.buyin_cost}, '${pick.original_owner}', ${pickNumber})">
                    <i class="fas fa-shopping-cart"></i> Purchase ($${pick.buyin_cost})
                </button>
            `;
        } else if (!purchased) {
            // If the current owner isn't the original owner, they cannot purchase this buy-in.
            if (isUserCurrentOwner && !isUserOriginalOwner) {
                actionHTML = `<span class="pick-status not-purchased"><i class="fas fa-lock"></i> Buy-in required (original owner: ${pick.original_owner})</span>`;
            } else {
                actionHTML = '<span class="pick-status not-purchased"><i class="fas fa-lock"></i> Not Purchased</span>';
            }
        }
    }
    
    const managerName = managersData?.teams?.[team]?.name || team;
    const originalOwnerName = managersData?.teams?.[pick.original_owner]?.name || pick.original_owner;
    
    // New format: R# - P# (Overall) Manager [Tag]
    const pickLabel = `R${round} - P${pick.pick} (${overallPick}) ${managerName}`;
    const teamTag = `<a class="team-tag" href="${teamHref(team)}" style="background-color: ${teamColor};">${team}</a>`;
    
    // Build traded info with crossed out original owner
    let tradedHTML = '';
    if (traded) {
        tradedHTML = `
            <span class="pick-traded">
                <span class="original-owner">${originalOwnerName}</span>
            </span>
        `;
    }
    
    return `
        <div class="${rowClass}">
            <div class="pick-info">
                <span class="pick-label">${pickLabel} ${teamTag}</span>
                ${tradedHTML}
                ${isEliminated ? '<span class="pick-tax-label">Tax Penalty</span>' : ''}
            </div>
            <div class="pick-actions">
                ${actionHTML}
            </div>
        </div>
    `;
}

/**
 * Show buy-in purchase modal
 */
window.showBuyinModal = function(round, cost, team, pickNumber) {
    if (!currentUser) {
        alert('Please log in to purchase buy-ins');
        return;
    }
    
    // Get team's WizBucks wallet balance (CRITICAL: use wallet, not KAP allotment)
    // data/wizbucks.json is keyed by the franchise display name (e.g. "Btwn2Jackies"),
    // which is `managers.json -> teams[TEAM].name`.
    const teamFullName = managersData?.teams?.[team]?.full_name || managersData?.teams?.[team]?.name || team;
    const walletBalance = FBPHub?.data?.wizbucks?.[teamFullName] ?? 0;
    
    const modalBody = document.getElementById('buyinModalBody');
    modalBody.innerHTML = `
        <div class="modal-warning">
            <strong><i class="fas fa-exclamation-triangle"></i> This purchase is NON-REFUNDABLE</strong>
            <p>Once purchased, Round ${round} buy-in cannot be undone except by commissioner action.</p>
        </div>
        
        <div class="modal-info">
            <p><strong>Round ${round}, Pick ${pickNumber} Buy-In</strong></p>
            <p>Cost: <strong>$${cost}</strong></p>
            <p>Your WizBucks Wallet: <strong>$${walletBalance}</strong></p>
            <p>Remaining After Purchase: <strong>$${walletBalance - cost}</strong></p>
        </div>
        
        <p>This buy-in is required to trade picks in Round ${round}. The cost will be deducted from your WizBucks wallet.</p>
    `;
    
    // Validate funds
    const confirmBtn = document.getElementById('confirmBuyinBtn');
    if (walletBalance < cost) {
        confirmBtn.disabled = true;
        confirmBtn.innerHTML = '<i class="fas fa-times"></i> Insufficient Funds';
        modalBody.innerHTML += `
            <div class="modal-warning">
                <strong>Insufficient WizBucks Balance</strong>
                <p>You need $${cost} but only have $${walletBalance} available in your wallet.</p>
            </div>
        `;
    } else {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = '<i class="fas fa-check"></i> Confirm Purchase';
        confirmBtn.onclick = () => confirmBuyinPurchase(round, cost, team, pickNumber);
    }
    
    document.getElementById('buyinModal').classList.add('active');
}

/**
 * Close buy-in modal
 */
window.closeBuyinModal = function() {
    document.getElementById('buyinModal').classList.remove('active');
};

/**
 * Confirm buy-in purchase
 */
async function confirmBuyinPurchase(round, cost, team, pickNumber = null) {
    const confirmBtn = document.getElementById('confirmBuyinBtn');
    try {
        console.log(`Processing buy-in purchase: Round ${round}, Team ${team}, Cost $${cost}, Pick ${pickNumber || 'N/A'}`);
        
        // Show loading state (keep modal open)
        confirmBtn.disabled = true;
        confirmBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processing...';
        
        // Call backend API
        const session = (typeof authManager !== 'undefined' && authManager.getSession) ? authManager.getSession() : null;
        const authHeader = session?.token ? { 'Authorization': `Bearer ${session.token}` } : {};

        // Build payload - include pick if specified (required for teams with multiple picks in same round)
        const payload = {
            team,
            round,
            cost,
            purchased_by: currentUser
        };
        
        if (pickNumber !== null) {
            payload.pick = pickNumber;
        }

        const response = await fetch(`${FBPHub.config.apiBase}/api/buyin/purchase`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...authHeader,
            },
            body: JSON.stringify(payload)
        });
        
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            const msg = error.detail || error.error || 'Purchase failed';

            if (String(msg).toLowerCase().includes('already purchased')) {
                closeBuyinModal();
                if (typeof showToast === 'function') {
                    showToast(`Round ${round} buy-in already purchased.`, 'success');
                }
                await loadDraftData();
                displayKeeperDraft();
                return;
            }

            throw new Error(msg);
        }
        
        const result = await response.json();
        
        // Success — close modal and show toast
        closeBuyinModal();
        
        if (typeof showToast === 'function') {
            showToast(`Round ${round} buy-in purchased successfully!`, 'success');
        } else {
            alert(`Round ${round} buy-in purchased for $${cost}!`);
        }
        
        // Reload data to reflect changes from backend
        await loadDraftData();
        displayKeeperDraft();
        
    } catch (error) {
        console.error('Error processing buy-in:', error);
        // Reset button so user can retry
        if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.innerHTML = '<i class="fas fa-check"></i> Confirm Purchase';
        }
        alert(`Error: ${error.message}`);
    }
}

/**
 * Show refund modal (admin only)
 */
window.showRefundModal = function(round, currentOwner, pickNumber) {
    if (!isAdmin) {
        alert('Admin access required');
        return;
    }

    // Identify the specific pick by round+pick number (teams can have multiple per round).
    const pick = keeperPicks.find(p => p.round === round && p.pick === pickNumber);
    if (!pick || !pick.buyin_purchased) {
        alert('This buy-in has not been purchased');
        return;
    }

    // Refunds go back to the ORIGINAL OWNER's wallet.
    const refundTeam = pick.original_owner;
    const cost = BUY_IN_COSTS[round];

    const modalBody = document.getElementById('refundModalBody');
    modalBody.innerHTML = `
        <div class="modal-info">
            <p><strong>Refund Round ${round} Buy-In</strong></p>
            <p>Pick: <strong>${pickNumber}</strong></p>
            <p>Original Owner (refunded): <strong>${refundTeam}</strong></p>
            <p>Current Owner: <strong>${pick.current_owner}</strong></p>
            <p>Refund Amount: <strong>$${cost}</strong></p>
            ${pick.buyin_purchased_at ? `<p>Purchased: ${formatDate(pick.buyin_purchased_at)}</p>` : ''}
        </div>
        
        <div class="modal-warning">
            <strong>Administrator Action</strong>
            <p>This will reverse the buy-in purchase and restore $${cost} to ${refundTeam}'s WizBucks wallet.</p>
        </div>
    `;

    const confirmBtn = document.getElementById('confirmRefundBtn');
    confirmBtn.onclick = () => confirmRefund(round, refundTeam, cost);

    document.getElementById('refundModal').classList.add('active');
};

/**
 * Close refund modal
 */
window.closeRefundModal = function() {
    document.getElementById('refundModal').classList.remove('active');
};

/**
 * Confirm refund
 */
async function confirmRefund(round, team, cost) {
    const confirmBtn = document.getElementById('confirmRefundBtn');
    try {
        console.log(`Processing refund: Round ${round}, Team ${team}, Amount $${cost}`);
        
        // Show loading state (keep modal open)
        confirmBtn.disabled = true;
        confirmBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processing...';
        
        // Call backend API
        const session = (typeof authManager !== 'undefined' && authManager.getSession) ? authManager.getSession() : null;
        const authHeader = session?.token ? { 'Authorization': `Bearer ${session.token}` } : {};

        const response = await fetch(`${FBPHub.config.apiBase}/api/buyin/refund`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...authHeader,
            },
            body: JSON.stringify({
                team,
                round,
                admin_user: currentUser
            })
        });
        
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.detail || error.error || 'Refund failed');
        }
        
        const result = await response.json();
        
        // Success — close modal and show toast
        closeRefundModal();
        
        if (typeof showToast === 'function') {
            showToast(`Round ${round} buy-in refunded for ${team}`, 'success');
        } else {
            alert(`Refund processed: $${cost} restored to ${team}`);
        }
        
        // Reload data to reflect changes from backend
        await loadDraftData();
        displayKeeperDraft();
        
    } catch (error) {
        console.error('Error processing refund:', error);
        // Reset button so user can retry
        if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.innerHTML = '<i class="fas fa-check"></i> Confirm Refund';
        }
        alert(`Error: ${error.message}`);
    }
}


/**
 * Format date helper
 */
function formatDate(dateStr) {
    if (typeof window.formatDate === 'function') {
        return window.formatDate(dateStr);
    }
    const date = new Date(dateStr);
    return date.toLocaleDateString();
}

// Make function available globally
window.initDraftPicksPage = initDraftPicksPage;
