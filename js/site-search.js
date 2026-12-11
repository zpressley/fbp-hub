/**
 * FBP Hub - search from anywhere
 * ------------------------------
 * One search box for the whole site: players, teams, pages and the
 * Constitution. Opens from the magnifier in the header, the Search tab
 * on a phone, or the "/" key.
 *
 * Uses data the site already loads (FBPHub.data.players, TEAM_NAMES) and
 * reads the Constitution text the first time the box is opened.
 */
(function () {
    'use strict';

    const PAGES = [
        ['Home', 'index.html', 'league front page'],
        ['Standings', 'standings.html', 'records matchups categories'],
        ['Rosters', 'rosters.html', 'keepers prospects depth charts teams'],
        ['Players', 'players.html', 'player search database free agents'],
        ['Transactions', 'transactions.html', 'trades drops graduations activity'],
        ['Player Log', 'player-log.html', 'history of player moves'],
        ['Front Office', 'dashboard.html', 'dashboard lineup my team'],
        ['Trades', 'trade.html', 'trade portal offers'],
        ['Prospect Auction', 'auction.html', 'bids weekly auction'],
        ['WizBucks', 'wizbucks.html', 'wb balances ledger currency'],
        ['Team Planner', 'team-planner.html', 'payroll keepers plan'],
        ['PAD', 'pad.html', 'prospect assignment day'],
        ['KAP', 'kap.html', 'keeper assignment period'],
        ['Draft Room', 'draft.html', 'keeper draft prospect draft'],
        ['Draft Board', 'draft-board.html', 'my rankings board'],
        ['Draft Preview', 'draft-preview.html', 'draft pool preview'],
        ['Draft Picks', 'draft-picks.html', 'pick ownership buy-ins'],
        ['Season Dates', 'season-dates.html', 'calendar deadlines'],
        ['Constitution', 'constitution.html', 'rules bylaws'],
        ['League Office', 'league-office.html', 'statements rulings embargoes news'],
        ['History', 'history.html', 'champions record book seasons archive xv'],
        ['Team Settings', 'settings.html', 'theme colours logo']
    ];

    let overlay = null, input = null, list = null;
    let constitution = null;       // [{ title, href, text }]
    let constitutionLoading = false;
    let active = -1;
    let lastFocus = null;

    function esc(v) {
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function norm(s) {
        return String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
    }

    function teams() {
        const names = (typeof TEAM_NAMES !== 'undefined' && TEAM_NAMES) ? TEAM_NAMES : {};
        return Object.keys(names).map((abbr) => ({ abbr, name: names[abbr] }));
    }

    function players() {
        return (window.FBPHub && Array.isArray(FBPHub.data.players)) ? FBPHub.data.players : [];
    }

    async function loadConstitution() {
        if (constitution || constitutionLoading) return;
        constitutionLoading = true;
        try {
            const res = await fetch('docs/' + encodeURIComponent('{Master} FBP Constitution 2026 (1).md'));
            if (!res.ok) throw new Error('not found');
            const roman = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };
            const out = [];
            let article = null, current = null;
            (await res.text()).split('\n').forEach((line) => {
                let m = line.match(/^#\s*\*\*Article\s+([IVX\d]+):\s*(.*?)\*\*/);
                if (m) {
                    const num = roman[m[1]] || parseInt(m[1], 10);
                    article = { num, title: m[2].trim() };
                    current = { title: 'Article ' + num + ': ' + article.title, href: 'constitution.html#article-' + num, text: '' };
                    out.push(current);
                    return;
                }
                m = line.match(/^## \*\*Section (\d+):\s*(.*?)\*\*/);
                if (m && article) {
                    current = {
                        title: m[2].trim(),
                        where: 'Article ' + article.num + ', Section ' + parseInt(m[1], 10),
                        href: 'constitution.html#article-' + article.num + '-section-' + m[1],
                        text: ''
                    };
                    out.push(current);
                    return;
                }
                if (current) current.text += ' ' + line.replace(/[*#_>|]/g, ' ');
            });
            out.forEach((s) => { s.text = s.text.replace(/\s+/g, ' ').trim(); s.ntext = norm(s.text); });
            constitution = out;
        } catch (e) {
            constitution = [];
        }
        constitutionLoading = false;
        if (overlay && !overlay.hidden) run();
    }

    function snippet(section, q) {
        const i = section.ntext.indexOf(q);
        if (i < 0) return section.where || '';
        const start = Math.max(0, i - 40);
        const piece = section.text.slice(start, i + q.length + 70);
        return (start > 0 ? '…' : '') + piece + '…';
    }

    function search(raw) {
        const q = norm(raw).trim();
        const groups = [];
        if (!q) {
            return [{ label: 'Go to', items: PAGES.slice(1, 9).map(([t, href]) => ({ title: t, href })) }];
        }

        const teamHits = teams().filter((t) => norm(t.abbr) === q || norm(t.name).includes(q) || norm(t.abbr).startsWith(q))
            .map((t) => ({ title: t.name, meta: t.abbr, href: 'rosters.html?team=' + encodeURIComponent(t.abbr) }));
        if (teamHits.length) groups.push({ label: 'Teams', items: teamHits.slice(0, 5) });

        if (q.length >= 2) {
            const starts = [], contains = [];
            for (const p of players()) {
                const n = norm(p.name);
                if (!n) continue;
                if (n.startsWith(q) || n.split(' ').some((part) => part.startsWith(q))) starts.push(p);
                else if (n.includes(q)) contains.push(p);
                if (starts.length >= 40) break;
            }
            const rank = (p) => (p.FBP_Team ? 0 : 1);
            const hits = starts.sort((a, b) => rank(a) - rank(b)).concat(contains).slice(0, 8).map((p) => ({
                title: p.name,
                meta: [p.position, p.team, p.FBP_Team ? 'FBP: ' + p.FBP_Team : ''].filter(Boolean).join(' · '),
                href: p.upid ? 'player-profile.html?upid=' + encodeURIComponent(p.upid) : 'player-profile.html?name=' + encodeURIComponent(p.name)
            }));
            if (hits.length) groups.push({ label: 'Players', items: hits });
        }

        const pageHits = PAGES.filter(([t, , words]) => norm(t).includes(q) || norm(words).includes(q))
            .map(([t, href]) => ({ title: t, href }));
        if (pageHits.length) groups.push({ label: 'Pages', items: pageHits.slice(0, 5) });

        if (constitution && q.length >= 3) {
            const inTitle = constitution.filter((s) => norm(s.title).includes(q));
            const inText = constitution.filter((s) => !norm(s.title).includes(q) && s.ntext.includes(q));
            const hits = inTitle.concat(inText).slice(0, 5).map((s) => ({
                title: s.title, meta: snippet(s, q), href: s.href, long: true
            }));
            if (hits.length) groups.push({ label: 'Constitution', items: hits });
        }
        return groups;
    }

    function run() {
        const groups = search(input.value);
        active = -1;
        if (!groups.length) {
            list.innerHTML = '<p class="ss-empty">Nothing in the league records matches that. Try a last name, a team or a word from the rules.</p>';
            return;
        }
        list.innerHTML = groups.map((g) =>
            `<div class="ss-group"><div class="ss-label">${esc(g.label)}</div>` +
            g.items.map((it) =>
                `<a class="ss-item${it.long ? ' is-long' : ''}" href="${esc(it.href)}"><span class="ss-title">${esc(it.title)}</span>` +
                (it.meta ? `<span class="ss-meta">${esc(it.meta)}</span>` : '') + '</a>').join('') +
            '</div>').join('');
        if (input.value.trim()) setActive(0);
    }

    function setActive(i) {
        const items = list.querySelectorAll('.ss-item');
        if (!items.length) return;
        active = (i + items.length) % items.length;
        items.forEach((el, n) => el.classList.toggle('is-active', n === active));
        items[active].scrollIntoView({ block: 'nearest' });
    }

    function build() {
        overlay = document.createElement('div');
        overlay.className = 'ss-overlay';
        overlay.hidden = true;
        overlay.innerHTML =
            '<div class="ss-panel" role="dialog" aria-modal="true" aria-label="Search the site">' +
            '<div class="ss-bar"><i class="fas fa-search" aria-hidden="true"></i>' +
            '<input class="ss-input" type="search" placeholder="Search players, teams, rules…" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Search">' +
            '<button type="button" class="ss-close" aria-label="Close search">Close</button></div>' +
            '<div class="ss-results"></div>' +
            '<div class="ss-foot"><a href="players.html">Browse every player</a></div>' +
            '</div>';
        document.body.appendChild(overlay);
        input = overlay.querySelector('.ss-input');
        list = overlay.querySelector('.ss-results');

        input.addEventListener('input', run);
        overlay.querySelector('.ss-close').addEventListener('click', close);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
        overlay.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.preventDefault(); close(); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
            else if (e.key === 'Enter') {
                const items = list.querySelectorAll('.ss-item');
                const target = items[active] || items[0];
                if (target) { e.preventDefault(); window.location.href = target.getAttribute('href'); }
            }
        });
    }

    function open() {
        if (!overlay) build();
        lastFocus = document.activeElement;
        overlay.hidden = false;
        document.documentElement.classList.add('ss-open');
        input.value = '';
        run();
        input.focus();
        loadConstitution();
    }

    function close() {
        if (!overlay) return;
        overlay.hidden = true;
        document.documentElement.classList.remove('ss-open');
        if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    }

    function mount() {
        // Header button: last item in the main menu, beside the account menu.
        // (The account menu is re-rendered on login, so the button lives in
        // the menu row instead of inside it.)
        const menu = document.getElementById('navMenu') || document.querySelector('.mobile-nav .nav-menu');
        if (menu && !menu.querySelector('.ss-open-btn')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ss-open-btn';
            btn.setAttribute('aria-label', 'Search the site');
            btn.innerHTML = '<i class="fas fa-search" aria-hidden="true"></i><span>Search</span><kbd>/</kbd>';
            btn.addEventListener('click', open);
            menu.appendChild(btn);
        }

        // Phone tab bar: the Search tab opens the same box
        document.querySelectorAll('.bottom-nav a.bottom-nav-item[href="players.html"]').forEach((a) => {
            a.addEventListener('click', (e) => { e.preventDefault(); open(); });
        });

        document.addEventListener('keydown', (e) => {
            if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
            const t = e.target;
            if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
            e.preventDefault();
            open();
        });
    }

    window.FBPSiteSearch = { open, close, search };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
    else mount();
})();
