/**
 * FBP Hub - Main JavaScript
 * Handles data loading, navigation, and global utilities
 */

// ---------------------------------------------------------------------
// Global client-error reporter
// ---------------------------------------------------------------------
// Ships uncaught JS errors, unhandled promise rejections, and console.error()
// calls to the bot backend (via the Cloudflare Worker) so they show up in
// Railway's log stream instead of only being visible in a manager's own
// browser console. This is intentionally the very first thing in main.js —
// main.js loads before every other page script on every page — so it
// catches as much as possible.
//
// See docs/CLOUDFLARE_WORKER_REFERENCE.md for the Worker route
// (/api/log/client-error -> proxied to the bot) and
// fbp-trade-bot/api_client_log.py for the backend side.
(function () {
    const REPORT_URL = 'https://fbp-auth.zpressley.workers.dev/api/log/client-error';
    const MAX_REPORTS_PER_LOAD = 25; // hard cap so a page stuck in a retry/error loop can't spam the endpoint
    const host = window.location.hostname;
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    let reportCount = 0;

    function currentTeam() {
        try {
            return localStorage.getItem('fbp_team') || (window.FBPHub && window.FBPHub._currentTeam) || null;
        } catch (e) {
            return null;
        }
    }

    function send(payload) {
        if (isLocal || reportCount >= MAX_REPORTS_PER_LOAD) return;
        reportCount++;
        try {
            fetch(REPORT_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                keepalive: true,
            }).catch(() => {}); // reporting an error must never itself throw
        } catch (e) {
            // swallow — a broken error-reporter shouldn't break the page
        }
    }

    function report(kind, message, extra) {
        send(Object.assign(
            {
                kind: kind,
                message: String(message == null ? '(no message)' : message).slice(0, 2000),
                source: window.location.href,
                userAgent: navigator.userAgent,
                team: currentTeam(),
                timestamp: new Date().toISOString(),
            },
            extra || {}
        ));
    }

    window.addEventListener('error', function (event) {
        report('onerror', event.message, {
            lineno: event.lineno,
            colno: event.colno,
            stack: event.error && event.error.stack ? String(event.error.stack).slice(0, 4000) : undefined,
        });
    });

    window.addEventListener('unhandledrejection', function (event) {
        const reason = event.reason;
        const message = reason && reason.message ? reason.message : String(reason);
        report('unhandledrejection', message, {
            stack: reason && reason.stack ? String(reason.stack).slice(0, 4000) : undefined,
        });
    });

    // A lot of this codebase logs failures via console.error(...) instead of
    // throwing (e.g. failed fetches with a .catch()) — those never reach
    // window.onerror at all, so mirror console.error too.
    const originalConsoleError = console.error.bind(console);
    console.error = function (...args) {
        originalConsoleError(...args);
        try {
            const message = args
                .map((a) => {
                    if (a instanceof Error) return a.stack || a.message;
                    if (typeof a === 'string') return a;
                    try {
                        return JSON.stringify(a);
                    } catch (e) {
                        return String(a);
                    }
                })
                .join(' ');
            report('console.error', message);
        } catch (e) {
            // ignore — see comment above
        }
    };
})();

// Global state
const FBPHub = {
    data: {
        players: [],
        standings: null,
        wizbucks: null,
        managers: null,
        teamColors: {}
    },
    config: {
        // Local/static JSON path (used for most data files)
        dataPath: './data/',
        // GitHub raw fallback for data when running on GitHub Pages
        githubRaw: 'https://raw.githubusercontent.com/zpressley/fbp-hub/main/data/',
        // Base URL for dynamic APIs (Cloudflare Worker → bot FastAPI)
        // Used by draft.html and js/draft.js for /api/draft/* endpoints.
        apiBase: 'https://fbp-auth.zpressley.workers.dev'
        // No API key lives in this file. The Worker holds the bot's key and adds it after checking the login.
    },
    cache: {
        lastUpdate: null
    },
    _events: {}
};

// Simple event system so pages can wait for core data load
FBPHub.on = function(eventName, handler) {
    if (!FBPHub._events[eventName]) {
        FBPHub._events[eventName] = [];
    }
    FBPHub._events[eventName].push(handler);
};

FBPHub.emit = function(eventName, payload) {
    const listeners = FBPHub._events[eventName] || [];
    listeners.forEach(fn => {
        try {
            fn(payload);
        } catch (err) {
            console.error(`Error in FBPHub listener for ${eventName}:`, err);
        }
    });
};

// ---------------------------------------------------------------------
// Website Theme
// ---------------------------------------------------------------------
// Predefined palettes (Pennant light/dark for Hub 3.1, plus the five from
// Hub 3.0), covering both CSS variable systems on the site:
// the legacy styles.css tokens (--bg-charcoal, --primary-red, etc. -- every
// page except Team Planner/Team Builder) and the team-planner.css /
// team-builder.css tokens (--bg0-4, --red, --gold, etc). Applied by setting
// custom properties directly on <html>, mirroring the existing
// --team-primary/--team-secondary pattern from Team Colors (js/settings.js
// applyTeamColorsGlobally). Saving a theme requires login (see
// js/settings.js saveSiteTheme + fbp-trade-bot/api_settings.py
// set_site_theme) -- this just handles *applying* whatever's already saved.
// Font stacks per theme family. `label` is the face for abbreviations, tags
// and table headers (new in Hub 3.1); older themes reuse their body face.
const LEGACY_FONTS = {
    hero: "'Montserrat', sans-serif", title: "'Barlow Condensed', sans-serif",
    subhead: "'Barlow Condensed', sans-serif", body: "'Barlow Condensed', sans-serif",
    mono: "'Roboto Mono', monospace", label: "'Barlow Condensed', sans-serif"
};
const PENNANT_FONTS = {
    hero: "'Alfa Slab One', serif", title: "'Alfa Slab One', serif",
    subhead: "'Graduate', serif", body: "'Bitter', serif",
    mono: "'Bitter', serif", label: "'Graduate', serif"
};

const THEME_PALETTES = {
    // Hub 3.1 (2027 season) -- "Pennant", chosen by league vote. `tokens`
    // are the semantic colours the shared components use (see the token
    // block at the top of css/styles.css); `legacy`/`planner` keep older
    // page stylesheets readable until they are migrated.
    'pennant': {
        fonts: PENNANT_FONTS,
        tokens: { page: '#F5EEDC', surface: '#FCF8EC', ink: '#231F1C', muted: '#6B625A', rule: 'rgba(35,31,28,0.18)', hover: 'rgba(35,31,28,0.06)', band: '#862633', onBand: '#F5EEDC', fillAccent: '#FEB200', onFillAccent: '#231F1C', textAccent: '#862633', textAccent2: '#154734', kicker: '#8A6410' },
        legacy: { bgPage: '#F5EEDC', panel: '#FCF8EC', accent: '#862633', accent2: '#154734', text: '#231F1C', muted: '#6B625A', row: '#FCF8EC', rowAlt: '#F7F1E1', highlight: '#F3E3B5', buy: '#4A6A3A', sell: '#A3352B', hold: '#8A6C1A', watch: '#1C3D5A' },
        planner: { bg0: '#F5EEDC', bg1: '#FCF8EC', bg2: '#FFFDF6', bg3: '#F7F1E1', bg4: '#FFFDF6', red: '#862633', gold: '#154734', white: '#231F1C', dim: '#6B625A', highlight: '#F3E3B5', buy: '#4A6A3A', sell: '#A3352B', hold: '#8A6C1A', watch: '#1C3D5A' }
    },
    'pennant-dark': {
        fonts: PENNANT_FONTS,
        tokens: { page: '#211A18', surface: '#2C2320', ink: '#F5EEDC', muted: '#B5A99A', rule: 'rgba(245,238,220,0.16)', hover: 'rgba(245,238,220,0.07)', band: '#862633', onBand: '#F5EEDC', fillAccent: '#FEB200', onFillAccent: '#231F1C', textAccent: '#FEB200', textAccent2: '#6ECEB2', kicker: '#FEB200' },
        legacy: { bgPage: '#211A18', panel: '#2C2320', accent: '#D4606F', accent2: '#FEB200', text: '#F5EEDC', muted: '#B5A99A', row: '#2C2320', rowAlt: '#261E1B', highlight: '#3D3220', buy: '#2F6B3A', sell: '#7A2B2B', hold: '#5C5C1F', watch: '#2B4A6B' },
        planner: { bg0: '#211A18', bg1: '#2C2320', bg2: '#332A26', bg3: '#261E1B', bg4: '#332A26', red: '#D4606F', gold: '#FEB200', white: '#F5EEDC', dim: '#B5A99A', highlight: '#3D3220', buy: '#2F6B3A', sell: '#7A2B2B', hold: '#5C5C1F', watch: '#2B4A6B' }
    },
    // 'red-gold' (Hub 3.0) is now the 2026 throwback below; the old id is an alias.
    // The four palettes that follow are retired from the picker but still
    // apply for any manager who saved one.
    'diamond-dusk': {
        legacy: { bgPage: '#12161F', panel: '#1B2230', accent: '#C97A3D', accent2: '#4FA8D8', text: '#E8ECF1', muted: '#7C8AA0', row: '#1A2029', rowAlt: '#161B23', highlight: '#223327', buy: '#2F6B4A', sell: '#7A3535', hold: '#6B5A2B', watch: '#2B4A6B' },
        planner: { bg0: '#12161F', bg1: '#1A2029', bg2: '#1B2230', bg3: '#161B23', bg4: '#1B2230', red: '#C97A3D', gold: '#4FA8D8', white: '#E8ECF1', dim: '#7C8AA0', highlight: '#223327', buy: '#2F6B4A', sell: '#7A3535', hold: '#6B5A2B', watch: '#2B4A6B' }
    },
    'turf-green': {
        legacy: { bgPage: '#10160F', panel: '#1A2318', accent: '#6FBF3F', accent2: '#D9E86B', text: '#EAF0E6', muted: '#8A9A82', row: '#182014', rowAlt: '#131A10', highlight: '#2A3D1F', buy: '#3D7A2F', sell: '#7A3A2B', hold: '#7A6B1F', watch: '#2B5A5A' },
        planner: { bg0: '#10160F', bg1: '#182014', bg2: '#1A2318', bg3: '#131A10', bg4: '#1A2318', red: '#6FBF3F', gold: '#D9E86B', white: '#EAF0E6', dim: '#8A9A82', highlight: '#2A3D1F', buy: '#3D7A2F', sell: '#7A3A2B', hold: '#7A6B1F', watch: '#2B5A5A' }
    },
    'ballpark-cream': {
        legacy: { bgPage: '#F4ECD8', panel: '#FFFAF0', accent: '#A3352B', accent2: '#1C3D5A', text: '#2B241A', muted: '#7A6F5C', row: '#FBF4E4', rowAlt: '#F4ECD8', highlight: '#D9E4D0', buy: '#4A6A3A', sell: '#A3352B', hold: '#8A6C1A', watch: '#1C3D5A' },
        planner: { bg0: '#F4ECD8', bg1: '#FBF4E4', bg2: '#FFFAF0', bg3: '#F4ECD8', bg4: '#FFFAF0', red: '#A3352B', gold: '#1C3D5A', white: '#2B241A', dim: '#7A6F5C', highlight: '#D9E4D0', buy: '#4A6A3A', sell: '#A3352B', hold: '#8A6C1A', watch: '#1C3D5A' }
    },
    'steel-cyan': {
        legacy: { bgPage: '#0B0F14', panel: '#131A22', accent: '#00B8D9', accent2: '#FF6B35', text: '#D6E4EE', muted: '#5C7285', row: '#101720', rowAlt: '#0C1219', highlight: '#163024', buy: '#1F6B4A', sell: '#8A2B2B', hold: '#6B5A1F', watch: '#1F4A6B' },
        planner: { bg0: '#0B0F14', bg1: '#101720', bg2: '#131A22', bg3: '#0C1219', bg4: '#131A22', red: '#00B8D9', gold: '#FF6B35', white: '#D6E4EE', dim: '#5C7285', highlight: '#163024', buy: '#1F6B4A', sell: '#8A2B2B', hold: '#6B5A1F', watch: '#1F4A6B' }
    }
};
// Default follows the device's light/dark preference until a manager picks.
const DEFAULT_THEME = (typeof window !== 'undefined' && window.matchMedia
    && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'pennant-dark' : 'pennant';

// Pick ink or cream for text on a fill, by WCAG contrast.
function themeTextOn(hex) {
    const lum = (h) => {
        const c = [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16) / 255)
            .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    return ratio(hex, '#16130F') >= ratio(hex, '#F7F3E8') ? '#16130F' : '#F7F3E8';
}
// WCAG contrast ratio between two #RRGGBB colours.
function themeContrast(a, b) {
    const lum = (h) => {
        const c = [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16) / 255)
            .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const la = lum(a), lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
window.themeContrast = themeContrast;
const THEME_STORAGE_KEY = 'fbp_site_theme';
// Everything applyTheme set for the saved theme, replayed by js/theme-boot.js
// in <head> so the next page paints in the right colours and type at once.
const THEME_BOOT_KEY = 'fbp_site_theme_boot';

// ---------------------------------------------------------------------
// Throwback themes
// ---------------------------------------------------------------------
// Every past season's look (brand/themes.json -> throwbacks) as a full site
// theme, each with its own type. A throwback is described by the roles its
// colours play; buildThrowback() derives every other token and checks text
// contrast, so a look is one row here rather than a hand-made palette.
//   colours  the look's real colours, as listed in brand/themes.json
//   roles    page / ink / band / fill are used as given. accent, accent2 and
//            kicker are used as text, so they are nudged toward the ink until
//            they reach 4.5:1 on the page. surface, muted, rule and hover are
//            derived unless given.
//   fonts    family names; stacks and on-demand loading are below.
//   legacy / planner   optional overrides for the two older token systems.
// Ids match brand/themes.json. Keep VALID_THEMES in fbp-trade-bot in step.
// The seasons a look was actually live, where that is not what its id says.
// The ids stay as they are (they are saved in managers' settings and checked
// by the bot). League Hub was dropped when Hub 2.0 arrived, and Hub 2.0 when
// Hub 3.0 arrived, so neither runs into its successor's first season.
const THROWBACK_LIVE_YEARS = {
    '2021-23': [2021, 2022],
    '2023-26': [2023, 2025],
};

/** A look's seasons: { years: [2023, 2024, 2025], label: '2023–25' }. */
function throwbackYears(id) {
    const m = String(id).match(/^(\d{4})(?:-(\d{2}))?(?:-|$)/);
    if (!m) return { years: [], label: String(id) };
    let from = +m[1];
    let to = m[2] ? Math.floor(from / 100) * 100 + +m[2] : from;
    if (THROWBACK_LIVE_YEARS[id]) [from, to] = THROWBACK_LIVE_YEARS[id];
    const years = [];
    for (let y = from; y <= to; y++) years.push(y);
    return { years, label: from === to ? String(from) : `${from}–${String(to).slice(2)}` };
}

const THEME_FONT_STACKS = {
    'Alfa Slab One': "'Alfa Slab One', Rockwell, 'Roboto Slab', Georgia, serif",
    'Ultra': "'Ultra', 'Alfa Slab One', 'Rockwell Extra Bold', Rockwell, Georgia, serif",
    'Pacifico': "'Pacifico', 'Brush Script MT', 'Segoe Script', cursive",
    'Arvo': "'Arvo', Rockwell, 'Roboto Slab', Georgia, serif",
    'Roboto Slab': "'Roboto Slab', Rockwell, Georgia, serif",
    'Montserrat': "'Montserrat', 'Arial Black', 'Helvetica Neue', Arial, sans-serif",
    // Proxima Nova was the original; Figtree stands in where it is not installed.
    'Figtree': "'Proxima Nova', 'Figtree', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    'Verdana': "Verdana, Geneva, 'DejaVu Sans', sans-serif",
    'Acme': "'Acme', 'Trebuchet MS', 'Gill Sans', 'Helvetica Neue', Arial, sans-serif",
    'Barlow Condensed': "'Barlow Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif",
    'Roboto Mono': "'Roboto Mono', Menlo, Consolas, monospace"
};
// Families that css/styles.css does not already import: fetched only while a
// theme that uses them is active. Verdana is a system font.
const THEME_WEBFONTS = {
    'Figtree': 'Figtree:wght@400;600;700',
    'Ultra': 'Ultra',
    'Acme': 'Acme',
    'Arvo': 'Arvo:wght@400;700',
    'Roboto Slab': 'Roboto+Slab:wght@400;600;700',
    // The Hub 3.0 faces, used only by the 2026 throwback and the retired
    // palettes, so Pennant pages no longer download them.
    'Montserrat': 'Montserrat:wght@900',
    'Barlow Condensed': 'Barlow+Condensed:wght@400;600;700;800',
    'Roboto Mono': 'Roboto+Mono:wght@400;700'
};
const LEGACY_FONT_HREF = 'https://fonts.googleapis.com/css2?family=' + THEME_WEBFONTS['Montserrat']
    + '&family=' + THEME_WEBFONTS['Barlow Condensed'] + '&family=' + THEME_WEBFONTS['Roboto Mono'] + '&display=swap';
const THEME_SCRIPT_FACES = ['Pacifico'];

const THROWBACK_THEMES = [
    { id: '2019', name: 'Draft Rankings', colours: ['#434343', '#F3F3F3', '#FF0000', '#FFFF00', '#00FFFF'],
      roles: { page: '#434343', ink: '#F3F3F3', band: '#FF0000', fill: '#FFFF00', accent: '#FFFF00', accent2: '#00FFFF', kicker: '#00FFFF' },
      fonts: { title: 'Alfa Slab One', text: 'Figtree', label: 'Figtree' } },
    { id: '2020', name: 'The Draft', colours: ['#2C1D30', '#4285F4', '#F1592B', '#CEDEF9'],
      roles: { page: '#2C1D30', ink: '#CEDEF9', band: '#4285F4', fill: '#F1592B', accent: '#F1592B', accent2: '#4285F4', kicker: '#F1592B' },
      fonts: { title: 'Ultra', text: 'Verdana', label: 'Verdana' } },
    // The board was blue with cream cells; cream cannot carry text on that
    // blue (2.8:1), so cream is the page and the blue is the band. The ink is
    // not in the look: it is the board blue taken down to a navy.
    { id: '2021', name: 'Official Draft Board', colours: ['#4A86E8', '#4285F4', '#FF6D01', '#F7E4D7'],
      roles: { page: '#F7E4D7', ink: '#14223B', band: '#4285F4', fill: '#FF6D01', accent: '#4A86E8', accent2: '#FF6D01', kicker: '#FF6D01' },
      fonts: { title: 'Alfa Slab One', text: 'Figtree', label: 'Figtree' } },
    { id: '2021-23', name: 'League Hub', colours: ['#002D62', '#D31145', '#79BDE8', '#FFE4CA'],
      roles: { page: '#002D62', ink: '#FFE4CA', band: '#D31145', fill: '#79BDE8', accent: '#79BDE8', accent2: '#D31145', kicker: '#79BDE8' },
      fonts: { title: 'Pacifico', text: 'Acme', label: 'Acme' } },
    // Ink is the pale seafoam lifted halfway to white, so the seafoam itself
    // stays available as an accent.
    { id: '2022', name: 'Draft boards', colours: ['#042C5B', '#045494', '#78C1B8', '#BDE2DA'],
      roles: { page: '#042C5B', ink: '#DEF1ED', band: '#045494', fill: '#78C1B8', accent: '#78C1B8', accent2: '#BDE2DA', kicker: '#78C1B8' },
      fonts: { title: 'Alfa Slab One', text: 'Figtree', label: 'Figtree' } },
    // Green led the 2024 board, but neither the black nor the lime reads as
    // body text on it, so the black is the page and the green is the band.
    // The look has no light colour; the ink is an off-white.
    { id: '2024', name: 'Prospect Draft', colours: ['#017E63', '#252022', '#6CFF00'],
      roles: { page: '#252022', ink: '#F2F5EE', band: '#017E63', fill: '#6CFF00', accent: '#6CFF00', accent2: '#017E63', kicker: '#6CFF00' },
      fonts: { title: 'Pacifico', text: 'Acme', label: 'Acme' } },
    // Two colours only: parchment and charcoal. The fill is a derived tan.
    { id: '2024-hb', name: 'History Book', colours: ['#F3DFC1', '#484747'],
      roles: { page: '#F3DFC1', ink: '#484747', band: '#484747', fill: '#D9C19A', accent: '#484747', accent2: '#484747' },
      fonts: { title: 'Arvo', text: 'Arvo', label: 'Arvo' } },
    // The grey is the secondary text; the ink is an off-white.
    { id: '2023-26', name: 'Hub 2.0', colours: ['#3E3C3D', '#FCB040', '#D64045', '#BDBDBD'],
      roles: { page: '#3E3C3D', ink: '#F4F2EE', muted: '#BDBDBD', band: '#D64045', fill: '#FCB040', accent: '#FCB040', accent2: '#D64045', kicker: '#FCB040' },
      fonts: { title: 'Alfa Slab One', text: 'Roboto Slab', label: 'Roboto Slab' } },
    // Hub 3.0, formerly the "red-gold" theme: same colours, and the id
    // "red-gold" still resolves here (THEME_ALIASES).
    { id: '2026', name: 'Hub 3.0', colours: ['#1C1C1C', '#2B2B2B', '#EF3E42', '#FFB612'],
      roles: { page: '#1C1C1C', surface: '#2B2B2B', ink: '#EEEEEE', muted: '#999999', band: '#EF3E42', fill: '#FFB612', accent: '#EF3E42', accent2: '#FFB612', kicker: '#FFB612' },
      fonts: { title: 'Montserrat', text: 'Barlow Condensed', label: 'Barlow Condensed', mono: 'Roboto Mono' },
      // The values the red-gold theme shipped with, for the older page styles.
      legacy: { accent: '#EF3E42', row: '#262626', rowAlt: '#212121', highlight: '#2F3A2B' },
      planner: { bg1: '#262626', bg2: '#2B2B2B', bg3: '#212121', bg4: '#2B2B2B', red: '#EF3E42', highlight: '#2F3A2B' } }
];
// Older ids that now mean a throwback. A manager who saved one keeps it.
const THEME_ALIASES = { 'red-gold': '2026' };
// What to send the bot for a theme it knows under an older id.
const THEME_SERVER_IDS = { '2026': 'red-gold' };

function themeMix(a, b, t) {
    const ch = (h, i) => parseInt(h.substr(i, 2), 16);
    return '#' + [1, 3, 5].map(i => Math.round(ch(a, i) * (1 - t) + ch(b, i) * t)
        .toString(16).padStart(2, '0')).join('').toUpperCase();
}
function themeRgba(hex, alpha) {
    return `rgba(${[1, 3, 5].map(i => parseInt(hex.substr(i, 2), 16)).join(',')},${alpha})`;
}
/** Move `hex` toward `toward` until it reaches `target` contrast on every background. */
function themeReadable(hex, backgrounds, toward, target) {
    for (let t = 0; t <= 1.0001; t += 0.05) {
        const c = themeMix(hex, toward, Math.min(t, 1));
        if (backgrounds.every(bg => themeContrast(c, bg) >= target)) return c;
    }
    return toward;
}
/** Text colour for a fill: the theme's own ink or page if either reads, else ink/cream. */
function themeOn(fill, candidates) {
    const best = candidates.slice().sort((a, b) => themeContrast(b, fill) - themeContrast(a, fill))[0];
    if (themeContrast(best, fill) >= 4.5) return best;
    const soft = themeTextOn(fill);
    if (themeContrast(soft, fill) >= 4.5) return soft;
    // A mid-tone fill: plain black or white is the most it can carry.
    return themeContrast('#000000', fill) >= themeContrast('#FFFFFF', fill) ? '#000000' : '#FFFFFF';
}

function buildThrowback(def) {
    const R = def.roles;
    const page = R.page, ink = R.ink;
    const dark = themeTextOn(page) !== '#16130F';
    const surface = R.surface || (dark ? themeMix(page, ink, 0.07) : themeMix(page, '#FFFFFF', 0.5));
    const grounds = [page, surface];
    const muted = themeReadable(R.muted || themeMix(ink, page, 0.35), grounds, ink, 4.5);
    const text = (hex) => themeReadable(hex, grounds, ink, 4.5);
    const accent = text(R.accent), accent2 = text(R.accent2 || R.accent);
    const bandText = text(R.band);
    const status = dark
        ? { buy: '#2F6B3A', sell: '#7A2B2B', hold: '#5C5C1F', watch: '#2B4A6B' }
        : { buy: '#4A6A3A', sell: '#A3352B', hold: '#8A6C1A', watch: '#1C3D5A' };
    const rowAlt = themeMix(page, surface, 0.5);
    const highlight = themeMix(surface, R.fill, 0.2);
    const raised = themeMix(surface, dark ? ink : '#FFFFFF', dark ? 0.05 : 0.5);
    // Older page stylesheets use these two both as fills and as text, so they
    // get the text-safe versions.
    const second = accent !== bandText ? accent : accent2;

    const F = def.fonts;
    const stack = (name) => THEME_FONT_STACKS[name] || `'${name}', sans-serif`;
    const script = THEME_SCRIPT_FACES.includes(F.title);
    const families = [F.title, F.text, F.label, F.mono].filter((f, i, all) => f && THEME_WEBFONTS[f] && all.indexOf(f) === i);

    return {
        throwback: true,
        name: def.name,
        colours: def.colours,
        titleFont: F.title,
        textFont: F.text,
        scriptTitle: script,
        fontHref: families.length
            ? `https://fonts.googleapis.com/css2?${families.map(f => 'family=' + THEME_WEBFONTS[f]).join('&')}&display=swap`
            : null,
        fonts: {
            hero: stack(F.title), title: stack(F.title), subhead: stack(F.label), label: stack(F.label),
            body: stack(F.text), mono: stack(F.mono || F.text),
            vintage: script ? stack(F.title) : stack(F.text)
        },
        tokens: {
            page, surface, ink, muted,
            rule: themeRgba(ink, dark ? 0.2 : 0.22), hover: themeRgba(ink, 0.07),
            band: R.band, onBand: themeOn(R.band, [ink, page]),
            fillAccent: R.fill, onFillAccent: themeOn(R.fill, [ink, page]),
            textAccent: accent, textAccent2: accent2, kicker: R.kicker ? text(R.kicker) : muted
        },
        legacy: Object.assign({ bgPage: page, panel: surface, accent: bandText, accent2: second, text: ink, muted, row: surface, rowAlt, highlight }, status, def.legacy),
        planner: Object.assign({ bg0: page, bg1: surface, bg2: raised, bg3: rowAlt, bg4: raised, red: bandText, gold: second, white: ink, dim: muted, highlight }, status, def.planner)
    };
}
THROWBACK_THEMES.forEach((def) => { THEME_PALETTES[def.id] = buildThrowback(def); });
Object.keys(THEME_ALIASES).forEach((old) => { THEME_PALETTES[old] = THEME_PALETTES[THEME_ALIASES[old]]; });

/** The id a theme is known by now ("red-gold" -> "2026"); null if unknown. */
function resolveThemeId(themeId) {
    const id = THEME_ALIASES[themeId] || themeId;
    return THEME_PALETTES[id] ? id : null;
}
window.resolveThemeId = resolveThemeId;

/** Load (or drop) the one stylesheet of web fonts the active theme needs. */
function loadThemeFonts(href) {
    let link = document.getElementById('fbpThemeFonts');
    if (!href) { if (link) link.remove(); return; }
    if (link && link.getAttribute('href') === href) return;
    if (!link) {
        link = document.createElement('link');
        link.id = 'fbpThemeFonts';
        link.rel = 'stylesheet';
        document.head.appendChild(link);
    }
    link.href = href;
}


function applyTheme(themeId) {
    const resolvedId = resolveThemeId(themeId) || DEFAULT_THEME;
    const theme = THEME_PALETTES[resolvedId];
    const root = document.documentElement;
    const vars = {};
    const setVar = (name, value) => { root.style.setProperty(name, value); vars[name] = value; };
    const L = theme.legacy, P = theme.planner;

    // Legacy system (styles.css) -- every page except Team Planner/Builder
    setVar('--bg-page', L.bgPage);
    setVar('--bg-charcoal', L.panel);
    setVar('--row-bg', L.row);
    setVar('--row-alt-bg', L.rowAlt);
    setVar('--highlight-bg', L.highlight);
    setVar('--primary-red', L.accent);
    setVar('--accent-yellow', L.accent2);
    setVar('--text-white', L.text);
    setVar('--text-gray', L.muted);
    setVar('--success', L.buy);
    setVar('--warning', L.hold);
    setVar('--danger', L.sell);
    setVar('--info', L.watch);

    // team-planner.css / team-builder.css system
    setVar('--bg0', P.bg0);
    setVar('--bg1', P.bg1);
    setVar('--bg2', P.bg2);
    setVar('--bg3', P.bg3);
    setVar('--bg4', P.bg4);
    setVar('--red', P.red);
    setVar('--gold', P.gold);
    setVar('--white', P.white);
    setVar('--dim', P.dim);
    setVar('--highlight', P.highlight);
    setVar('--status-buy', P.buy);
    setVar('--status-sell', P.sell);
    setVar('--status-hold', P.hold);
    setVar('--status-watch', P.watch);

    // Semantic tokens for the shared components. Themes that predate Hub 3.1
    // have none of their own, so derive them from the legacy palette.
    const T = theme.tokens || {
        page: L.bgPage, surface: L.panel, ink: L.text, muted: L.muted,
        rule: 'rgba(128,128,128,0.28)', hover: 'rgba(128,128,128,0.12)',
        band: L.accent, onBand: themeTextOn(L.accent),
        fillAccent: L.accent2, onFillAccent: themeTextOn(L.accent2),
        textAccent: L.accent, textAccent2: L.accent2, kicker: L.accent2
    };
    setVar('--page', T.page);
    setVar('--surface', T.surface);
    setVar('--ink', T.ink);
    setVar('--muted', T.muted);
    setVar('--rule', T.rule);
    setVar('--hover', T.hover);
    setVar('--band', T.band);
    setVar('--on-band', T.onBand);
    setVar('--fill-accent', T.fillAccent);
    setVar('--on-fill-accent', T.onFillAccent);
    setVar('--text-accent', T.textAccent);
    setVar('--text-accent2', T.textAccent2);
    setVar('--kicker', T.kicker);

    // Status colours that are safe as TEXT (see the top of css/hub31.css):
    // each is nudged toward the ink until it reaches 4.5:1 on the page, the
    // surface and the highlighted-row colour of whichever theme is active.
    // --success / --danger / --warning above are fills, not text.
    const mode = themeTextOn(T.page) === '#16130F' ? 'light' : 'dark';
    const grounds = [T.page, T.surface, L.highlight].filter(h => /^#[0-9a-f]{6}$/i.test(h || ''));
    const statusText = (light, darkHex) => themeReadable(mode === 'light' ? light : darkHex, grounds, T.ink, 4.5);
    setVar('--ok-text', statusText('#1F6B36', '#7FD08A'));
    setVar('--bad-text', statusText('#A3261E', '#FF9A8F'));
    setVar('--warn-text', statusText('#7A5A0E', '#F0B429'));

    // Browser chrome (phone address bar) wears the theme's band.
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme && /^#[0-9a-f]{6}$/i.test(T.band || '')) metaTheme.setAttribute('content', T.band);

    const F = theme.fonts || LEGACY_FONTS;
    setVar('--font-hero', F.hero);
    setVar('--font-title', F.title);
    setVar('--font-subhead', F.subhead);
    setVar('--font-body', F.body);
    setVar('--font-mono', F.mono);
    setVar('--font-label', F.label);

    setVar('--font-vintage', F.vintage || "'Pacifico', cursive");

    // data-throwback switches on the flat Hub 3.1 shapes for throwbacks and
    // data-title marks a script title face (see the end of css/hub31.css).
    const attrs = {
        'data-theme': resolvedId,
        'data-mode': mode,
        'data-throwback': theme.throwback ? resolvedId : null,
        'data-title': theme.scriptTitle ? 'script' : null
    };
    Object.keys(attrs).forEach((name) => {
        if (attrs[name] == null) root.removeAttribute(name); else root.setAttribute(name, attrs[name]);
    });
    const fontHref = theme.fontHref || (theme.fonts ? null : LEGACY_FONT_HREF);
    loadThemeFonts(fontHref);

    FBPHub._currentTheme = resolvedId;
    FBPHub._themeBoot = { id: resolvedId, vars, attrs, fontHref: fontHref };
    return resolvedId;
}

/**
 * Remember a theme on this device: the id (THEME_STORAGE_KEY) plus the
 * resolved tokens for js/theme-boot.js. Call after applyTheme(themeId).
 */
function rememberTheme(themeId) {
    const id = resolveThemeId(themeId);
    if (!id) return;
    try {
        localStorage.setItem(THEME_STORAGE_KEY, id);
        if (FBPHub._themeBoot && FBPHub._themeBoot.id === id) {
            localStorage.setItem(THEME_BOOT_KEY, JSON.stringify(FBPHub._themeBoot));
        }
    } catch (e) {}
}
/** Apply a theme now and keep it on this device (History's "Wear this look"). */
FBPHub.wearTheme = function (themeId) {
    const id = resolveThemeId(themeId);
    if (!id) return null;
    applyTheme(id);
    rememberTheme(id);
    return id;
};
FBPHub.rememberTheme = rememberTheme;
/** Name, colours and title face of a theme, for pickers. */
FBPHub.themeInfo = function (themeId) {
    const id = resolveThemeId(themeId);
    const t = id && THEME_PALETTES[id];
    if (!t) return null;
    const T = t.tokens;
    return {
        id, throwback: !!t.throwback, name: t.name || id,
        colours: t.colours || (T ? [T.page, T.band, T.fillAccent, T.textAccent2] : [t.legacy.bgPage, t.legacy.panel, t.legacy.accent, t.legacy.accent2]),
        titleFont: t.titleFont || (t.fonts === PENNANT_FONTS ? 'Alfa Slab One' : 'Barlow Condensed'),
        titleStack: (t.fonts || LEGACY_FONTS).title
    };
};

// Instant paint: apply whatever theme localStorage remembers (or the
// default) immediately, at script-execution time -- well before
// DOMContentLoaded, so pages don't sit on the default palette while the
// rest of the page boots.
(function () {
    let saved = null;
    try { saved = localStorage.getItem(THEME_STORAGE_KEY); } catch (e) {}
    applyTheme(saved || DEFAULT_THEME);
    // Refresh what theme-boot.js replays, so a palette change ships with a deploy.
    if (saved && resolveThemeId(saved)) rememberTheme(saved);
})();

/**
 * Reconcile with the git-committed backend value for a logged-in manager
 * (data/site_theme.json, synced from fbp-trade-bot the same way
 * team_colors.json is). Deliberately NOT called at main.js's own top level:
 * auth.js loads after main.js (see each page's closing <script> tags), so
 * `authManager` doesn't exist yet at that point -- this runs from the
 * DOMContentLoaded handler below instead, by which time every earlier
 * <script src> tag (main.js, auth.js, the page's own script) has already
 * run. Only ever narrows/confirms the instant-paint value above; never
 * causes a visible flash back to default.
 */
FBPHub.loadSiteTheme = async function () {
    let team = null;
    try {
        team = (typeof authManager !== 'undefined' && authManager.isAuthenticated?.())
            ? authManager.getTeam?.()?.abbreviation
            : null;
    } catch (e) { team = null; }
    if (!team) return;

    let localTheme = null;
    try { localTheme = localStorage.getItem(THEME_STORAGE_KEY); } catch (e) {}

    // Live settings are the account's own record, so a theme saved on another
    // device follows the manager here.
    const settings = await FBPHub.fetchLiveSettings();
    if (settings && settings.live) {
        const saved = settings.teams?.[team]?.site_theme;
        if (saved && resolveThemeId(saved) && resolveThemeId(saved) !== resolveThemeId(localTheme || '')) {
            applyTheme(saved);
            rememberTheme(saved);
        }
        return;
    }
    if (localTheme) return; // last save already reflected locally; synced copy can only lag behind it

    try {
        const response = await fetch(`${FBPHub.config.dataPath}site_theme.json`, { cache: 'no-store' });
        if (!response.ok) return;
        const synced = await response.json();
        const savedTheme = synced?.[team];
        if (savedTheme && resolveThemeId(savedTheme)) {
            applyTheme(savedTheme);
            rememberTheme(savedTheme);
        }
    } catch (e) {
        console.warn('Site theme: no synced data/site_theme.json yet, using default');
    }
};

/**
 * Initialize the application
 */
document.addEventListener('DOMContentLoaded', async () => {
    console.log('🚀 FBP Hub initializing...');

    // Reconcile the instant-paint theme (localStorage) with the logged-in
    // manager's saved theme, if any -- see FBPHub.loadSiteTheme above.
    FBPHub.loadSiteTheme();

    // Setup navigation
    setupNavigation();

    // Load initial data
    await loadAllData();
    
    // Initialize page-specific functionality
    const pageName = getPageName();
    initializePage(pageName);
    
    console.log('✅ FBP Hub ready');
});

/**
 * Setup navigation for mobile & desktop
 */
function setupNavigation() {
    const navMenu = document.getElementById('navMenu');
    
    if (navMenu) {
        const navToggle = document.getElementById('navToggle');
        const bottomMenuToggle = document.getElementById('bottomMenuToggle');

        const toggleMenu = () => {
            navMenu.classList.toggle('active');
        };

        // The Menu tab (and the old header toggle) say whether the sheet is
        // open. Watching the class keeps them right however it closes.
        const menuToggles = [navToggle, bottomMenuToggle].filter(Boolean);
        const syncMenuState = () => {
            const open = navMenu.classList.contains('active');
            menuToggles.forEach((btn) => {
                btn.setAttribute('aria-expanded', open ? 'true' : 'false');
                btn.classList.toggle('is-open', open);
            });
        };
        menuToggles.forEach((btn) => btn.setAttribute('aria-controls', 'navMenu'));
        syncMenuState();
        new MutationObserver(syncMenuState).observe(navMenu, { attributes: true, attributeFilter: ['class'] });

        // Allow either the legacy header toggle or the bottom nav toggle
        if (navToggle) {
            navToggle.addEventListener('click', toggleMenu);
        }
        if (bottomMenuToggle) {
            bottomMenuToggle.addEventListener('click', toggleMenu);
        }
        
        // Close menu when clicking a link on mobile
        const navLinks = navMenu.querySelectorAll('.nav-link');
        navLinks.forEach(link => {
            link.addEventListener('click', () => {
                if (window.innerWidth < 768) {
                    navMenu.classList.remove('active');
                }
            });
        });
    }
    
    // Setup user menu
    setupUserMenu();
    
    // Setup dropdown menus
    setupDraftDropdown();
    setupFrontOfficeDropdown();
    setupLeagueDropdown();
    setupFooter();
    
    // Highlight active page
    highlightActivePage();

    // Enable scroll-based header behavior
    setupHeaderScrollBehavior();
}

/**
 * Setup user menu dropdown
 */
function setupUserMenu() {
    const userMenu = document.getElementById('userMenu');
    const userMenuToggle = document.getElementById('userMenuToggle');
    const userMenuDropdown = document.getElementById('userMenuDropdown');

    if (!userMenuToggle || !userMenuDropdown) return;

    const loggedIn = typeof authManager !== 'undefined' && authManager.isAuthenticated();

    // Logged out there is nothing to choose from, so the header shows a plain
    // "Log in" link rather than a second "Menu" (the tab bar has the real one).
    if (!loggedIn) {
        if (userMenu) userMenu.innerHTML = '<a class="user-menu-login" href="login.html">Log in</a>';
        return;
    }

    updateUserMenuForAuth();
    wireUserMenu(userMenu);
}

/**
 * The team menu at the top right: a button with a caret that opens a list of
 * the manager's pages. Shared with js/auth.js, which redraws the same menu.
 */
function wireUserMenu(userMenu) {
    if (!userMenu || userMenu.dataset.wired === '1') return;
    const toggle = userMenu.querySelector('.user-menu-toggle');
    const dropdown = userMenu.querySelector('.user-menu-dropdown');
    if (!toggle || !dropdown) return;
    userMenu.dataset.wired = '1';
    if (!dropdown.id) dropdown.id = 'userMenuDropdown';
    toggle.setAttribute('aria-haspopup', 'menu');
    toggle.setAttribute('aria-controls', dropdown.id);

    const setOpen = (open) => {
        dropdown.classList.toggle('active', open);
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        userMenu.classList.toggle('is-open', open);
    };
    setOpen(false);

    toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        setOpen(!dropdown.classList.contains('active'));
    });
    document.addEventListener('click', (e) => {
        if (!userMenu.contains(e.target)) setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && dropdown.classList.contains('active')) { setOpen(false); toggle.focus(); }
    });
}
window.wireUserMenu = wireUserMenu;

/**
 * Update user menu when authenticated
 */
function updateUserMenuForAuth() {
    const userMenuToggle = document.getElementById('userMenuToggle');
    const userMenuDropdown = document.getElementById('userMenuDropdown');
    
    if (!userMenuToggle || !userMenuDropdown) return;
    
    const user = authManager.getUser();
    const team = authManager.getTeam();
    
    if (!user || !team) return;
    
    // Update toggle button: the Discord avatar, or the team mark when the
    // avatar can't load (see swapBrokenAvatar below).
    userMenuToggle.innerHTML = `
        <img src="${authManager.getAvatarUrl(32)}" alt="" class="user-avatar-small" data-team="${fbpEscape(team.abbreviation)}">
        <span class="user-team-abbr">${fbpEscape(team.abbreviation)}</span>
        <i class="fas fa-chevron-down user-menu-caret" aria-hidden="true"></i>
    `;
    userMenuToggle.setAttribute('aria-label', `${team.abbreviation} menu`);
    watchUserAvatar(userMenuToggle);

    // Update dropdown menu (only visible when logged in). Words only.
    userMenuDropdown.innerHTML = `
        <a href="dashboard.html">Front Office</a>
        <a href="rosters.html?team=${team.abbreviation}">My roster</a>
        <a href="team-planner.html?team=${team.abbreviation}">Team planner</a>
        <a href="trade.html">Trade portal</a>
        <a href="draft-board.html">Draft board</a>
        <a href="pad.html">PAD</a>
        <a href="kap.html">KAP</a>
        ${authManager.isAdmin && authManager.isAdmin() ? `<a href="admin.html">Admin</a>` : ''}
        <a href="settings.html">Settings</a>
        <a href="#" id="headerLogout">Log out</a>
    `;

    const headerLogout = document.getElementById('headerLogout');
    if (headerLogout) {
        headerLogout.addEventListener('click', (e) => {
            e.preventDefault();
            authManager.logout();
        });
    }
}

/**
 * The user menu shows the manager's Discord avatar. When that image can't
 * load (blocked host, deleted avatar) it becomes the team mark instead of a
 * broken-image icon. Also covers the copy of the menu that js/auth.js draws.
 */
function swapBrokenAvatar(img) {
    if (!img || !img.classList || !img.classList.contains('user-avatar-small') || !img.parentNode) return;
    let abbr = img.getAttribute('data-team') || '';
    if (!abbr) {
        const label = img.parentNode.querySelector('.user-team-abbr');
        abbr = label ? label.textContent.trim() : '';
    }
    if (!abbr && typeof authManager !== 'undefined' && authManager.getTeam) abbr = authManager.getTeam()?.abbreviation || '';
    if (!abbr || typeof teamLogoHTML !== 'function') { img.style.display = 'none'; return; }
    const holder = document.createElement('span');
    holder.innerHTML = teamLogoHTML(abbr, 28);
    const mark = holder.firstElementChild;
    if (mark) { mark.classList.add('user-mark'); mark.setAttribute('aria-hidden', 'true'); img.replaceWith(mark); }
}
function watchUserAvatar(root) {
    (root || document).querySelectorAll('img.user-avatar-small').forEach((img) => {
        if (img.complete && img.naturalWidth === 0) swapBrokenAvatar(img);
    });
}
document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && t.classList.contains('user-avatar-small')) swapBrokenAvatar(t);
}, true);
window.addEventListener('load', () => watchUserAvatar(document));

/**
 * Setup draft dropdown navigation
 */
function setupDraftDropdown() {
    const dropdownToggle = document.getElementById('draftDropdownToggle');
    const dropdownMenu = document.getElementById('draftDropdownMenu');
    const navMenu = document.getElementById('navMenu');
    
    if (!dropdownToggle || !dropdownMenu) return;
    
    // Toggle dropdown
    dropdownToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        dropdownToggle.classList.toggle('open');
        dropdownMenu.classList.toggle('active');
    });
    
    // Close dropdown when clicking menu items on mobile
    const dropdownItems = dropdownMenu.querySelectorAll('.nav-dropdown-item');
    dropdownItems.forEach(item => {
        item.addEventListener('click', () => {
            if (window.innerWidth < 768 && navMenu) {
                navMenu.classList.remove('active');
            }
        });
    });
}

/**
 * Setup Front Office dropdown navigation
 */
function setupFrontOfficeDropdown() {
    const dropdownToggle = document.getElementById('frontOfficeDropdownToggle');
    const dropdownMenu = document.getElementById('frontOfficeDropdownMenu');
    const navMenu = document.getElementById('navMenu');
    
    if (!dropdownToggle || !dropdownMenu) return;
    
    // Toggle dropdown
    dropdownToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        dropdownToggle.classList.toggle('open');
        dropdownMenu.classList.toggle('active');
    });
    
    // Close dropdown when clicking menu items on mobile
    const dropdownItems = dropdownMenu.querySelectorAll('.nav-dropdown-item');
    dropdownItems.forEach(item => {
        item.addEventListener('click', () => {
            if (window.innerWidth < 768 && navMenu) {
                navMenu.classList.remove('active');
            }
        });
    });
}

/**
 * Setup League dropdown navigation (standings, league office,
 * constitution, calendar, history)
 */
function setupLeagueDropdown() {
    const dropdownToggle = document.getElementById('leagueDropdownToggle');
    const dropdownMenu = document.getElementById('leagueDropdownMenu');
    const navMenu = document.getElementById('navMenu');

    if (!dropdownToggle || !dropdownMenu) return;

    dropdownToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        dropdownToggle.classList.toggle('open');
        dropdownMenu.classList.toggle('active');
    });

    dropdownMenu.querySelectorAll('.nav-dropdown-item').forEach(item => {
        item.addEventListener('click', () => {
            if (window.innerWidth < 768 && navMenu) {
                navMenu.classList.remove('active');
            }
        });
    });
}

/**
 * The footer on every page: the full crest, what the league is, where
 * everything lives, and the XV anniversary mark as a link to the history.
 * Pages ship a one-line <footer class="site-footer">; this fills it in.
 */
function setupFooter() {
    const footer = document.querySelector('.site-footer');
    if (!footer || footer.dataset.built) return;
    footer.dataset.built = '1';
    const groups = [
        ['League', [['standings.html', 'Standings'], ['league-office.html', 'League office'], ['season-dates.html', 'Season calendar'],
                    ['constitution.html', 'Constitution'], ['history.html', 'History and records']]],
        ['Players', [['players.html', 'Players'], ['rosters.html', 'Rosters'], ['transactions.html', 'Transactions'], ['player-log.html', 'Player log']]],
        ['Draft', [['draft.html', 'Draft room'], ['draft-preview.html', 'Draft preview'], ['draft-picks.html', 'Draft picks'], ['draft-board.html', 'Draft board']]],
        ['Front office', [['dashboard.html', 'My team'], ['trade.html', 'Trade portal'], ['auction.html', 'Prospect auction'],
                          ['team-builder.html', 'Team builder'], ['wizbucks.html', 'WizBucks'], ['settings.html', 'Settings']]],
    ];
    footer.innerHTML = `
        <div class="footer-inner">
            <div class="footer-club">
                <a class="footer-crest" href="index.html" aria-label="FBP Hub home"></a>
                <p class="footer-name">Fantasy Baseball Pantheon</p>
                <p class="footer-detail">A twelve-team dynasty league, playing since 2012. The 2027 season is its fifteenth.</p>
                <a class="footer-xv" href="history.html" aria-label="Fifteen years of FBP: league history">XV</a>
            </div>
            <nav class="footer-nav" aria-label="Site map">
                ${groups.map(([title, links]) => `
                    <div class="footer-group">
                        <h2 class="footer-heading">${title}</h2>
                        <ul>${links.map(([href, label]) => `<li><a href="${href}">${label}</a></li>`).join('')}</ul>
                    </div>`).join('')}
            </nav>
        </div>
        <p class="footer-legal">Fantasy Baseball Pantheon &copy; 2012–2026. Not affiliated with Major League Baseball or Yahoo.</p>`;
}

/**
 * Highlight the active navigation link
 */
function highlightActivePage() {
    const currentPage = window.location.pathname.split('/').pop() || 'index.html';
    const navLinks = document.querySelectorAll('.nav-link');
    const draftPages = ['draft.html', 'draft-preview.html', 'draft-picks.html', 'draft-board.html'];
    const frontOfficePages = ['dashboard.html', 'trade.html', 'auction.html', 'team-planner.html', 'wizbucks.html', 'pad.html', 'kap.html'];
    const leaguePages = ['standings.html', 'league-office.html', 'constitution.html', 'season-dates.html', 'history.html'];
    
    // Handle regular nav links
    navLinks.forEach(link => {
        const linkPage = link.getAttribute('href').split('?')[0];
        link.classList.remove('active');
        
        if (linkPage === currentPage || 
            (currentPage === '' && linkPage === 'index.html')) {
            link.classList.add('active');
        }
    });
    
    // Handle all dropdown items
    const dropdownItems = document.querySelectorAll('.nav-dropdown-item');
    dropdownItems.forEach(item => {
        const itemPage = item.getAttribute('href').split('?')[0];
        item.classList.remove('active');
        
        if (itemPage === currentPage) {
            item.classList.add('active');
        }
    });
    
    // Mark Draft dropdown toggle as active if on any draft page
    const draftToggle = document.getElementById('draftDropdownToggle');
    if (draftToggle && draftPages.includes(currentPage)) {
        draftToggle.classList.add('active');
    }
    
    // Mark Front Office dropdown toggle as active if on any front office page
    const foToggle = document.getElementById('frontOfficeDropdownToggle');
    if (foToggle && frontOfficePages.includes(currentPage)) {
        foToggle.classList.add('active');
    }

    const leagueToggle = document.getElementById('leagueDropdownToggle');
    if (leagueToggle && leaguePages.includes(currentPage)) {
        leagueToggle.classList.add('active');
    }

    // Phone tab bar: the same five tabs on every page; light the one we are on.
    document.querySelectorAll('.bottom-nav a.bottom-nav-item').forEach(item => {
        const itemPage = (item.getAttribute('href') || '').split('?')[0];
        const on = itemPage === currentPage
            || (itemPage === 'dashboard.html' && frontOfficePages.includes(currentPage));
        item.classList.toggle('is-active', on);
        if (on) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current');
    });
}

/**
 * Shrink and hide the sticky header on scroll (mobile-first)
 *
 * Uses simple hysteresis so the nav doesn't "bounce" when the user
 * hovers around the hide/show thresholds.
 */
function setupHeaderScrollBehavior() {
    const nav = document.querySelector('.mobile-nav');
    if (!nav) return;

    // Only allow full hide-on-scroll on high-utilization pages (PAD, KAP).
    // Everywhere else, desktop/tablet keeps the header visible while still
    // compacting it a bit after a small scroll.
    const pageName = typeof getPageName === 'function' ? getPageName() : '';
    const allowDesktopHide = pageName === 'pad' || pageName === 'kap';

    let lastScrollY = window.scrollY;
    let ticking = false;
    let isHidden = false;

    function update() {
        const currentY = window.scrollY;
        const diff = currentY - lastScrollY;
        const isDesktopOrTablet = window.innerWidth >= 768;

        // Desktop / tablet behavior on most pages: never fully hide the header.
        if (isDesktopOrTablet && !allowDesktopHide) {
            // HYSTERESIS: Add buffer so nav doesn't flicker at threshold
            // Turn ON compact at >50px, turn OFF only when <10px
            if (currentY > 50) {
                nav.classList.add('nav-compact');
            } else if (currentY < 10) {
                nav.classList.remove('nav-compact');
            }

            if (isHidden) {
                nav.classList.remove('nav-hidden');
                isHidden = false;
            }

            lastScrollY = currentY;
            ticking = false;
            return;
        }

        // Full hide/show behavior (mobile on all pages, and desktop on PAD/KAP).

        // Ignore very small jitter to reduce "bounce" around thresholds
        if (Math.abs(diff) < 4) {
            lastScrollY = currentY;
            ticking = false;
            return;
        }

        // HYSTERESIS: Same buffer for mobile
        if (currentY > 50) {
            nav.classList.add('nav-compact');
        } else if (currentY < 10) {
            nav.classList.remove('nav-compact');
        }

        // Top of page: always show
        if (currentY < 10) {
            if (isHidden) {
                nav.classList.remove('nav-hidden');
                isHidden = false;
            }
            lastScrollY = currentY;
            ticking = false;
            return;
        }

        const SCROLL_DOWN_THRESHOLD = 40; // pixels
        const SCROLL_UP_THRESHOLD = 60;   // pixels
        const HIDE_START_Y = 200;         // don't start hiding until below this

        // Hide when scrolling down beyond threshold
        if (!isHidden && currentY > HIDE_START_Y && diff > SCROLL_DOWN_THRESHOLD) {
            nav.classList.add('nav-hidden');
            isHidden = true;
        }
        // Show when scrolling up enough
        else if (isHidden && diff < -SCROLL_UP_THRESHOLD) {
            nav.classList.remove('nav-hidden');
            isHidden = false;
        }

        lastScrollY = currentY;
        ticking = false;
    }

    window.addEventListener('scroll', () => {
        if (!ticking) {
            window.requestAnimationFrame(update);
            ticking = true;
        }
    });
}

/**
 * Who is on which team, and each team's WizBucks, now live in the league database. The player file
 * (combined_players.json) stopped getting ownership changes at the December 2026 cutover, so this lays the
 * database's answer over it: owner, contract and tier for everyone under contract, nobody else on a team,
 * and the twelve balances. If the route does not answer (league database off, or an older Worker) the
 * files are used as they are.
 */
const LEAGUE_CONTRACT_NAMES = { PC: 'Purchased Contract', DC: 'Development Cont.', BC: 'Blue Chip Contract' };

function leagueContractFields(row) {
    if (row.kind === 'prospect') {
        return { contract_type: LEAGUE_CONTRACT_NAMES[row.prospect_type] || row.prospect_type, years_simple: 'P', status: '[7] P' };
    }
    const tier = String(row.tier || '');
    const order = row.tier_order == null ? '' : `[${row.tier_order}] `;
    return { contract_type: 'Keeper Contract', years_simple: tier.replace('-', ' '), status: `${order}${tier.replace(/[- ]/g, '')}` };
}

async function applyLeagueRosters() {
    let live;
    try {
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
        const res = await fetch(`${FBPHub.config.apiBase}/api/league/public/rosters`, ctrl ? { signal: ctrl.signal } : undefined);
        if (timer) clearTimeout(timer);
        if (!res.ok) return;
        live = await res.json();
    } catch (err) {
        return;
    }
    if (!live || !Array.isArray(live.players) || !Array.isArray(live.balances)) return;

    const owned = new Map(live.players.map((row) => [String(row.upid), row]));
    const seen = new Set();
    FBPHub.data.players.forEach((p) => {
        const row = owned.get(String(p.upid));
        if (row) {
            seen.add(String(p.upid));
            Object.assign(p, { FBP_Team: row.team, manager: row.team_name }, leagueContractFields(row));
        } else if (p.FBP_Team || p.manager) {
            p.FBP_Team = '';                 // on a team in the old file, on none now
            p.manager = null;
            p.contract_type = null;
        }
    });
    live.players.forEach((row) => {          // under contract, but not in the player file (added since)
        if (seen.has(String(row.upid))) return;
        FBPHub.data.players.push({
            upid: String(row.upid), name: row.name, team: row.mlb_team || '', position: row.positions || '',
            mlb_id: row.mlb_id, player_type: row.player_type || (row.kind === 'prospect' ? 'Farm' : 'MLB'),
            FBP_Team: row.team, manager: row.team_name, ...leagueContractFields(row),
        });
    });
    const balances = {};
    live.balances.forEach((b) => { balances[b.team_name] = b.wb; });
    FBPHub.data.wizbucks = balances;
    FBPHub.data.leagueRostersAsOf = live.as_of;
}

/**
 * Load all data files
 */
async function loadAllData() {
    console.log('📥 Loading data...');
    
    try {
        // Load core JSON in parallel
        const [playersData, standingsData, wizbucksData] = await Promise.all([
            loadJSON('combined_players.json'),
            loadJSON('standings.json'),
            loadJSON('wizbucks.json')
        ]);
        
        FBPHub.data.players = playersData || [];
        FBPHub.data.standings = standingsData;
        FBPHub.data.wizbucks = wizbucksData;
        await applyLeagueRosters();
        
        // Load managers config (needed for abbr → name mapping in WB lookups)
        try {
            const mgr = await fetch('./config/managers.json');
            if (mgr.ok) FBPHub.data.managers = await mgr.json();
        } catch { /* non-critical */ }
        
        // Load team color configuration (defaults + any local overrides)
        await FBPHub.loadTeamColors();
        
        FBPHub.cache.lastUpdate = new Date();
        
        console.log(`✅ Loaded ${FBPHub.data.players.length} players`);
        console.log('✅ Loaded standings, WizBucks, and team colors');
        
    } catch (error) {
        console.error('❌ Error loading data:', error);
        showErrorMessage('Failed to load data. Please try refreshing the page.');
    } finally {
        // Notify any listeners that core data load has completed (success or fail)
        if (typeof FBPHub.emit === 'function') {
            FBPHub.emit('ready');
        }
    }
}

/**
 * Load JSON file from data directory
 */
async function loadJSON(filename) {
    try {
        // Try local path first
        let response = await fetch(`${FBPHub.config.dataPath}${filename}`);
        
        // If local fails, try GitHub raw (for GitHub Pages deployment)
        if (!response.ok) {
            response = await fetch(`${FBPHub.config.githubRaw}${filename}`);
        }
        
        if (!response.ok) {
            throw new Error(`Failed to load ${filename}: ${response.status}`);
        }
        
        return await response.json();
        
    } catch (error) {
        console.error(`Error loading ${filename}:`, error);
        return null;
    }
}

/**
 * Get current page name without extension
 */
function getPageName() {
    const path = window.location.pathname;
    const page = path.split('/').pop();
    return page.replace('.html', '') || 'index';
}

/**
 * Initialize page-specific functionality
 */
function initializePage(pageName) {
    switch(pageName) {
        case 'index':
            if (typeof initHomepage === 'function') {
                initHomepage();
            }
            break;
        case 'players':
            if (typeof initPlayersPage === 'function') {
                initPlayersPage();
            }
            break;
        case 'rosters':
            if (typeof initRostersPage === 'function') {
                initRostersPage();
            }
            break;
        case 'wizbucks':  // ADD THIS!
            if (typeof initWizBucksPage === 'function') {
                initWizBucksPage();
            }
            break;
        case 'trade':
            if (typeof initTradePage === 'function') {
                initTradePage();
            }
            break;
        case 'dashboard':
            if (typeof initDashboard === 'function') {
                initDashboard();
            }
            break;
        case 'salaries':
            if (typeof initSalariesPage === 'function') {
                initSalariesPage();
            }
            break;
        case 'draft-picks':
            if (typeof initDraftPicksPage === 'function') {
                initDraftPicksPage();
            }
            break; 
        case 'season-dates':
            if (typeof initSeasonDatesPage === 'function') {
                initSeasonDatesPage();
            }
            break;
        case 'player-log':
            if (typeof initPlayerLogPage === 'function') {
                initPlayerLogPage();
            }
            break;
        case 'auction':
            if (typeof initAuctionPage === 'function') {
                initAuctionPage();
            }
            break;     
        case 'admin':
            if (typeof initAdminPortal === 'function') {
                initAdminPortal();
            }
            break;
        case 'settings':
            if (typeof initSettings === 'function') {
                initSettings();
            }
            break;
        case 'pad':
            if (typeof initPADPage === 'function') {
                initPADPage();
            }
            break;
        case 'kap':
            if (typeof initKAPPage === 'function') {
                initKAPPage();
            }
            break;
        case 'team-planner':
            if (typeof initTeamPlannerPage === 'function') {
                initTeamPlannerPage();
            }
            break;
        case 'player-profile':
            if (typeof initPlayerProfile === 'function') {
                initPlayerProfile();
            }
            break;
        case 'draft':
            if (typeof initDraft === 'function') {
                initDraft();
            }
            break;
        case 'draft-board':
            if (typeof initDraftBoard === 'function') {
                initDraftBoard();
            }
            break;
        default:
            console.log(`No specific initialization for ${pageName}`);
    }
}

/**
 * Display error message to user
 */
function showErrorMessage(message) {
    const container = document.querySelector('.container');
    if (!container) return;
    
    const errorDiv = document.createElement('div');
    errorDiv.className = 'error-banner';
    errorDiv.innerHTML = `
        <div class="error-content">
            <i class="fas fa-exclamation-triangle"></i>
            <p>${message}</p>
        </div>
    `;
    
    container.insertBefore(errorDiv, container.firstChild);
}

/**
 * Format date for display
 */
function formatDate(dateString) {
    if (!dateString) return 'Unknown';
    
    const date = new Date(dateString);
    return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    }).format(date);
}

/**
 * Format relative time (e.g., "2 days ago")
 */
function formatRelativeTime(dateString) {
    if (!dateString) return 'Unknown';
    
    const date = new Date(dateString);
    const now = new Date();
    const diffInSeconds = Math.floor((now - date) / 1000);
    
    if (diffInSeconds < 60) return 'Just now';
    if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)} minutes ago`;
    if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)} hours ago`;
    if (diffInSeconds < 604800) return `${Math.floor(diffInSeconds / 86400)} days ago`;
    
    return formatDate(dateString);
}

/**
 * Load team colors from data/team_colors.json + localStorage overrides
 */
/**
 * Live team settings from the bot (Postgres): every team's colours, website
 * theme and logo version. One request per page, shared by the colour loader
 * and the theme loader. When the bot cannot answer (settings not switched
 * on yet, or it is down) the last good copy kept on this device is used,
 * and failing that the callers fall back to the synced JSON files.
 * Resolves to { teams, live } or null.
 */
const LIVE_SETTINGS_KEY = 'fbp_team_settings_live';
FBPHub.fetchLiveSettings = function() {
    if (FBPHub._liveSettings) return FBPHub._liveSettings;
    FBPHub._liveSettings = (async () => {
        const base = FBPHub.config.apiBase;
        if (base) {
            const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), 3000) : null;
            try {
                const r = await fetch(`${base}/api/settings/teams`, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
                if (r.ok) {
                    const teams = await r.json();
                    if (teams && typeof teams === 'object' && !Array.isArray(teams)) {
                        try { localStorage.setItem(LIVE_SETTINGS_KEY, JSON.stringify({ at: Date.now(), teams })); } catch (e) {}
                        return { teams, live: true };
                    }
                }
            } catch (e) { /* bot unreachable: use the last good copy */ }
            finally { if (timer) clearTimeout(timer); }
        }
        try {
            const kept = JSON.parse(localStorage.getItem(LIVE_SETTINGS_KEY) || 'null');
            if (kept && kept.teams) return { teams: kept.teams, live: false };
        } catch (e) {}
        return null;
    })();
    return FBPHub._liveSettings;
};

/** Where a team's logo is served from, for a given logo version. */
function teamLogoURL(teamAbbr, version) {
    return `${FBPHub.config.apiBase}/api/settings/team-logo/${encodeURIComponent(teamAbbr)}?v=${encodeURIComponent(version)}`;
}
window.teamLogoURL = teamLogoURL;

/**
 * Load team colours and logos. Live settings from the bot win; without them,
 * data/team_colors.json + content/data team logos + this device's own saves.
 */
FBPHub.loadTeamColors = async function() {
    const settings = await FBPHub.fetchLiveSettings();
    if (settings) {
        const colors = {}, logos = {};
        for (const [abbr, t] of Object.entries(settings.teams)) {
            if (!t) continue;
            if (t.primary) colors[abbr] = { primary: t.primary, secondary: t.secondary, accent1: t.accent1, accent2: t.accent2, accent3: t.accent3 };
            if (t.logo_version) logos[abbr] = teamLogoURL(abbr, t.logo_version);
        }
        // Hand-added logos still count for teams the database has none for.
        try {
            const r = await fetch('content/team-logos.json');
            if (r.ok) for (const [abbr, src] of Object.entries(await r.json())) if (!logos[abbr]) logos[abbr] = src;
        } catch (e) { /* none */ }
        FBPHub.data.teamColors = colors;
        FBPHub.data.teamLogos = logos;
        FBPHub.data.teamSettingsLive = settings.live;
        return;
    }

    let jsonColors = {};
    try {
        const response = await fetch(`${FBPHub.config.dataPath}team_colors.json`);
        if (response.ok) {
            jsonColors = await response.json();
        }
    } catch (e) {
        console.warn('No team_colors.json found, continuing with local overrides only');
    }

    let localOverrides = {};
    try {
        localOverrides = JSON.parse(localStorage.getItem('team_colors') || '{}');
    } catch (e) {
        localOverrides = {};
    }

    const merged = { ...jsonColors };
    for (const [team, colors] of Object.entries(localOverrides)) {
        merged[team] = { ...(merged[team] || {}), ...colors };
    }

    FBPHub.data.teamColors = merged;

    // Team logos: content/team-logos.json (hand-added), data/team_logos.json
    // (uploaded through the bot) + this device's uploads.
    let logos = {};
    for (const src of ['content/team-logos.json', `${FBPHub.config.dataPath}team_logos.json`]) {
        try {
            const r = await fetch(src);
            if (r.ok) Object.assign(logos, await r.json());
        } catch (e) { /* no logos yet */ }
    }
    try {
        Object.assign(logos, JSON.parse(localStorage.getItem('team_logos') || '{}'));
    } catch (e) { /* ignore */ }
    FBPHub.data.teamLogos = logos || {};
};

/** The colour shelf (named minor-league club colours) from brand/themes.json. */
FBPHub.loadShelf = function() {
    if (!FBPHub._shelf) {
        FBPHub._shelf = fetch('brand/themes.json')
            .then(r => (r.ok ? r.json() : {}))
            .then(d => ({ shelf: d.shelf || [], lockBelow: (d.teamColours || {}).lockBelowContrast || 1.5 }))
            .catch(() => ({ shelf: [], lockBelow: 1.5 }));
    }
    return FBPHub._shelf;
};

/**
 * Has this team chosen its colours under the 2027 rules? True when its
 * second colour is on the shelf. Needs the shelf from FBPHub.loadShelf().
 */
FBPHub.teamColoursCurrent = function(teamAbbr, shelf) {
    const c = FBPHub.data.teamColors?.[teamAbbr];
    if (!c || !c.secondary) return false;
    const on = new Set((shelf || []).map(x => String(x.hex).toUpperCase()));
    return on.has(String(c.secondary).toUpperCase());
};

/**
 * A team's mark: its logo in a circle, or a plain circle in its main
 * colour carrying the abbreviation when it has no logo.
 */
function teamLogoHTML(teamAbbr, size) {
    const px = size || 48;
    const abbr = fbpEscape(teamAbbr || '');
    const logo = FBPHub.data.teamLogos?.[teamAbbr];
    const dim = `width:${px}px;height:${px}px;`;
    const served = typeof logo === 'string' && logo.startsWith(`${FBPHub.config.apiBase}/api/settings/team-logo/`)
        && /^[A-Za-z0-9:\/._?=%+-]+$/.test(logo);
    if (logo && (served || /^(data:image\/(png|jpeg|webp);base64,|content\/logos\/)[A-Za-z0-9+\/=._-]+$/.test(logo))) {
        return `<span class="team-mark has-logo" style="${dim}"><img src="${logo}" alt="${abbr} logo"></span>`;
    }
    const primary = FBPHub.data.teamColors?.[teamAbbr]?.primary;
    const ok = primary && /^#[0-9a-f]{6}$/i.test(primary);
    const fill = ok ? primary : getTeamColor(teamAbbr);
    return `<span class="team-mark" style="${dim}background:${fill};color:${teamChipColours(teamAbbr).text};font-size:${Math.round(px * 0.3)}px">${abbr}</span>`;
}
window.teamLogoHTML = teamLogoHTML;

/**
 * The league's signature: the hand-operated scoreboard. Numbers that matter
 * (records, scores, WizBucks) hang in slots, one plate per figure.
 *   slotHTML('165')                      -> one plate
 *   scoreboardHTML([{label:'Season', plates:['165','234','21'], keys:['W','L','T']}, ...])
 */
function slotHTML(value, cls) {
    return `<span class="slot${cls ? ' ' + cls : ''}">${fbpEscape(value == null || value === '' ? '–' : value)}</span>`;
}
function scoreboardHTML(cols, opts) {
    const o = opts || {};
    const body = cols.map((c) => {
        const plates = (c.plates || []).map((v, i) =>
            `<span class="sb-plate">${slotHTML(v)}${c.keys && c.keys[i] ? `<span class="sb-key">${fbpEscape(c.keys[i])}</span>` : ''}</span>`).join('');
        const inner = `<span class="sb-label">${fbpEscape(c.label)}</span><span class="sb-plates">${plates}</span>`;
        return c.href ? `<a class="sb-col" href="${fbpEscape(c.href)}">${inner}</a>` : `<span class="sb-col">${inner}</span>`;
    }).join('');
    return `<div class="scoreboard${o.cls ? ' ' + o.cls : ''}"${o.label ? ` role="group" aria-label="${fbpEscape(o.label)}"` : ''}>${body}</div>`;
}
/** "165-234-21" -> ['165','234','21'] */
function recordPlates(rec) {
    const parts = String(rec || '').split('-').map((x) => x.trim()).filter(Boolean);
    return parts.length ? parts : ['–'];
}
window.slotHTML = slotHTML;
window.scoreboardHTML = scoreboardHTML;
window.recordPlates = recordPlates;

/**
 * Get fallback team color when no custom colors are configured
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
 * Create team badge HTML (uses team_colors when available)
 *
 * Design: solid primary background, secondary text color, no outline.
 * Font styling is provided by the global .team-badge class so badges
 * match the FBP HUB 3.0 title treatment.
 */
function fbpEscape(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Link to a team's page (its roster, in its colours). */
function teamHref(teamAbbr) {
    return `rosters.html?team=${encodeURIComponent(teamAbbr || '')}`;
}

/** True when the abbreviation is one of the league's teams. */
function isLeagueTeam(teamAbbr) {
    if (!teamAbbr) return false;
    if (typeof TEAM_NAMES !== 'undefined' && TEAM_NAMES[teamAbbr]) return true;
    return !!FBPHub.data.teamColors?.[teamAbbr];
}

/** Team abbreviation as a plain text link (no badge). */
function teamLinkHTML(teamAbbr, label) {
    const text = fbpEscape(label || teamAbbr || '');
    if (!isLeagueTeam(teamAbbr)) return text;
    return `<a class="team-link" href="${teamHref(teamAbbr)}">${text}</a>`;
}

let _fbpNameIndex = null;
let _fbpNameIndexCount = 0;
function fbpPlayerByName(name) {
    const players = FBPHub.data.players;
    if (!Array.isArray(players) || !players.length) return null;
    if (!_fbpNameIndex || _fbpNameIndexCount !== players.length) {
        const idx = new Map();
        players.forEach(p => {
            const key = String(p.name || '').trim().toLowerCase();
            if (!key) return;
            // Names shared by two players are ambiguous: link by name instead.
            idx.set(key, idx.has(key) ? null : p);
        });
        _fbpNameIndexCount = players.length;
        _fbpNameIndex = idx;
    }
    return _fbpNameIndex.get(String(name || '').trim().toLowerCase()) || null;
}

/** Link to a player's page. Accepts a player record or just a name. */
function playerHref(playerOrName) {
    let upid = '', name = '';
    if (playerOrName && typeof playerOrName === 'object') {
        upid = playerOrName.upid || '';
        name = playerOrName.name || playerOrName.player_name || '';
    } else {
        name = String(playerOrName || '');
    }
    if (!upid && name) upid = fbpPlayerByName(name)?.upid || '';
    if (upid) return `player-profile.html?upid=${encodeURIComponent(upid)}`;
    if (name) return `player-profile.html?name=${encodeURIComponent(name)}`;
    return '';
}

/** Player name as a link to the player page. */
function playerLinkHTML(playerOrName, className) {
    const name = (playerOrName && typeof playerOrName === 'object')
        ? (playerOrName.name || playerOrName.player_name || '')
        : String(playerOrName || '');
    const href = playerHref(playerOrName);
    if (!href) return fbpEscape(name);
    const cls = 'player-link' + (className ? ' ' + className : '');
    return `<a class="${cls}" href="${href}">${fbpEscape(name)}</a>`;
}

window.teamHref = teamHref;
window.teamLinkHTML = teamLinkHTML;
window.playerHref = playerHref;
window.playerLinkHTML = playerLinkHTML;

/**
 * A team chip's colours: the team's main colour as the fill and a label
 * that always reads on it (4.5:1 or better). The team's second colour is
 * the label only when it reaches 4.5:1 on the fill; otherwise ink or cream,
 * and on a mid-tone that carries neither, plain black or white.
 */
function teamChipColours(teamAbbr) {
    const hexOk = (h) => /^#[0-9a-f]{6}$/i.test(h || '');
    const colors = FBPHub.data.teamColors?.[teamAbbr];
    const fill = (colors && hexOk(colors.primary)) ? colors.primary : getTeamColor(teamAbbr);
    let text = (colors && hexOk(colors.primary) && hexOk(colors.secondary)) ? colors.secondary : null;
    if (!text || themeContrast(fill, text) < 4.5) text = themeTextOn(fill);
    if (themeContrast(fill, text) < 4.5) {
        text = themeContrast('#000000', fill) >= themeContrast('#FFFFFF', fill) ? '#000000' : '#FFFFFF';
    }
    return { fill, text };
}
/** Inline style for a team chip: "background-color: #...; color: #...;" */
function teamChipStyle(teamAbbr) {
    const c = teamChipColours(teamAbbr);
    return `background-color: ${c.fill}; color: ${c.text};`;
}
window.teamChipColours = teamChipColours;
window.teamChipStyle = teamChipStyle;

function createTeamBadge(teamAbbr, options) {
    if (!teamAbbr) return '';
    const linked = !(options && options.link === false) && isLeagueTeam(teamAbbr);
    const open = linked ? `a href="${teamHref(teamAbbr)}"` : 'span';
    const close = linked ? 'a' : 'span';
    return `<${open} class="team-badge" style="${teamChipStyle(teamAbbr)}">${teamAbbr}</${close}>`;
}

/**
 * Create position badge HTML
 */
function createPositionBadge(position) {
    const positionTypes = {
        'C': 'catcher',
        '1B': 'infield',
        '2B': 'infield',
        '3B': 'infield',
        'SS': 'infield',
        'LF': 'outfield',
        'CF': 'outfield',
        'RF': 'outfield',
        'OF': 'outfield',
        'DH': 'dh',
        'SP': 'pitcher',
        'RP': 'pitcher',
        'P': 'pitcher'
    };
    
    const type = positionTypes[position] || 'default';
    return `<span class="position-badge ${type}">${position}</span>`;
}

/**
 * Create contract badge HTML
 */
function createContractBadge(contract) {
    const contractTypes = {
        'FC': { label: 'Farm', class: 'farm' },
        'PC': { label: 'Purchased', class: 'purchased' },
        'DC': { label: 'Development', class: 'development' },
        'TC': { label: 'Tender', class: 'tender' },
        'VC': { label: 'Vested', class: 'vested' },
        'R': { label: 'Rookie', class: 'rookie' }
    };
    
    // Extract contract type from string like "FC(2)" or "VC-1"
    const match = contract.match(/^([A-Z]+)/);
    const type = match ? match[1] : 'Unknown';
    const info = contractTypes[type] || { label: contract, class: 'default' };
    
    return `<span class="contract-badge ${info.class}" title="${contract}">${info.label}</span>`;
}

/**
 * Build an MLB Stats headshot image URL for a player, sized to the given
 * pixel width. Backed by MLB's public photo CDN (img.mlbstatic.com), keyed
 * off mlb_id. The `d_...` default-image param means Cloudinary itself falls
 * back to a generic silhouette for players with no photo on file, so this
 * only returns null when we don't even have an mlb_id to try.
 */
function getPlayerPhotoUrl(player, size = 120) {
    const mlbId = player && player.mlb_id;
    if (!mlbId) return null;
    return `https://img.mlbstatic.com/mlb-photos/image/upload/w_${size},q_auto:best,d_people:generic:headshot:67:current.png/v1/people/${mlbId}/headshot/67/current`;
}

// Local silhouette shown when a player has no mlb_id at all, or their
// headshot image fails to load for some other reason.
const PLAYER_PHOTO_FALLBACK = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
    '<rect width="100" height="100" fill="#2a2a2a"/>' +
    '<circle cx="50" cy="38" r="18" fill="#5a5a5a"/>' +
    '<path d="M50 62c-22 0-34 12-34 30v8h68v-8c0-18-12-30-34-30z" fill="#5a5a5a"/>' +
    '</svg>'
);

/**
 * onerror handler for player headshot <img> tags — swaps to the local
 * silhouette so a bad/missing photo never shows a broken-image icon.
 */
function handlePlayerPhotoError(imgEl) {
    if (!imgEl) return;
    imgEl.onerror = null;
    imgEl.src = PLAYER_PHOTO_FALLBACK;
}

/**
 * Render a ready-to-use <img> avatar for a player. Always returns an <img>
 * (falling back to the local silhouette when there's no mlb_id) so callers
 * can drop it into cards, table cells, or list rows with no extra markup.
 *
 * @param {Object} player - a combined_players record (needs mlb_id)
 * @param {number} size - display size in px (a 2x image is requested for retina)
 * @param {string} extraClass - additional CSS class(es) to add
 */
function createPlayerAvatarHTML(player, size = 40, extraClass = '') {
    const name = (player && player.name) || 'Player';
    const safeName = name.replace(/"/g, '&quot;');
    const url = getPlayerPhotoUrl(player, Math.max(size * 2, 60)) || PLAYER_PHOTO_FALLBACK;
    return `<img src="${url}" alt="${safeName}" title="${safeName}" loading="lazy" class="player-avatar ${extraClass}" style="width:${size}px;height:${size}px;" onerror="handlePlayerPhotoError(this)">`;
}

/**
 * Normalize a raw position string into an array of uppercase tokens.
 *
 * Example: "1B,3B" → ["1B", "3B"]
 */
function getPositionTokens(positionStr) {
    if (!positionStr) return [];
    return positionStr
        .split(',')
        .map(p => p.trim().toUpperCase())
        .filter(Boolean);
}

/**
 * Determine whether a player's position string matches a canonical
 * position filter code.
 *
 * Canonical filters we support across the site:
 *   C, 1B, 2B, SS, 3B, CF, OF, DH, SP, RP, P
 *
 * Pitcher rules:
 * - SP: token list contains "SP"
 * - RP: token list contains "RP"
 * - P: generic/unspecified pitchers only:
 *      - explicit "P", OR
 *      - RHP/LHP *without* SP or RP (prospect-style roles)
 */
function positionMatchesFilter(positionStr, filterCode) {
    if (!filterCode) return true;
    const tokens = getPositionTokens(positionStr);
    if (!tokens.length) return false;

    const has = (code) => tokens.includes(code);
    const hasAny = (codes) => codes.some(c => tokens.includes(c));

    const hasSP = has('SP');
    const hasRP = has('RP');
    const hasP = has('P');
    const hasHanded = has('RHP') || has('LHP');

    switch (filterCode) {
        case 'C':
            return has('C');
        case '1B':
            return has('1B');
        case '2B':
            return has('2B');
        case 'SS':
            return has('SS');
        case '3B':
            return has('3B');
        case 'CF':
            return has('CF');
        case 'OF':
            // Treat LF/CF/RF as OF for filtering purposes.
            return hasAny(['OF', 'LF', 'CF', 'RF']);
        case 'DH':
            return has('DH');
        case 'SP':
            return hasSP;
        case 'RP':
            return hasRP;
        case 'P':
            // Generic pitchers: explicit P, or handed-only (RHP/LHP)
            // that are not already classified as SP or RP.
            if (hasP) return true;
            if (hasHanded && !hasSP && !hasRP) return true;
            return false;
        default:
            return has(filterCode.toUpperCase());
    }
}

/**
 * Filter players by criteria
 */
function filterPlayers(criteria) {
    let filtered = [...FBPHub.data.players];
    
    // Filter by player type
    if (criteria.playerType) {
        filtered = filtered.filter(p => p.player_type === criteria.playerType);
    }
    
    // Filter by position (using canonical filter codes)
    if (criteria.position) {
        filtered = filtered.filter(p => positionMatchesFilter(p.position, criteria.position));
    }
    
    // Filter by team
    if (criteria.team) {
        filtered = filtered.filter(p => p.team === criteria.team);
    }
    
    // Filter by contract (combines years_simple status prefix and contract_type)
    if (criteria.contract) {
        const CONTRACT_TYPE_MAP = {
            'PC': 'Purchased Contract',
            'BC': 'Blue Chip Contract',
            'DC': 'Development Cont.',
            'KC': 'Keeper Contract'
        };
        const code = criteria.contract;
        if (CONTRACT_TYPE_MAP[code]) {
            // Match against contract_type field
            filtered = filtered.filter(p => p.contract_type === CONTRACT_TYPE_MAP[code]);
        } else {
            // Match against years_simple prefix (TC, VC, FC, P)
            filtered = filtered.filter(p => {
                if (!p.years_simple) return false;
                const ys = p.years_simple.toUpperCase();
                if (code === 'P') return ys === 'P';
                return ys.startsWith(code);
            });
        }
    }

    // Filter by FBP team (abbreviation)
    if (criteria.manager) {
        filtered = filtered.filter(p => p.FBP_Team === criteria.manager);
    }
    
    // Search by name
    if (criteria.search) {
        const searchLower = criteria.search.toLowerCase();
        filtered = filtered.filter(p => 
            p.name.toLowerCase().includes(searchLower)
        );
    }
    
    return filtered;
}

/**
 * Get unique values from player data
 */
function getUniqueValues(field) {
    const values = new Set();
    FBPHub.data.players.forEach(player => {
        if (player[field]) {
            values.add(player[field]);
        }
    });
    return Array.from(values).sort();
}

/**
 * Debounce function for search inputs
 */
function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

/**
 * Copy text to clipboard
 */
async function copyToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
        showToast('Copied to clipboard!');
    } catch (err) {
        console.error('Failed to copy:', err);
    }
}

/**
 * Show toast notification
 */
function showToast(message, duration = 3000) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    
    document.body.appendChild(toast);
    
    setTimeout(() => toast.classList.add('show'), 100);
    
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    }, duration);
}

/**
 * Calculate relative luminance of a color (WCAG standard)
 * @param {string} color - Hex color (e.g., '#FFFFFF') or RGB string
 * @returns {number} - Luminance value between 0 and 1
 */
function getColorLuminance(color) {
    // Convert hex to RGB if needed
    let r, g, b;
    
    if (color.startsWith('#')) {
        const hex = color.replace('#', '');
        if (hex.length === 3) {
            r = parseInt(hex[0] + hex[0], 16);
            g = parseInt(hex[1] + hex[1], 16);
            b = parseInt(hex[2] + hex[2], 16);
        } else {
            r = parseInt(hex.substr(0, 2), 16);
            g = parseInt(hex.substr(2, 2), 16);
            b = parseInt(hex.substr(4, 2), 16);
        }
    } else if (color.startsWith('rgb')) {
        const matches = color.match(/\d+/g);
        if (matches && matches.length >= 3) {
            r = parseInt(matches[0]);
            g = parseInt(matches[1]);
            b = parseInt(matches[2]);
        } else {
            return 0.5; // default to mid-range if can't parse
        }
    } else {
        return 0.5; // default to mid-range for unknown format
    }
    
    // Convert to 0-1 range and apply gamma correction
    r = r / 255;
    g = g / 255;
    b = b / 255;
    
    r = r <= 0.03928 ? r / 12.92 : Math.pow((r + 0.055) / 1.055, 2.4);
    g = g <= 0.03928 ? g / 12.92 : Math.pow((g + 0.055) / 1.055, 2.4);
    b = b <= 0.03928 ? b / 12.92 : Math.pow((b + 0.055) / 1.055, 2.4);
    
    // Calculate relative luminance
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Get appropriate text color (black or white) for a given background color
 * @param {string} backgroundColor - Hex color or RGB string
 * @returns {string} - '#000000' for dark text, '#FFFFFF' for light text
 */
function getContrastTextColor(backgroundColor) {
    const luminance = getColorLuminance(backgroundColor);
    // WCAG recommends 0.5 threshold; use 0.6 for better readability on colored backgrounds
    return luminance > 0.6 ? '#000000' : '#FFFFFF';
}

// Export for use in other scripts
window.FBPHub = FBPHub;
window.formatDate = formatDate;
window.formatRelativeTime = formatRelativeTime;
window.createTeamBadge = createTeamBadge;
window.createPositionBadge = createPositionBadge;
window.filterPlayers = filterPlayers;
window.positionMatchesFilter = positionMatchesFilter;
window.createContractBadge = createContractBadge;
window.filterPlayers = filterPlayers;
window.getUniqueValues = getUniqueValues;
window.debounce = debounce;
window.getColorLuminance = getColorLuminance;
window.getContrastTextColor = getContrastTextColor;
window.getPlayerPhotoUrl = getPlayerPhotoUrl;
window.createPlayerAvatarHTML = createPlayerAvatarHTML;
window.handlePlayerPhotoError = handlePlayerPhotoError;
