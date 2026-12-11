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

// View state: which picks are listed, and which rounds are open.
let pickScope = 'all';
let openRounds = new Set([1]);
let scopeChosen = false;

/**
 * Initialize draft picks page
 */
async function initDraftPicksPage() {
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
    
    // A signed-in manager sees their own picks first.
    if (currentUser && !scopeChosen && keeperPicks.some(p => p.current_owner === currentUser)) {
        pickScope = 'mine';
    }
    wireDraftPicksControls();

    // Display keeper draft
    displayKeeperDraft();
}

/**
 * My picks / All picks switch and the open-all-rounds control
 */
function wireDraftPicksControls() {
    const scope = document.getElementById('dpScope');
    if (scope && !scope.dataset.wired) {
        scope.dataset.wired = '1';
        scope.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-scope]');
            if (!btn) return;
            pickScope = btn.dataset.scope;
            scopeChosen = true;
            displayKeeperDraft();
        });
    }
    const toggleAll = document.getElementById('dpToggleAll');
    if (toggleAll && !toggleAll.dataset.wired) {
        toggleAll.dataset.wired = '1';
        toggleAll.addEventListener('click', () => {
            const rounds = [...new Set(keeperPicks.map(p => p.round))];
            const allOpen = rounds.every(r => openRounds.has(r));
            openRounds = allOpen ? new Set() : new Set(rounds);
            displayKeeperDraft();
        });
    }
    const container = document.getElementById('draftGridContainer');
    if (container && !container.dataset.wired) {
        container.dataset.wired = '1';
        // <details> toggle events do not bubble, so listen in the capture phase.
        container.addEventListener('toggle', (e) => {
            const d = e.target;
            if (!d.classList || !d.classList.contains('dp-round')) return;
            const round = Number(d.dataset.round);
            if (d.open) openRounds.add(round); else openRounds.delete(round);
            updateToggleAllLabel();
        }, true);
    }
}

function updateToggleAllLabel() {
    const toggleAll = document.getElementById('dpToggleAll');
    if (!toggleAll) return;
    const rounds = [...new Set(keeperPicks.map(p => p.round))];
    toggleAll.hidden = pickScope !== 'all' || rounds.length === 0;
    toggleAll.textContent = rounds.every(r => openRounds.has(r)) ? 'Close all rounds' : 'Open all rounds';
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
        }
        
        // Load managers data for team info and KAP balances
        const managersRes = await fetch('./config/managers.json');
        if (managersRes.ok) {
            managersData = await managersRes.json();
        }
    } catch (error) {
        console.error('Error loading draft data:', error);
    }
}

/**
 * Display keeper draft picks as ruled rows: the signed-in manager's own
 * picks as one list, or every pick grouped into collapsible rounds.
 */
function displayKeeperDraft() {
    const container = document.getElementById('draftGridContainer');
    if (!container) return;

    const summary = document.getElementById('dpSummary');
    const mineBtn = document.getElementById('dpScopeMine');
    const allBtn = document.getElementById('dpScopeAll');

    if (!keeperPicks || keeperPicks.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <p>No keeper draft picks to show yet.</p>
            </div>
        `;
        if (summary) summary.textContent = '';
        updateToggleAllLabel();
        return;
    }

    // Sort all picks by round and pick number
    const allPicks = [...keeperPicks].sort((a, b) => {
        if (a.round !== b.round) return a.round - b.round;
        return a.pick - b.pick;
    });

    // Overall pick numbers skip picks lost to tax.
    const overall = new Map();
    let count = 0;
    allPicks.forEach(p => {
        if (!p.taxed_out) count++;
        overall.set(p, count);
    });

    const myPicks = currentUser ? allPicks.filter(p => p.current_owner === currentUser) : [];
    if (pickScope === 'mine' && !currentUser) pickScope = 'all';

    if (mineBtn) {
        mineBtn.hidden = !currentUser;
        mineBtn.classList.toggle('active', pickScope === 'mine');
        mineBtn.setAttribute('aria-pressed', String(pickScope === 'mine'));
    }
    if (allBtn) {
        allBtn.classList.toggle('active', pickScope === 'all');
        allBtn.setAttribute('aria-pressed', String(pickScope === 'all'));
    }

    let html = '';

    if (pickScope === 'mine') {
        const live = myPicks.filter(p => !p.taxed_out);
        const lost = myPicks.length - live.length;
        const unpaid = live.filter(p => p.round <= 3 && !p.buyin_purchased).length;
        if (summary) {
            // The numbers a manager checks first hang on the board: picks held,
            // buy-ins still owed and the wallet they come out of.
            const owed = live.filter(p => p.round <= 3 && !p.buyin_purchased)
                .reduce((sum, p) => sum + (Number(p.buyin_cost) || BUY_IN_COSTS[p.round] || 0), 0);
            // CRITICAL: the wallet is data/wizbucks.json (see CRITICAL_RULES.md).
            const teamFullName = managersData?.teams?.[currentUser]?.full_name || managersData?.teams?.[currentUser]?.name || currentUser;
            const wallet = FBPHub?.data?.wizbucks?.[teamFullName];
            const board = [
                { label: 'Picks', plates: [String(live.length)] },
                { label: 'Buy-ins owed', plates: ['$' + owed], keys: [unpaid + ' unpaid'] },
            ];
            if (typeof wallet === 'number') board.push({ label: 'Wallet', plates: ['$' + wallet], href: 'wizbucks.html' });
            const note = lost ? `<p class="dp-summary-note">${lost} pick${lost === 1 ? '' : 's'} lost to draft pick tax.</p>` : '';
            summary.innerHTML = (typeof scoreboardHTML === 'function'
                ? scoreboardHTML(board, { label: `${currentUser} draft picks`, cls: 'dp-board' })
                : `<strong>${fbpEscape(currentUser)}</strong> holds ${live.length} pick${live.length === 1 ? '' : 's'}.`) + note;
        }
        if (myPicks.length === 0) {
            html = '<div class="empty-state"><p>You do not hold any keeper draft picks.</p></div>';
        } else {
            html = `
                <div class="dp-list">
                    <ul class="dp-rows">
                        ${myPicks.map(pick => createPickRow(pick, overall.get(pick), false)).join('')}
                    </ul>
                </div>
            `;
        }
    } else {
        const rounds = [...new Set(allPicks.map(p => p.round))];
        if (summary) {
            summary.textContent = `${allPicks.length} picks in ${rounds.length} rounds. Tap a round to open it.`;
        }
        html = '<div class="dp-list">';
        rounds.forEach(round => {
            const roundPicks = allPicks.filter(p => p.round === round);
            const buyInCost = BUY_IN_COSTS[round];
            const mineCount = currentUser ? roundPicks.filter(p => p.current_owner === currentUser).length : 0;
            const live = roundPicks.filter(p => !p.taxed_out).length;
            const meta = [];
            if (buyInCost) meta.push(`Buy-in $${buyInCost}`);
            meta.push(`${live} pick${live === 1 ? '' : 's'}`);
            if (mineCount) meta.push(`<span class="dp-mine">${mineCount} yours</span>`);
            html += `
                <details class="dp-round" data-round="${round}"${openRounds.has(round) ? ' open' : ''}>
                    <summary>
                        <span class="dp-round-title">Round ${round}</span>
                        <span class="dp-round-meta">${meta.join(' &middot; ')}</span>
                    </summary>
                    <ul class="dp-rows">
                        ${roundPicks.map(pick => createPickRow(pick, overall.get(pick), true)).join('')}
                    </ul>
                </details>
            `;
        });
        html += '</div>';
    }

    container.innerHTML = html;
    updateToggleAllLabel();
}


/**
 * Team tag on the team's own colour, with label text chosen to read on it.
 */
function pickTeamTag(team) {
    const colors = FBPHub?.data?.teamColors?.[team];
    const primary = colors?.primary || (typeof getTeamColor === 'function' ? getTeamColor(team) : '');
    if (!/^#[0-9a-f]{6}$/i.test(primary || '')) return createTeamBadge(team);
    const secondary = colors?.secondary;
    const text = (/^#[0-9a-f]{6}$/i.test(secondary || '') && themeContrast(primary, secondary) >= 4.5)
        ? secondary
        : themeTextOn(primary);
    return `<a class="team-badge" href="${teamHref(team)}" style="background-color: ${primary}; color: ${text};">${fbpEscape(team)}</a>`;
}

/**
 * One ruled row per pick: pick number, team tag, owner, status.
 */
function createPickRow(pick, overallPick, markMine) {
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

    let rowClass = 'dp-row';
    if (isEliminated) rowClass += ' is-lost';
    if (markMine && isUserCurrentOwner) rowClass += ' is-mine';

    // Status / action
    let sideHTML = '';
    if (isEliminated) {
        sideHTML = '<span class="dp-status is-lost">Lost to tax</span>';
    } else if (round <= 3) {
        if (purchased) {
            sideHTML = '<span class="dp-status is-paid">Buy-in paid</span>';
            if (isAdmin) {
                sideHTML += `<button class="dp-refund" type="button" onclick="showRefundModal(${round}, '${team}', ${pickNumber})">Refund</button>`;
            }
        } else if (canPurchase) {
            sideHTML = `<button class="dp-buy" type="button" onclick="showBuyinModal(${round}, ${pick.buyin_cost}, '${pick.original_owner}', ${pickNumber})">Pay $${pick.buyin_cost}</button>`;
        } else {
            sideHTML = '<span class="dp-status is-unpaid">Buy-in not paid</span>';
        }
    }

    const managerName = managersData?.teams?.[team]?.name || team;
    const originalOwnerName = managersData?.teams?.[pick.original_owner]?.name || pick.original_owner;

    const sub = [];
    if (traded) sub.push(`from ${fbpEscape(originalOwnerName)}`);
    if (!isEliminated && round <= 3 && !purchased && isUserCurrentOwner && !isUserOriginalOwner) {
        sub.push(`only ${fbpEscape(pick.original_owner)} can pay this buy-in`);
    }
    if (pick.result && pick.result.player) {
        sub.push(`picked ${playerLinkHTML(pick.result.player)}`);
    }

    return `
        <li class="${rowClass}">
            <span class="dp-num">${round}.${String(pickNumber).padStart(2, '0')}<small>${isEliminated ? '&nbsp;' : '#' + overallPick}</small></span>
            <span class="dp-team">${pickTeamTag(team)}</span>
            <span class="dp-who">
                <span class="dp-owner">${fbpEscape(managerName)}</span>
                ${sub.length ? `<span class="dp-sub">${sub.join(' &middot; ')}</span>` : ''}
            </span>
            <span class="dp-side">${sideHTML}</span>
        </li>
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
            <strong>This purchase cannot be undone</strong>
            <p>Once paid, a Round ${round} buy-in can only be reversed by the commissioner.</p>
        </div>
        
        <p class="dp-modal-pick"><strong>Round ${round}, pick ${pickNumber} buy-in</strong></p>
        ${scoreboardHTML([
            { label: 'Cost', plates: ['$' + cost] },
            { label: 'Wallet', plates: ['$' + walletBalance] },
            { label: 'After', plates: [(walletBalance - cost < 0 ? '\u2212$' : '$') + Math.abs(walletBalance - cost)] },
        ], { label: 'Buy-in cost and wallet', cls: 'dp-board dp-modal-board' })}
        
        <p>This buy-in is required to trade picks in Round ${round}. The cost will be deducted from your WizBucks wallet.</p>
    `;
    
    // Validate funds
    const confirmBtn = document.getElementById('confirmBuyinBtn');
    if (walletBalance < cost) {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Not enough WizBucks';
        modalBody.innerHTML += `
            <div class="modal-warning">
                <strong>Not enough WizBucks</strong>
                <p>This buy-in costs $${cost} and your wallet holds $${walletBalance}. Ask the commissioner about a trade or an adjustment.</p>
            </div>
        `;
    } else {
        confirmBtn.disabled = false;
        confirmBtn.textContent = `Pay $${cost}`;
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
        confirmBtn.textContent = 'Paying…';
        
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
            showToast(`Round ${round} buy-in paid: $${cost}`, 'success');
        } else {
            alert(`Round ${round} buy-in paid: $${cost}`);
        }
        
        // Reload data to reflect changes from backend
        await loadDraftData();
        displayKeeperDraft();
        
    } catch (error) {
        console.error('Error processing buy-in:', error);
        // Reset button so user can retry
        if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.textContent = `Pay $${cost}`;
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
            <p><strong>Refund the round ${round} buy-in</strong></p>
            <p>Pick: <strong>${pickNumber}</strong></p>
            <p>Original owner (refunded): <strong>${refundTeam}</strong></p>
            <p>Current owner: <strong>${pick.current_owner}</strong></p>
            <p>Refund amount: <strong>$${cost}</strong></p>
            ${pick.buyin_purchased_at ? `<p>Purchased: ${new Date(pick.buyin_purchased_at).toLocaleDateString()}</p>` : ''}
        </div>
        
        <div class="modal-warning">
            <strong>Commissioner action</strong>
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
        confirmBtn.textContent = 'Paying…';
        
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
            confirmBtn.textContent = 'Refund';
        }
        alert(`Error: ${error.message}`);
    }
}


// Make function available globally
window.initDraftPicksPage = initDraftPicksPage;
