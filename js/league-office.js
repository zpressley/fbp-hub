/**
 * FBP Hub - League Office feed
 * ----------------------------
 * Front-office statements, rulings and embargoes, read from the
 * hand-edited content/league-office.json (see content/README.md).
 *
 *   FBPLeagueOffice.load()            -> sorted items, newest first
 *   FBPLeagueOffice.renderFeed(el)    -> the full feed (league-office.html)
 *   FBPLeagueOffice.renderLatest(el)  -> the newest item (home page)
 */
(function () {
    'use strict';

    const TYPE_LABEL = { statement: 'Statement', ruling: 'Ruling', embargo: 'Embargo' };

    function esc(v) {
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function parseDay(iso) {
        const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
        return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
    }
    function longDate(iso) {
        const d = parseDay(iso);
        return d ? d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '';
    }
    function underEmbargo(item, now) {
        const until = parseDay(item.embargo_until);
        return !!(until && until > now);
    }

    async function load() {
        try {
            const res = await fetch('content/league-office.json', { cache: 'no-cache' });
            if (!res.ok) return [];
            const json = await res.json();
            return (json.items || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
        } catch (e) {
            return [];
        }
    }

    function itemHTML(item, now, opts) {
        const type = TYPE_LABEL[item.type] || 'Statement';
        const held = underEmbargo(item, now);
        const paragraphs = Array.isArray(item.body) ? item.body : [item.body];
        const shown = opts && opts.teaser ? paragraphs.slice(0, 1) : paragraphs;
        const body = held
            ? `<p class="lo-held">This statement is under embargo until ${esc(longDate(item.embargo_until))}. The League Office asks for your patience.</p>`
            : shown.filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('');
        const more = opts && opts.teaser && !held && paragraphs.length > 1
            ? `<a class="lo-more" href="league-office.html#${esc(item.id)}">Read the full statement <i class="fas fa-arrow-right" aria-hidden="true"></i></a>`
            : '';
        return `<article class="lo-item lo-${esc(item.type || 'statement')}${held ? ' is-held' : ''}" id="${esc(item.id)}">
            <div class="lo-meta"><span class="lo-type">${held ? 'Under embargo' : esc(type)}</span><time datetime="${esc(item.date)}">${esc(longDate(item.date))}</time></div>
            <h2 class="lo-title">${esc(item.title)}</h2>
            <div class="lo-body">${body}</div>
            ${more}
            ${held || (opts && opts.teaser) ? '' : `<div class="lo-from">${esc(item.from || 'The League Office')}</div>`}
        </article>`;
    }

    async function renderFeed(root) {
        if (!root) return;
        const items = await load();
        const now = new Date();
        if (!items.length) {
            root.innerHTML = '<p class="lo-empty">The League Office has issued no statements.</p>';
            return;
        }
        root.innerHTML = items.map((it) => itemHTML(it, now)).join('');
        if (location.hash) {
            const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
            if (target) target.scrollIntoView();
        }
    }

    async function renderLatest(root) {
        if (!root) return;
        const items = await load();
        if (!items.length) { root.hidden = true; return; }
        root.hidden = false;
        root.innerHTML =
            '<div class="section-header"><h3><i class="fas fa-bullhorn"></i> From the League Office</h3>' +
            '<a href="league-office.html" class="view-all-link">ALL STATEMENTS <i class="fas fa-arrow-right"></i></a></div>' +
            itemHTML(items[0], new Date(), { teaser: true });
    }

    window.FBPLeagueOffice = { load, renderFeed, renderLatest };

    document.addEventListener('DOMContentLoaded', () => {
        renderFeed(document.getElementById('leagueOfficeFeed'));
        renderLatest(document.getElementById('leagueOfficeLatest'));
    });
})();
