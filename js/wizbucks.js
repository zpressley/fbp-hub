/**
 * FBP Hub - WizBucks Ledger JavaScript
 * Displays transaction history with running balances
 */

// Page state
let allTransactions = [];
let displayedTransactions = [];
let currentFilters = {
    manager: '',
    action: '',
    search: ''
};
let displayCount = 50;
const LOAD_INCREMENT = 50;

/**
 * Initialize WizBucks page
 */
function initWizBucksPage() {
    
    // Load transactions
    loadTransactions();
    
    // Display current balances
    displayBalances();
    
    // Setup filters
    setupFilters();
    
    // Setup search
    setupSearch();
    
    // Setup load more
    setupLoadMore();
    
    // Setup export
    setupExport();
}

/**
 * Load transaction data
 */
async function loadTransactions() {
    try {
        const response = await fetch('./data/wizbucks_transactions.json');
        
        if (response.ok) {
            const raw = await response.json();
            allTransactions = normalizeTransactions(raw || []);
        } else {
            // Generate sample data from current balances
            allTransactions = generateSampleTransactions();
        }
        
        populateActionFilter();
        displayLedger();

        // Phone: keep the transaction, team, amount and balance columns;
        // tapping a row opens the note.
        if (window.FBPTableExpand) {
            window.FBPTableExpand.table({ selector: '#ledgerTable', keep: 4, pick: false });
        }

    } catch (error) {
        console.error('Error loading transactions:', error);
        // Use sample data as fallback
        allTransactions = generateSampleTransactions();
        displayLedger();
    }
}

/**
 * Normalize transactions from either the legacy 2025 hub schema
 * (id/action/note/date/credit/debit/manager/balance) or the newer
 * 2026+ trade-bot schema (txn_id/timestamp/team/amount/...).
 */
function normalizeTransactions(raw) {
    if (!Array.isArray(raw)) return [];
    if (raw.length === 0) return [];

    const first = raw[0] || {};

    // New 2026+ schema from fbp-trade-bot
    if (Object.prototype.hasOwnProperty.call(first, 'txn_id')) {
        return raw.map((t) => {
            const amount = Number(t.amount || 0);
            const credit = amount > 0 ? amount : 0;
            const debit = amount < 0 ? -amount : 0;
            const managerAbbr = (t.team || '').toString().toUpperCase();
            const balanceAfter = Number(t.balance_after ?? t.balance ?? 0);
            const ts = t.timestamp || '';

            return {
                action: t.transaction_type || 'WB',
                note: t.description || '',
                date: ts,
                credit,
                debit,
                manager: managerAbbr || getTeamAbbreviationFromName(managerAbbr),
                balance: balanceAfter,
                related_player: t.related_player || null,
            };
        });
    }

    // Legacy 2025 schema used by the old hub / Sheets export
    return raw.map((t) => {
        const managerAbbr = getTeamAbbreviationFromName(t.manager || '');
        return {
            action: t.action || '',
            note: t.note || '',
            date: t.date || '',
            credit: Number(t.credit || 0),
            debit: Number(t.debit || 0),
            manager: managerAbbr,
            balance: Number(t.balance || 0),
            related_player: null,
        };
    });
}

/**
 * Generate sample transactions for demo
 */
function generateSampleTransactions() {
    const sample = [
        {
            id: 1,
            action: 'Admin Add',
            note: 'Pre-season CB Reward',
            date: '2025-01-28',
            credit: 120,
            debit: 0,
            manager: 'HAM',
            balance: 120
        },
        {
            id: 2,
            action: 'PC',
            note: 'PAD - 8 PC Purchased',
            date: '2025-02-11',
            credit: 0,
            debit: 80,
            manager: 'HAM',
            balance: 40
        },
        // Add more sample transactions here
    ];
    
    return sample;
}

/** Helper: map full team name from wizbucks.json → FBP abbreviation */
function getTeamAbbreviationFromName(name) {
    if (typeof TEAM_NAMES === 'undefined') return name;
    for (const [abbr, fullName] of Object.entries(TEAM_NAMES)) {
        if (fullName === name) return abbr;
    }
    return name;
}

/**
 * Display current balances
 */
function displayBalances() {
    const grid = document.getElementById('balancesGrid');
    const totalEl = document.getElementById('totalWB');
    
    if (!grid || !FBPHub.data.wizbucks) return;
    
    const balances = FBPHub.data.wizbucks;
    
    // Calculate total
    const total = Object.values(balances).reduce((sum, val) => sum + val, 0);
    if (totalEl) totalEl.textContent = `$${total.toLocaleString()}`;
    
    // Build list with abbreviations and sort by balance (highest first)
    const sorted = Object.entries(balances)
        .map(([name, balance]) => {
            const abbr = getTeamAbbreviationFromName(name);
            return { name, abbr, balance };
        })
        .sort((a, b) => b.balance - a.balance);
    
    // The twelve balances hang on the league scoreboard: one column per team,
    // highest first, each a link to that team's page. The key under the plate
    // is the team's purchased-contract count.
    const cols = sorted.map(({ abbr, balance }) => {
        const pcCount = FBPHub.data.players.filter(p =>
            p.FBP_Team === abbr &&
            p.player_type === 'Farm' &&
            (p.years_simple?.includes('PC') || p.contract_type?.includes('Purchased'))
        ).length;
        return { label: abbr, plates: ['$' + balance], keys: [pcCount + ' PC'], href: teamHref(abbr) };
    });

    grid.innerHTML = scoreboardHTML(cols, { label: 'WizBucks balance by team', cls: 'wb-board' });

    // Tag each column with its team so the team filter can mark it.
    grid.querySelectorAll('.sb-col').forEach((el, i) => {
        const t = sorted[i];
        el.classList.add('balance-card');
        el.dataset.team = t.abbr;
        el.title = t.name;
        el.setAttribute('aria-label', `${t.name}: $${t.balance}, ${cols[i].keys[0]}`);
    });
}

/**
 * Plain-English label for a ledger action. The data carries enum-style
 * values ("contract_purchase", "PAD_optional_rollover").
 */
const WB_ACTION_LABELS = {
    auction_winner: 'Auction win',
    auction_correction: 'Auction correction',
    contract_purchase: 'Contract purchase',
    admin_adjustment: 'Admin adjustment',
    manual_adjustment_refund: 'Refund',
    trade_wizbucks_debit: 'Trade: sent',
    trade_wizbucks_credit: 'Trade: received',
    buyin_purchase: 'Draft buy-in',
    PAD_allotment: 'PAD allotment',
    PAD_spend: 'PAD spend',
    PAD_optional_rollover: 'PAD rollover',
    PAD_finish_reward: 'PAD finish reward',
    KAP_allotment: 'KAP allotment',
    KAP_submission: 'KAP submission',
    KAP_rollover: 'KAP rollover',
    KAP_finish_reward: 'KAP finish reward',
    PC: 'Purchased contract',
    WB: 'WizBucks',
};

function wbActionLabel(action) {
    const raw = String(action || '');
    if (WB_ACTION_LABELS[raw]) return WB_ACTION_LABELS[raw];
    if (!/_/.test(raw)) return raw;
    const words = raw.split('_').filter(Boolean)
        .map(w => (/^(PAD|KAP|WB|PC|DC|BC)$/i.test(w) ? w.toUpperCase() : w.toLowerCase()));
    const text = words.join(' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Fill the action filter from the actions that are actually in the ledger. */
function populateActionFilter() {
    const actionFilter = document.getElementById('actionFilter');
    if (!actionFilter) return;
    const actions = Array.from(new Set(allTransactions.map(t => t.action).filter(Boolean)))
        .map(a => ({ value: a, label: wbActionLabel(a) }))
        .sort((a, b) => a.label.localeCompare(b.label));
    actionFilter.innerHTML = '<option value="">All actions</option>' +
        actions.map(a => `<option value="${fbpEscape(a.value)}">${fbpEscape(a.label)}</option>`).join('');
    actionFilter.value = currentFilters.action || '';
}

/**
 * Setup filter dropdowns
 */
function setupFilters() {
    const managerFilter = document.getElementById('managerFilter');
    
    if (managerFilter) {
        // Populate manager options using abbreviations for compact display
        const teams = Object.keys(FBPHub.data.wizbucks || {})
            .map(name => getTeamAbbreviationFromName(name))
            .sort();
        teams.forEach(teamAbbr => {
            const option = document.createElement('option');
            option.value = teamAbbr;
            option.textContent = teamAbbr;
            managerFilter.appendChild(option);
        });
        
        managerFilter.addEventListener('change', (e) => {
            currentFilters.manager = e.target.value;
            displayCount = LOAD_INCREMENT;
            displayLedger();
            
            // Update balance card selection
            document.querySelectorAll('.balance-card').forEach(card => {
                card.classList.toggle('selected', card.dataset.team === e.target.value);
            });
        });
    }
    
    const actionFilter = document.getElementById('actionFilter');
    if (actionFilter) {
        actionFilter.addEventListener('change', (e) => {
            currentFilters.action = e.target.value;
            displayCount = LOAD_INCREMENT;
            displayLedger();
        });
    }
    
    const clearBtn = document.getElementById('clearFilters');
    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            currentFilters = { manager: '', action: '', search: '' };
            document.getElementById('managerFilter').value = '';
            document.getElementById('actionFilter').value = '';
            document.getElementById('ledgerSearch').value = '';
            document.querySelectorAll('.balance-card').forEach(c => 
                c.classList.remove('selected')
            );
            displayCount = LOAD_INCREMENT;
            displayLedger();
        });
    }
    
    const reverseOrder = document.getElementById('reverseOrder');
    if (reverseOrder) {
        reverseOrder.addEventListener('change', () => {
            displayLedger();
        });
    }
}

/**
 * Setup search
 */
function setupSearch() {
    const searchInput = document.getElementById('ledgerSearch');
    const clearBtn = document.getElementById('clearSearch');
    
    if (!searchInput) return;
    
    const debouncedSearch = debounce((value) => {
        currentFilters.search = value;
        displayCount = LOAD_INCREMENT;
        displayLedger();
    }, 300);
    
    searchInput.addEventListener('input', (e) => {
        const value = e.target.value;
        
        if (clearBtn) {
            clearBtn.style.display = value ? 'flex' : 'none';
        }
        
        debouncedSearch(value);
    });
    
    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            searchInput.value = '';
            currentFilters.search = '';
            clearBtn.style.display = 'none';
            displayCount = LOAD_INCREMENT;
            displayLedger();
        });
    }
}

/**
 * Setup load more
 */
function setupLoadMore() {
    const loadMoreBtn = document.getElementById('loadMoreBtn');
    
    if (!loadMoreBtn) return;
    
    loadMoreBtn.addEventListener('click', () => {
        displayCount += LOAD_INCREMENT;
        displayLedger();
    });
}

/**
 * Setup export
 */
function setupExport() {
    const exportBtn = document.getElementById('exportLedger');
    
    if (!exportBtn) return;
    
    exportBtn.addEventListener('click', () => {
        exportToCSV();
    });
}

/**
 * Display ledger with filters
 */
function displayLedger() {
    const tbody = document.getElementById('ledgerBody');
    const countEl = document.getElementById('transactionCount');
    const loadMoreContainer = document.getElementById('loadMoreContainer');
    
    if (!tbody) return;
    
    // Filter transactions
    let filtered = [...allTransactions];
    
    if (currentFilters.manager) {
        filtered = filtered.filter(t => t.manager === currentFilters.manager);
    }
    
    if (currentFilters.action) {
        filtered = filtered.filter(t => t.action === currentFilters.action);
    }
    
    if (currentFilters.search) {
        const search = currentFilters.search.toLowerCase();
        filtered = filtered.filter(t => [
            t.note,
            t.action,
            wbActionLabel(t.action),
            t.manager,
            (typeof TEAM_NAMES !== 'undefined' && TEAM_NAMES[t.manager]) || '',
            t.related_player?.name || ''
        ].join(' ').toLowerCase().includes(search));
    }
    
    // Sort by date
    const reverseOrder = document.getElementById('reverseOrder');
    const isReversed = reverseOrder?.checked ?? true;
    
    filtered.sort((a, b) => {
        const dateA = new Date(a.date);
        const dateB = new Date(b.date);
        return isReversed ? dateB - dateA : dateA - dateB;
    });
    
    displayedTransactions = filtered;
    
    // Update count
    if (countEl) {
        const showing = Math.min(displayCount, filtered.length);
        countEl.textContent = `Showing ${showing} of ${filtered.length} transactions`;
    }
    
    // Show/hide load more
    if (loadMoreContainer) {
        loadMoreContainer.style.display = filtered.length > displayCount ? 'block' : 'none';
    }
    
    // Display rows
    const toShow = filtered.slice(0, displayCount);
    
    if (toShow.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="5" class="empty-ledger">No transactions match these filters.</td>
            </tr>
        `;
        return;
    }
    
    const rows = toShow.map(t => {
        // One signed amount: money in is a plus, money out a minus.
        let amountHTML = '&mdash;';
        let amountClass = '';
        if (t.credit > 0) { amountHTML = `+$${t.credit}`; amountClass = 'credit-amount'; }
        else if (t.debit > 0) { amountHTML = `&minus;$${t.debit}`; amountClass = 'debit-amount'; }

        let playerHTML = '';
        if (t.related_player && (t.related_player.name || t.related_player.player_name)) {
            playerHTML = `<div class="transaction-player">Player: ${playerLinkHTML(t.related_player)}</div>`;
        }

        return `
            <tr>
                <td class="col-action">
                    <span class="ledger-action">${fbpEscape(wbActionLabel(t.action))}</span>
                    <span class="ledger-date">${fbpEscape(formatDate(t.date))}</span>
                </td>
                <td class="col-manager">${createTeamBadge(t.manager)}</td>
                <td class="col-amount col-num ${amountClass}">${amountHTML}</td>
                <td class="col-balance col-num">$${t.balance}</td>
                <td class="col-note">
                    <span class="transaction-note">${fbpEscape(t.note)}</span>
                    ${playerHTML}
                </td>
            </tr>
        `;
    }).join('');

    tbody.innerHTML = rows;
}

/**
 * Export ledger to CSV
 */
function exportToCSV() {
    const headers = ['Action', 'Note', 'Date', 'Credit', 'Debit', 'Manager', 'Balance'];
    const rows = displayedTransactions.map(t => [
        wbActionLabel(t.action),
        t.note,
        t.date,
        t.credit || 0,
        t.debit || 0,
        t.manager,
        t.balance
    ]);
    
    const csv = [
        headers.join(','),
        ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    ].join('\n');
    
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fbp-wizbucks-ledger-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    
    showToast('Ledger exported to CSV!');
}

// Make function available globally
window.initWizBucksPage = initWizBucksPage;
