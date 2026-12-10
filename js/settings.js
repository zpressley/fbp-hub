/**
 * FBP Hub - Settings Page
 * Team color customization
 */

let currentTeam = null;

// Display metadata for the Website Theme picker. Actual color values live in
// THEME_PALETTES (js/main.js) -- this is just names/descriptions for the UI,
// kept separate so main.js doesn't need to know anything about settings.html.
const THEME_META = [
    { id: 'pennant', name: 'Pennant', desc: '2027 season — cream, cardinal and gold' },
    { id: 'pennant-dark', name: 'Pennant Dark', desc: '2027 season — warm black, cardinal and gold' },
    { id: 'red-gold', name: 'Red & Gold', desc: 'Hub 3.0 throwback — bold red/gold on near-black' },
    { id: 'diamond-dusk', name: 'Diamond Dusk', desc: 'Navy base, copper + sky-blue accents' },
    { id: 'turf-green', name: 'Turf Green', desc: 'Near-black green with a bright lime pop' },
    { id: 'ballpark-cream', name: 'Ballpark Cream', desc: 'Warm parchment, navy + brick-red — the light theme' },
    { id: 'steel-cyan', name: 'Steel & Cyan', desc: 'Graphite black, electric cyan + orange' }
];
let selectedTheme = null; // previewed-but-not-yet-saved theme id

/**
 * Initialize settings page
 */
function initSettings() {
    console.log('⚙️ Initializing settings page...');

    // Check authentication
    if (typeof authManager === 'undefined' || !authManager.isAuthenticated()) {
        document.getElementById('authRequired').style.display = 'flex';
        return;
    }

    currentTeam = authManager.getTeam();

    if (!currentTeam) {
        document.getElementById('authRequired').style.display = 'flex';
        return;
    }

    document.getElementById('settingsContent').style.display = 'block';

    // Team colours, shelf and logo
    loadTeamColors();

    // Website Theme picker
    loadSiteThemeUI();
}

/**
 * Build the Website Theme swatch grid and mark whatever's currently applied
 * (set by FBPHub.loadSiteTheme in js/main.js, which already ran on page load)
 * as selected.
 */
function loadSiteThemeUI() {
    const grid = document.getElementById('themeGrid');
    if (!grid || typeof THEME_PALETTES === 'undefined') return;

    selectedTheme = (typeof FBPHub !== 'undefined' && FBPHub._currentTheme) || DEFAULT_THEME;

    grid.innerHTML = THEME_META.map(meta => {
        const palette = THEME_PALETTES[meta.id]?.legacy;
        if (!palette) return '';
        const swatchColors = [palette.bgPage, palette.panel, palette.accent, palette.accent2];
        return `<button type="button" class="theme-swatch-btn ${meta.id === selectedTheme ? 'selected' : ''}" data-theme-id="${meta.id}" onclick="selectThemeSwatch('${meta.id}')">
            <div class="theme-swatch-preview">${swatchColors.map(c => `<span style="background:${c}"></span>`).join('')}</div>
            <span class="theme-swatch-name">${meta.name}${meta.id === DEFAULT_THEME ? ' <span class="coming-soon">Default</span>' : ''}</span>
            <span class="theme-swatch-desc">${meta.desc}</span>
        </button>`;
    }).join('');
}

/**
 * Preview a theme immediately, sitewide (the settings page itself re-themes
 * live) -- does NOT save anything until "Save Website Theme" is clicked.
 */
function selectThemeSwatch(themeId) {
    if (typeof THEME_PALETTES === 'undefined' || !THEME_PALETTES[themeId]) return;
    selectedTheme = themeId;
    applyTheme(themeId);
    document.querySelectorAll('.theme-swatch-btn').forEach(btn => {
        btn.classList.toggle('selected', btn.dataset.themeId === themeId);
    });
}

/**
 * Save the previewed Website Theme -- requires login (same as Team Colors;
 * the Worker needs the Discord token to resolve X-Manager-Team).
 */
async function saveSiteTheme() {
    if (!selectedTheme || !THEME_PALETTES[selectedTheme]) {
        showToast('Pick a theme first', 'error');
        return;
    }

    const session = (typeof authManager !== 'undefined' && authManager.getSession)
        ? authManager.getSession()
        : null;

    if (!session?.token) {
        showToast('Please log in again to save settings', 'error');
        return;
    }

    try {
        console.log('💾 Saving website theme:', selectedTheme);

        const resp = await fetch(`${AUTH_CONFIG.workerUrl}/api/settings/site-theme`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${session.token}`,
            },
            body: JSON.stringify({ theme: selectedTheme }),
        });

        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            throw new Error(data.detail || data.error || 'Failed to save website theme');
        }

        // Save locally too for instant re-apply on the next page load (hub sync may lag)
        try { localStorage.setItem('fbp_site_theme', selectedTheme); } catch (e) {}

        applyTheme(selectedTheme);
        showToast('Website theme saved!', 'success');

    } catch (err) {
        console.error('Failed saving website theme', err);
        showToast(`Save failed: ${err.message || err}`, 'error');
    }
}

/* ------------------------------------------------------------------
   Team colours: any main colour; second colour and accents from the
   shelf of named minor-league club colours (brand/themes.json).
   ------------------------------------------------------------------ */
const TC_SLOTS = [
    { key: 'secondary', label: 'Second colour', required: true },
    { key: 'accent1', label: 'Accent 1' },
    { key: 'accent2', label: 'Accent 2' },
    { key: 'accent3', label: 'Accent 3' }
];
const tc = { shelf: [], lockBelow: 1.5, primary: '#862633', picks: {}, slot: 'secondary', logo: null, logoChanged: false };

const tcHex = (v) => /^#[0-9A-Fa-f]{6}$/.test(v || '');
const tcShelfItem = (hex) => tc.shelf.find(x => x.hex.toUpperCase() === String(hex || '').toUpperCase());
const tcLocked = (hex) => themeContrast(tc.primary, hex) < tc.lockBelow;
const tcEsc = (v) => (typeof fbpEscape === 'function' ? fbpEscape(v) : String(v));

async function loadTeamColors() {
    const loaded = await FBPHub.loadShelf();
    tc.shelf = loaded.shelf;
    tc.lockBelow = loaded.lockBelow;

    const saved = getTeamColors(currentTeam.abbreviation)
        || FBPHub.data.teamColors?.[currentTeam.abbreviation] || {};
    if (tcHex(saved.primary)) tc.primary = saved.primary.toUpperCase();
    // Colours saved before the shelf existed are not carried over.
    TC_SLOTS.forEach(({ key }) => {
        const item = tcShelfItem(saved[key]);
        tc.picks[key] = item ? item.hex.toUpperCase() : null;
    });
    tc.logo = FBPHub.data.teamLogos?.[currentTeam.abbreviation] || null;

    document.getElementById('primaryColor').value = tc.primary;
    document.getElementById('primaryColorHex').value = tc.primary;
    setupColorInputs();
    setupLogoInput();
    renderTeamColours();
}

function getTeamColors(teamAbbr) {
    try {
        const allColors = JSON.parse(localStorage.getItem('team_colors') || '{}');
        return allColors[teamAbbr] || null;
    } catch (e) {
        return null;
    }
}

function saveTeamColorsToStorage(teamAbbr, colors) {
    let allColors = {};
    try { allColors = JSON.parse(localStorage.getItem('team_colors') || '{}'); } catch (e) {}
    allColors[teamAbbr] = colors;
    localStorage.setItem('team_colors', JSON.stringify(allColors));
}

function setupColorInputs() {
    const picker = document.getElementById('primaryColor');
    const hexInput = document.getElementById('primaryColorHex');
    const set = (value) => {
        tc.primary = value.toUpperCase();
        renderTeamColours();
    };
    picker.addEventListener('input', (e) => {
        hexInput.value = e.target.value.toUpperCase();
        set(e.target.value);
    });
    hexInput.addEventListener('input', (e) => {
        let value = e.target.value.trim();
        if (value && value[0] !== '#') value = '#' + value;
        if (tcHex(value)) {
            picker.value = value;
            set(value);
        }
    });
    hexInput.addEventListener('blur', () => { hexInput.value = tc.primary; });
}

function renderTeamColours() {
    const slotsEl = document.getElementById('tcSlots');
    const shelfEl = document.getElementById('tcShelf');
    if (!slotsEl || !shelfEl) return;

    // Slots
    slotsEl.innerHTML = TC_SLOTS.map(({ key, label }) => {
        const hex = tc.picks[key];
        const item = hex ? tcShelfItem(hex) : null;
        const clash = hex && tcLocked(hex);
        const name = item ? item.colour : (key === 'secondary' ? 'Choose one' : 'None');
        const sw = hex ? `style="background:${hex}"` : '';
        return `<button type="button" role="tab" class="tc-slot${tc.slot === key ? ' is-active' : ''}${clash ? ' is-clash' : ''}"
                    aria-selected="${tc.slot === key}" data-slot="${key}">
                <span class="tc-swatch${hex ? '' : ' is-empty'}" ${sw}></span>
                <span class="tc-slot-text"><span class="tc-slot-label">${label}</span>
                <span class="tc-slot-name">${tcEsc(name)}${clash ? ' (too close)' : ''}</span></span>
            </button>`;
    }).join('');
    slotsEl.querySelectorAll('.tc-slot').forEach(btn => btn.addEventListener('click', () => {
        tc.slot = btn.dataset.slot;
        renderTeamColours();
    }));

    // Shelf for the active slot
    const active = TC_SLOTS.find(x => x.key === tc.slot);
    const current = tc.picks[tc.slot];
    const none = active.required ? '' : `<button type="button" role="option" class="tc-chip${current ? '' : ' is-picked'}"
            aria-selected="${!current}" data-hex="">
            <span class="tc-swatch is-empty"></span>
            <span class="tc-chip-text"><span class="tc-chip-name">None</span><span class="tc-chip-club">Leave this accent out</span></span>
        </button>`;
    shelfEl.innerHTML = none + tc.shelf.map(item => {
        const hex = item.hex.toUpperCase();
        const locked = tcLocked(hex);
        const picked = current === hex;
        return `<button type="button" role="option" class="tc-chip${picked ? ' is-picked' : ''}" aria-selected="${picked}"
                    data-hex="${hex}" title="${tcEsc(item.colour)}, ${tcEsc(item.club)}"
                    aria-label="${tcEsc(item.colour)}, ${tcEsc(item.club)}${locked ? ' (too close to your main colour)' : ''}" ${locked ? 'disabled' : ''}>
                <span class="tc-swatch" style="background:${hex}"></span>
                <span class="tc-chip-text"><span class="tc-chip-name">${tcEsc(item.colour)}</span>
                <span class="tc-chip-club">${locked ? 'Too close to your main colour' : tcEsc(item.club)}</span></span>
            </button>`;
    }).join('');
    shelfEl.querySelectorAll('.tc-chip').forEach(btn => btn.addEventListener('click', () => {
        tc.picks[tc.slot] = btn.dataset.hex || null;
        renderTeamColours();
    }));

    const chosen = current ? tcShelfItem(current) : null;
    document.getElementById('tcHint').textContent = active.label + ': '
        + (chosen ? chosen.colour + ', ' + chosen.club : (active.required ? 'tap a colour to choose' : 'none (optional)'));

    // Save is allowed once the second colour is chosen and nothing clashes
    const problem = tcProblem();
    const save = document.getElementById('tcSave');
    save.disabled = !!problem;
    save.title = problem || '';

    updatePreview();
}

function tcProblem() {
    if (!tc.picks.secondary) return 'Choose a second colour from the shelf';
    const clash = TC_SLOTS.find(({ key }) => tc.picks[key] && tcLocked(tc.picks[key]));
    return clash ? clash.label + ' is too close to your main colour' : '';
}

function updatePreview() {
    const el = document.getElementById('tcPreview');
    if (!el) return;
    const abbr = currentTeam.abbreviation;
    const on = themeTextOn(tc.primary);
    const mark = tcMarkHTML(64);
    const chips = TC_SLOTS.filter(({ key }) => tc.picks[key]).map(({ key }) => {
        const hex = tc.picks[key];
        return `<span class="tc-prev-chip" style="background:${hex};color:${themeTextOn(hex)}">${tcEsc(tcShelfItem(hex).colour)}</span>`;
    }).join('');
    const second = tc.picks.secondary;
    const badgeText = second && themeContrast(tc.primary, second) >= 3 ? second : on;
    el.innerHTML = `
        <div class="tc-prev-banner" style="background:${tc.primary};color:${on}">
            ${mark}
            <div><div class="tc-prev-name">${tcEsc(currentTeam.name)}</div>
            <div class="tc-prev-sub">Front Office</div></div>
        </div>
        <div class="tc-prev-row">
            <span class="team-badge" style="background-color:${tc.primary};color:${badgeText}">${tcEsc(abbr)}</span>
            ${chips || '<span class="tc-prev-none">No shelf colours chosen yet</span>'}
        </div>`;
    const lm = document.getElementById('tcLogoMark');
    if (lm) lm.innerHTML = tcMarkHTML(72);
    const rm = document.getElementById('tcLogoRemove');
    if (rm) rm.hidden = !tc.logo;
}

function tcMarkHTML(px) {
    const abbr = tcEsc(currentTeam.abbreviation);
    const dim = `width:${px}px;height:${px}px;`;
    if (tc.logo) return `<span class="team-mark has-logo" style="${dim}"><img src="${tc.logo}" alt="${abbr} logo"></span>`;
    return `<span class="team-mark" style="${dim}background:${tc.primary};color:${themeTextOn(tc.primary)};font-size:${Math.round(px * 0.3)}px;box-shadow:inset 0 0 0 2px ${themeTextOn(tc.primary)}">${abbr}</span>`;
}

/* Logo: scaled in the browser to a 256px square PNG before it is kept. */
function setupLogoInput() {
    const file = document.getElementById('tcLogoFile');
    const remove = document.getElementById('tcLogoRemove');
    file.addEventListener('change', () => {
        const f = file.files && file.files[0];
        file.value = '';
        if (!f) return;
        if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { showToast('Use a PNG, JPG or WebP image', 'error'); return; }
        if (f.size > 8 * 1024 * 1024) { showToast('That image is over 8 MB', 'error'); return; }
        const url = URL.createObjectURL(f);
        const img = new Image();
        img.onload = () => {
            const size = 256;
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = size;
            const ctx = canvas.getContext('2d');
            // Fit the whole image inside the square, centred.
            const scale = Math.min(size / img.width, size / img.height);
            const w = img.width * scale, h = img.height * scale;
            ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
            URL.revokeObjectURL(url);
            // WebP keeps the file small; browsers that cannot write it return PNG.
            const out = canvas.toDataURL('image/webp', 0.9);
            if (out.length > 380000) { showToast('That logo is too detailed to save. Try a simpler image.', 'error'); return; }
            tc.logo = out;
            tc.logoChanged = true;
            updatePreview();
        };
        img.onerror = () => { URL.revokeObjectURL(url); showToast('That image could not be read', 'error'); };
        img.src = url;
    });
    remove.addEventListener('click', () => {
        tc.logo = null;
        tc.logoChanged = true;
        updatePreview();
    });
}

function saveLogoToStorage(teamAbbr, logo) {
    let all = {};
    try { all = JSON.parse(localStorage.getItem('team_logos') || '{}'); } catch (e) {}
    if (logo) all[teamAbbr] = logo; else delete all[teamAbbr];
    localStorage.setItem('team_logos', JSON.stringify(all));
    if (FBPHub.data.teamLogos) {
        if (logo) FBPHub.data.teamLogos[teamAbbr] = logo; else delete FBPHub.data.teamLogos[teamAbbr];
    }
}

/**
 * Save team colours (and the logo, when it changed)
 */
async function saveTeamColors() {
    const problem = tcProblem();
    if (problem) { showToast(problem, 'error'); return; }

    const colors = {
        primary: tc.primary,
        secondary: tc.picks.secondary,
        accent1: tc.picks.accent1 || null,
        accent2: tc.picks.accent2 || null,
        accent3: tc.picks.accent3 || null
    };

    // Must be logged in (we need the Discord token so the Worker can map → X-Manager-Team)
    const session = (typeof authManager !== 'undefined' && authManager.getSession)
        ? authManager.getSession()
        : null;

    if (!session?.token) {
        showToast('Please log in again to save settings', 'error');
        return;
    }
    const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.token}` };

    try {
        const resp = await fetch(`${AUTH_CONFIG.workerUrl}/api/settings/team-colors`, {
            method: 'POST', headers, body: JSON.stringify(colors),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            throw new Error(data.detail || data.error || 'Failed to save team colours');
        }

        // Save locally too for immediate UX (hub sync may lag)
        saveTeamColorsToStorage(currentTeam.abbreviation, colors);
        applyTeamColorsGlobally(colors);

        // Logo: kept on this device, and sent to the league when the bot accepts it.
        let logoNote = '';
        if (tc.logoChanged) {
            saveLogoToStorage(currentTeam.abbreviation, tc.logo);
            let shared = false;
            try {
                const r = await fetch(`${AUTH_CONFIG.workerUrl}/api/settings/team-logo`, {
                    method: 'POST', headers, body: JSON.stringify({ image: tc.logo }),
                });
                shared = r.ok;
            } catch (e) { shared = false; }
            tc.logoChanged = false;
            if (!shared) logoNote = ' Your logo could not be sent to the league, so it is saved on this device only.';
        }

        showToast('Team colours saved.' + logoNote, 'success');
    } catch (err) {
        console.error('Failed saving team colors', err);
        showToast(`Save failed: ${err.message || err}`, 'error');
    }
}

/**
 * Apply team colors globally using CSS variables
 */
function applyTeamColorsGlobally(colors) {
    const root = document.documentElement;
    
    root.style.setProperty('--team-primary', colors.primary);
    root.style.setProperty('--team-secondary', colors.secondary);
    
    if (colors.accent1) root.style.setProperty('--team-accent-1', colors.accent1);
    if (colors.accent2) root.style.setProperty('--team-accent-2', colors.accent2);
    if (colors.accent3) root.style.setProperty('--team-accent-3', colors.accent3);
}

/**
 * Toast notification
 */
function showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.setAttribute('role', 'status');
    toast.style.cssText = `
        position: fixed;
        bottom: 100px;
        right: 16px;
        left: 16px;
        max-width: 420px;
        margin-left: auto;
        background: var(--surface);
        color: var(--ink);
        border: 2px solid ${type === 'success' ? 'var(--ink)' : 'var(--text-accent)'};
        padding: 14px 16px;
        z-index: 10000;
        font-family: var(--font-body);
        font-weight: 600;
    `;
    toast.textContent = message;
    
    document.body.appendChild(toast);
    
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(400px)';
        toast.style.transition = 'all 0.3s';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

// Expose functions globally
window.initSettings = initSettings;
window.saveTeamColors = saveTeamColors;
window.selectThemeSwatch = selectThemeSwatch;
window.saveSiteTheme = saveSiteTheme;
