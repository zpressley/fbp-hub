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
        // One ruled line per look: its colours, its name, the face it was set
        // in, and the button that puts it on.
        return `<li class="hx-look"><span class="hx-chips" aria-hidden="true">${chips}</span><span class="hx-look-words"><span class="hx-look-name">${esc(look.name)}</span><span class="hx-look-type">set in ${esc(look.title)}</span></span>${wearButtonHTML(look)}</li>`;
    }

    /* ---- Wear this look: a season's look as the site theme, on this device ---- */

    const hub = () => (typeof FBPHub !== 'undefined' ? FBPHub : null);
    /** The theme now on, if it is anything other than the season look. */
    function wornLook() {
        const h = hub();
        const info = h && h.themeInfo && h.themeInfo(h._currentTheme);
        return info && !/^pennant/.test(info.id) ? info : null;
    }
    const yearLabel = (id) => String(id).replace(/-(\d{2})$/, '–$1').replace(/-[a-z]+$/, '');

    function wearButtonHTML(look) {
        const h = hub();
        if (!h || !h.themeInfo || !h.themeInfo(look.id)) return '';
        const worn = wornLook();
        const on = !!worn && worn.id === look.id;
        return `<button type="button" class="hx-wear${on ? ' is-on' : ''}" data-wear="${esc(look.id)}" aria-pressed="${on}">${on ? 'Take it off' : 'Wear this look'}</button>`;
    }

    function wearingHTML() {
        const worn = wornLook();
        if (!worn) return '';
        const what = worn.throwback
            ? `the <strong>${esc(yearLabel(worn.id))} ${esc(worn.name)}</strong> throwbacks`
            : 'a retired look';
        return `<p class="hx-wearing-text">The whole site is wearing ${what} on this device. The 2027 Pennants are pressed and hanging in your locker.
                <a href="settings.html">Save it in Settings</a> to take it on the road.</p>
            <button type="button" class="hx-wear hx-wear-back" data-wear="">Back to Pennant</button>`;
    }

    function refreshWearing(root) {
        const bar = root.querySelector('#hxWearing');
        if (bar) {
            const html = wearingHTML();
            bar.innerHTML = html;
            bar.hidden = !html;
        }
        const worn = wornLook();
        root.querySelectorAll('.hx-look .hx-wear').forEach((btn) => {
            const on = !!worn && worn.id === btn.dataset.wear;
            btn.classList.toggle('is-on', on);
            btn.setAttribute('aria-pressed', on);
            btn.textContent = on ? 'Take it off' : 'Wear this look';
        });
    }

    function onWear(root, btn) {
        const h = hub();
        if (!h || !h.wearTheme) return;
        const worn = wornLook();
        const id = btn.dataset.wear;
        if (!id || (worn && worn.id === id)) {
            // Back to the season look, kept as an explicit choice so the
            // synced copy of an older save cannot put the throwback back on.
            h.wearTheme(typeof DEFAULT_THEME !== 'undefined' ? DEFAULT_THEME : 'pennant');
            if (typeof showToast === 'function') showToast('Back in the 2027 Pennants.');
        } else {
            const info = h.themeInfo(h.wearTheme(id));
            if (info && typeof showToast === 'function') showToast(`Suited up: ${yearLabel(info.id)} ${info.name}.`);
        }
        refreshWearing(root);
    }

    function seasonHTML(s, looks) {
        // The title as a sentence: "Hammers won it, over Whiz Kids."
        const champ = s.champion
            ? `<span class="hx-champ">${typeof teamLinkHTML === 'function' && s.champion_abbr ? teamLinkHTML(s.champion_abbr, s.champion) : esc(s.champion)}</span> won it${s.runner_up ? `, over ${esc(s.runner_up)}` : ''}.`
            : '<span class="hx-champ is-blank">Champion not yet entered.</span>';
        const links = (s.links || []).map((l) =>
            `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`).join('');
        return `<li class="hx-season" id="season-${s.year}">
            <div class="hx-year">${s.year}</div>
            <div class="hx-main">
                <p class="hx-champ-row">${champ}</p>
                ${s.note ? `<p class="hx-note">${esc(s.note)}</p>` : ''}
                ${looks.length ? `<ul class="hx-looks">${looks.map(lookHTML).join('')}</ul>` : ''}
                ${links ? `<div class="hx-links">${links}</div>` : ''}
            </div>
        </li>`;
    }

    function recordsHTML(records) {
        if (!records.length) {
            return '<p class="hx-empty">The record book is empty. The commissioner adds marks to content/history.json as they are set.</p>';
        }
        return `<table class="hx-records"><thead><tr><th scope="col">Record</th><th scope="col">Holder</th><th scope="col" class="num">Mark</th><th scope="col" class="num">Season</th></tr></thead><tbody>${
            records.map((r) => `<tr><td>${esc(r.record)}</td><td>${esc(r.holder)}</td><td class="num">${esc(r.value)}</td><td class="num">${esc(r.season || '')}</td></tr>`).join('')
        }</tbody></table>`;
    }

    async function init() {
        const root = document.getElementById('historyApp');
        if (!root) return;
        const [history, themes] = await Promise.all([getJSON('content/history.json'), getJSON('brand/themes.json')]);
        if (!history) {
            root.innerHTML = '<p class="hx-empty">The league history did not load. Refresh the page to try again.</p>';
            return;
        }
        const looks = looksByYear(themes);
        const seasons = (history.seasons || []).slice().sort((a, b) => b.year - a.year);
        const entered = seasons.filter((s) => s.champion).length;
        const archive = (history.archive_links || []).map((l) =>
            `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`).join('');

        root.innerHTML = `
            <div class="hx-wearing" id="hxWearing" role="status" hidden></div>
            <section class="hx-section">
                <div class="hx-section-head"><h2>Seasons</h2>
                    <span class="hx-count">${seasons.length} seasons${entered ? `, ${entered} ${entered === 1 ? 'champion' : 'champions'} entered so far` : ''}</span></div>
                ${entered ? '' : '<p class="hx-empty">Champions have not been entered yet. Each season below shows the look the league wore that year and where its records live.</p>'}
                <ol class="hx-seasons">${seasons.map((s) => seasonHTML(s, looks[s.year] || [])).join('')}</ol>
            </section>
            <section class="hx-section">
                <div class="hx-section-head"><h2>Record book</h2></div>
                ${recordsHTML(history.records || [])}
            </section>
            ${archive ? `<section class="hx-section"><div class="hx-section-head"><h2>The archive</h2></div><div class="hx-links hx-archive">${archive}</div></section>` : ''}`;

        refreshWearing(root);
        root.addEventListener('click', (e) => {
            const btn = e.target.closest('.hx-wear');
            if (btn) onWear(root, btn);
        });

        if (location.hash) {
            const target = document.getElementById(location.hash.slice(1));
            if (target) target.scrollIntoView();
        }
    }

    document.addEventListener('DOMContentLoaded', init);
})();
