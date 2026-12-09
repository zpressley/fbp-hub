/**
 * FBP Hub - League history
 * ------------------------
 * Champions, the look of every season and the record book.
 *
 * Champions, notes, links and records come from the hand-edited
 * content/history.json (see content/README.md). The colours and fonts of
 * each season come from brand/themes.json, the same file the brand guide
 * uses, so a season's look is defined in one place.
 */
(function () {
    'use strict';

    function esc(v) {
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    async function getJSON(path) {
        try {
            const res = await fetch(path, { cache: 'no-cache' });
            return res.ok ? await res.json() : null;
        } catch (e) { return null; }
    }

    /** "2021-23" -> [2021, 2022, 2023]; "2024-hb" -> [2024]; "2019" -> [2019] */
    function yearsOf(id) {
        const m = String(id).match(/^(\d{4})(?:-(\d{2}))?(?:-|$)/);
        if (!m) return [];
        const from = +m[1];
        const to = m[2] ? Math.floor(from / 100) * 100 + +m[2] : from;
        const out = [];
        for (let y = from; y <= to; y++) out.push(y);
        return out;
    }

    function looksByYear(themes) {
        const map = {};
        ((themes && themes.throwbacks) || []).forEach((t) => {
            yearsOf(t.id).forEach((y) => { (map[y] = map[y] || []).push(t); });
        });
        return map;
    }

    function lookHTML(look) {
        const chips = (look.colours || []).map((c) =>
            `<span class="hx-chip" style="background:${esc(c)}" title="${esc(c)}"></span>`).join('');
        return `<div class="hx-look"><span class="hx-chips">${chips}</span><span class="hx-look-name">${esc(look.name)}</span><span class="hx-look-type">${esc(look.title)}</span></div>`;
    }

    function seasonHTML(s, looks) {
        const champ = s.champion
            ? `<span class="hx-champ">${typeof teamLinkHTML === 'function' && s.champion_abbr ? teamLinkHTML(s.champion_abbr, s.champion) : esc(s.champion)}</span>`
            : '<span class="hx-champ is-blank">Not yet entered</span>';
        const runner = s.runner_up ? `<span class="hx-runner">def. ${esc(s.runner_up)}</span>` : '';
        const links = (s.links || []).map((l) =>
            `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`).join('');
        return `<li class="hx-season" id="season-${s.year}">
            <div class="hx-year">${s.year}</div>
            <div class="hx-main">
                <div class="hx-champ-row"><span class="hx-label">Champion</span>${champ}${runner}</div>
                ${s.note ? `<p class="hx-note">${esc(s.note)}</p>` : ''}
                ${looks.length ? `<div class="hx-looks">${looks.map(lookHTML).join('')}</div>` : ''}
                ${links ? `<div class="hx-links">${links}</div>` : ''}
            </div>
        </li>`;
    }

    function recordsHTML(records) {
        if (!records.length) {
            return '<p class="hx-empty">No records have been entered yet.</p>';
        }
        return `<table class="hx-records"><thead><tr><th>Record</th><th>Holder</th><th>Mark</th><th>Season</th></tr></thead><tbody>${
            records.map((r) => `<tr><td>${esc(r.record)}</td><td>${esc(r.holder)}</td><td>${esc(r.value)}</td><td>${esc(r.season || '')}</td></tr>`).join('')
        }</tbody></table>`;
    }

    async function init() {
        const root = document.getElementById('historyApp');
        if (!root) return;
        const [history, themes] = await Promise.all([getJSON('content/history.json'), getJSON('brand/themes.json')]);
        if (!history) {
            root.innerHTML = '<p class="hx-empty">The league history could not be loaded.</p>';
            return;
        }
        const looks = looksByYear(themes);
        const seasons = (history.seasons || []).slice().sort((a, b) => b.year - a.year);
        const entered = seasons.filter((s) => s.champion).length;
        const archive = (history.archive_links || []).map((l) =>
            `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`).join('');

        root.innerHTML = `
            <section class="hx-section">
                <div class="hx-section-head"><h2>Seasons</h2>
                    <span class="hx-count">${seasons.length} seasons${entered ? ` · ${entered} champions entered` : ''}</span></div>
                ${entered ? '' : '<p class="hx-empty">Champions have not been entered yet. Each season below shows the look the league wore that year and where its records live.</p>'}
                <ol class="hx-seasons">${seasons.map((s) => seasonHTML(s, looks[s.year] || [])).join('')}</ol>
            </section>
            <section class="hx-section">
                <div class="hx-section-head"><h2>Record book</h2></div>
                ${recordsHTML(history.records || [])}
            </section>
            ${archive ? `<section class="hx-section"><div class="hx-section-head"><h2>The archive</h2></div><div class="hx-links hx-archive">${archive}</div></section>` : ''}`;

        if (location.hash) {
            const target = document.getElementById(location.hash.slice(1));
            if (target) target.scrollIntoView();
        }
    }

    document.addEventListener('DOMContentLoaded', init);
})();
