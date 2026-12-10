/**
 * FBP Hub - heat map shading for stat tables
 * ------------------------------------------
 * Shades the stat columns of a table by where each value stands among
 * the rows listed, in five steps: two "stronger", two "weaker" and an
 * unshaded middle. The numbers stay; the shading is a reading aid.
 *
 *   FBPHeat.register({ selector, key, defaultOn, mode, columns, minSample, mount })
 *     selector   CSS selector for the <table>
 *     key        name the on/off choice is remembered under
 *     defaultOn  shading on before the reader has chosen
 *     mode       'rank' ("3rd of 12") or 'percentile' ("88th percentile of 240")
 *     columns    optional function(table) -> [{ col, label, lowerIsBetter, sample }]
 *                (1-based col). Default: every header cell whose stat is
 *                known (see STATS) or that carries data-heat-dir="high|low".
 *     minSample  { ab, ip } a row needs before a stat that depends on
 *                playing time is shaded or counted
 *     mount      { selector, where: 'append' | 'before' } for the switch
 *
 *   FBPHeat.apply(table, { columns, lowerIsBetter, mode, minSample })
 *     One-off shading of a table, no switch. `lowerIsBetter` is a list of
 *     header labels to invert when `columns` is a list of header labels.
 *
 * Colours live in css/hub31.css ("Heat map"); this file only sets
 * data-heat="1".."5" (1 weakest, 5 strongest) and a title on each cell.
 * Tables re-render on sort, filter and tab changes, so a MutationObserver
 * re-applies the shading; rows opened by js/table-expand.js are shaded too.
 */
(function () {
  'use strict';

  // Direction and playing-time dependence of the league's stats. Keys are
  // header labels as the tables print them, or their data-sort names.
  // `low` = a lower number is better. `sample` = the stat means little
  // without at-bats ('ab') or innings ('ip') behind it.
  const STATS = {
    'R': {}, 'H': {}, 'HR': {}, 'RBI': {}, 'SB': {}, 'BB': {}, 'TB': {},
    'K': { low: true, sample: 'ab' },          // batting strikeouts
    'AVG': { sample: 'ab' }, 'OPS': { sample: 'ab' },
    'APP': {}, 'QS': {},
    'ER': { low: true, sample: 'ip' },
    'P_HR': { low: true, sample: 'ip' }, 'HR_P': { low: true, sample: 'ip' },
    'P_TB': { low: true, sample: 'ip' }, 'TB_P': { low: true, sample: 'ip' },
    'P_K': {}, 'K_P': {},
    'ERA': { low: true, sample: 'ip' },
    'K/9': { sample: 'ip' },
    'H/9': { low: true, sample: 'ip' },
    'BB/9': { low: true, sample: 'ip' },
    // H/AB and IP are playing time, not a category: never shaded.
  };
  const MIN_ROWS = 5;   // fewer values than steps: no shading

  const configs = [];
  let queued = false;
  let rescan = false;
  const dirty = new Set();

  function headerCells(table) {
    const rows = table.tHead ? table.tHead.rows : [];
    return rows.length ? Array.from(rows[rows.length - 1].cells) : [];
  }

  function statKey(th) {
    const sort = (th.dataset.sort || '').replace(/^cat_/, '');
    return sort || (th.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function labelOf(th) {
    return (th.textContent || '').replace(/\s+/g, ' ').trim().replace(/^P_/, '');
  }

  function defaultColumns(table) {
    const cols = [];
    headerCells(table).forEach((th, i) => {
      const key = statKey(th);
      const known = STATS[key];
      const dir = th.dataset.heatDir;
      if (dir === 'none' || (!known && dir !== 'high' && dir !== 'low')) return;
      cols.push({
        col: i + 1,
        label: labelOf(th),
        // The page's own direction (Yahoo's sort order on standings) wins.
        lowerIsBetter: dir ? dir === 'low' : !!(known && known.low),
        sample: known ? known.sample || null : null,
      });
    });
    return cols;
  }

  function sampleColumns(table) {
    const found = {};
    headerCells(table).forEach((th, i) => {
      const key = statKey(th);
      if (key === 'H/AB') found.ab = i;
      if (key === 'IP') found.ip = i;
    });
    return found;
  }

  function num(text) {
    const t = String(text == null ? '' : text).trim();
    return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? parseFloat(t) : NaN;
  }

  function sampleOf(row, kind, where) {
    const idx = where[kind];
    if (idx == null || !row.cells[idx]) return NaN;
    const t = row.cells[idx].textContent.trim();
    if (kind === 'ab') {
      const m = /^\d+\s*\/\s*(\d+)$/.exec(t);
      return m ? parseInt(m[1], 10) : NaN;
    }
    return num(t);
  }

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function clear(cell) {
    if (cell.hasAttribute('data-heat')) {
      cell.removeAttribute('data-heat');
      if (cell.dataset.heatTitle) { cell.removeAttribute('title'); delete cell.dataset.heatTitle; }
    }
  }

  function shade(table, opts) {
    const body = table.tBodies[0];
    if (!body) return;
    const columns = (typeof opts.columns === 'function' ? opts.columns(table) : opts.columns) || defaultColumns(table);
    const where = sampleColumns(table);
    const min = opts.minSample || {};
    const width = headerCells(table).length;
    const rows = Array.from(body.rows).filter(r => !r.classList.contains('tx-detail') && r.cells.length === width);
    const samples = {};

    columns.forEach(c => {
      const idx = c.col - 1;
      const entries = [];
      rows.forEach((row, r) => {
        const cell = row.cells[idx];
        const v = num(cell.textContent);
        let ok = !isNaN(v);
        if (ok && c.sample && where[c.sample] != null) {
          const list = samples[c.sample] || (samples[c.sample] = rows.map(x => sampleOf(x, c.sample, where)));
          const need = min[c.sample] != null ? min[c.sample] : 1;
          // Too little playing time for the number to mean anything.
          ok = !(list[r] < need);
        }
        if (ok) entries.push({ cell, v });
        else clear(cell);
      });

      const n = entries.length;
      const flat = n && entries.every(e => e.v === entries[0].v);
      if (n < MIN_ROWS || flat) { entries.forEach(e => clear(e.cell)); return; }

      // Best first; tied values share a rank and a shade.
      entries.sort((a, b) => (c.lowerIsBetter ? a.v - b.v : b.v - a.v));
      const note = c.lowerIsBetter ? ' (lower is better)' : '';
      let i = 0;
      while (i < n) {
        let j = i;
        while (j + 1 < n && entries[j + 1].v === entries[i].v) j++;
        const tied = j > i;
        // 1 = best of the rows listed, 0 = worst; ties sit at their middle.
        const score = 1 - ((i + j) / 2) / (n - 1);
        const step = score >= 0.8 ? 5 : score >= 0.6 ? 4 : score > 0.4 ? 3 : score > 0.2 ? 2 : 1;
        // A percentile of a handful of rows reads oddly; give the rank.
        const place = opts.mode === 'percentile' && n > 30
          ? ordinal(Math.min(99, Math.max(1, Math.round(score * 100)))) + ' percentile of ' + n + ' listed'
          : (tied ? 'Tied ' : '') + ordinal(i + 1) + ' of ' + n;
        const title = (c.label ? c.label + ': ' : '') + place + note;
        for (let k = i; k <= j; k++) {
          const cell = entries[k].cell;
          cell.setAttribute('data-heat', String(step));
          if (!cell.title || cell.dataset.heatTitle) {
            cell.title = title;
            cell.dataset.heatTitle = '1';
          }
        }
        i = j + 1;
      }
    });

    body.querySelectorAll('tr.tx-detail').forEach(d => shadeDetail(table, d));
  }

  /* A row opened on a phone by js/table-expand.js lists the hidden
     columns in order; carry each cell's shade onto its entry. */
  function shadeDetail(table, detail) {
    const row = detail.previousElementSibling;
    if (!row || !row.cells) return;
    const keep = parseInt(table.dataset.txKeep, 10) || 0;
    // The picked column when the row was opened; it is not in the list.
    if (detail.dataset.heatPick == null) detail.dataset.heatPick = table.dataset.txPick || '';
    const picked = parseInt(detail.dataset.heatPick, 10) || 0;
    const cells = Array.from(row.cells).filter((c, i) => i + 1 > keep && i + 1 !== picked);
    const items = detail.querySelectorAll('.tx-item');
    if (items.length !== cells.length) return;
    items.forEach((item, i) => {
      const step = cells[i].getAttribute('data-heat');
      if (step) {
        item.setAttribute('data-heat', step);
        if (cells[i].dataset.heatTitle) item.title = cells[i].title;
      } else {
        item.removeAttribute('data-heat');
      }
    });
  }

  /* ---- on/off, remembered per table ---- */

  function storeKey(cfg) { return 'fbp_heat:' + cfg.key; }

  function isOn(cfg) {
    let saved = null;
    try { saved = localStorage.getItem(storeKey(cfg)); } catch (e) { saved = null; }
    if (saved === '1') return true;
    if (saved === '0') return false;
    return !!cfg.defaultOn;
  }

  function buildControl(cfg) {
    const ctl = document.createElement('div');
    ctl.className = 'heat-ctl';
    ctl.dataset.heatFor = cfg.key;
    ctl.innerHTML =
      '<button type="button" class="heat-switch" role="switch" aria-checked="false">' +
        '<span class="heat-switch-track" aria-hidden="true"><span class="heat-switch-knob"></span></span>' +
        '<span class="heat-switch-label">Heat map</span>' +
      '</button>' +
      '<span class="heat-legend" title="Shading shows where each number stands in its column. Stronger numbers are also set in bold.">' +
        '<span class="heat-legend-end">Weaker</span>' +
        '<span class="heat-legend-steps" aria-hidden="true">' +
          '<i data-heat="1"></i><i data-heat="2"></i><i data-heat="3"></i><i data-heat="4"></i><i data-heat="5"></i>' +
        '</span>' +
        '<span class="heat-legend-end">Stronger</span>' +
      '</span>';
    ctl.querySelector('button').addEventListener('click', () => {
      const on = !isOn(cfg);
      try { localStorage.setItem(storeKey(cfg), on ? '1' : '0'); } catch (e) { /* private mode */ }
      document.querySelectorAll(cfg.selector).forEach(t => refresh(cfg, t));
    });
    return ctl;
  }

  function control(cfg, table) {
    let ctl = cfg._ctl;
    if (ctl && ctl.isConnected) return ctl;
    ctl = ctl || buildControl(cfg);
    cfg._ctl = ctl;
    const m = cfg.mount || {};
    const host = m.selector ? document.querySelector(m.selector) : null;
    if (host && m.where === 'before') host.parentNode.insertBefore(ctl, host);
    else if (host) host.appendChild(ctl);
    else {
      const anchor = table.closest('[class*="wrapper"], [class*="scroll"]') || table;
      anchor.parentNode.insertBefore(ctl, anchor);
    }
    return ctl;
  }

  /* ---- keep ink readable on the tints in every theme ----
     The tint strengths in the stylesheet suit Pennant. A throwback with
     a light accent on a dark page would wash the ink out, so each step's
     strength is capped at the most that still leaves ink at 4.5:1. */
  let calibratedFor = null;
  function calibrate() {
    const root = document.documentElement;
    const cs = getComputedStyle(root);
    const tok = (n) => cs.getPropertyValue(n).trim();
    const hex = (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v : null);
    const ink = hex(tok('--ink')), strong = hex(tok('--text-accent2')) || hex(tok('--band')),
      weak = hex(tok('--text-accent')) || hex(tok('--band'));
    const bases = [hex(tok('--surface')), hex(tok('--page'))].filter(Boolean);
    const sig = [ink, strong, weak].concat(bases).join();
    if (sig === calibratedFor) return;
    calibratedFor = sig;
    if (!ink || !strong || !weak || !bases.length || typeof themeContrast !== 'function') return;
    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16));
    const mix = (a, b, t) => '#' + rgb(a).map((v, i) => Math.round(v * t + rgb(b)[i] * (1 - t))
      .toString(16).padStart(2, '0')).join('');
    const safe = (tint, want) => {
      let pct = want;
      while (pct > 4 && bases.some((b) => themeContrast(ink, mix(tint, b, pct / 100)) < 4.5)) pct -= 2;
      return pct;
    };
    const far = { weak: safe(weak, 24), strong: safe(strong, 38) };
    root.style.setProperty('--heat-p1', far.weak + '%');
    root.style.setProperty('--heat-p2', Math.round(far.weak / 2) + '%');
    root.style.setProperty('--heat-p4', Math.round(far.strong / 2) + '%');
    root.style.setProperty('--heat-p5', far.strong + '%');
  }

  function refresh(cfg, table) {
    calibrate();
    const on = isOn(cfg);
    const ctl = control(cfg, table);
    ctl.classList.toggle('is-on', on);
    ctl.querySelector('button').setAttribute('aria-checked', on ? 'true' : 'false');
    if (on) {
      shade(table, cfg);
      table.setAttribute('data-heat-on', '');
    } else {
      // The cell marks stay but nothing is painted without this attribute.
      table.removeAttribute('data-heat-on');
    }
  }

  /* ---- keep up with re-renders ---- */

  function configFor(table) {
    return configs.find(c => table.matches(c.selector));
  }

  function flush() {
    queued = false;
    if (rescan) {
      rescan = false;
      configs.forEach(cfg => document.querySelectorAll(cfg.selector).forEach(t => dirty.add(t)));
    }
    const tables = Array.from(dirty);
    dirty.clear();
    tables.forEach(t => {
      const cfg = t.isConnected && configFor(t);
      if (cfg) refresh(cfg, t);
    });
  }

  function queue() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(flush);
  }

  function isDetail(node) {
    return node.nodeType === 1 && node.classList.contains('tx-detail');
  }

  function onMutations(records) {
    if (!configs.length) return;
    const selector = configs.map(c => c.selector).join(', ');
    records.forEach(rec => {
      const target = rec.target.nodeType === 1 ? rec.target : rec.target.parentElement;
      if (!target || target.closest('.heat-ctl')) return;
      const table = target.closest('table');
      if (table && table.matches(selector)) {
        const added = Array.from(rec.addedNodes), removed = Array.from(rec.removedNodes);
        // A row opening or closing on a phone changes no numbers.
        if (added.concat(removed).every(isDetail)) {
          added.forEach(d => shadeDetail(table, d));
          return;
        }
        if (target.closest('.tx-detail')) return;
        dirty.add(table);
        queue();
        return;
      }
      for (const node of rec.addedNodes) {
        if (node.nodeType === 1 && (node.matches(selector) || node.querySelector(selector))) {
          rescan = true;
          queue();
          return;
        }
      }
    });
  }

  function start() {
    rescan = true;
    queue();
    new MutationObserver(onMutations).observe(document.body, { childList: true, subtree: true });
  }

  window.FBPHeat = {
    STATS,
    register(cfg) {
      configs.push(cfg);
      if (document.body) { rescan = true; queue(); }
    },
    apply(table, opts) {
      opts = opts || {};
      const cfg = { mode: opts.mode || 'rank', minSample: opts.minSample, columns: opts.columns };
      if (Array.isArray(opts.columns) && typeof opts.columns[0] === 'string') {
        const want = opts.columns, low = opts.lowerIsBetter || [];
        cfg.columns = t => headerCells(t)
          .map((th, i) => ({ th, col: i + 1, label: labelOf(th), key: statKey(th) }))
          .filter(c => want.includes(c.key) || want.includes(c.label))
          .map(c => ({
            col: c.col,
            label: c.label,
            lowerIsBetter: low.includes(c.key) || low.includes(c.label),
            sample: (STATS[c.key] || {}).sample || null,
          }));
      }
      shade(table, cfg);
      table.setAttribute('data-heat-on', '');
    },
    refresh() { rescan = true; queue(); },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();

  /* ---- the tables this applies to ---- */

  // Standings: each category by the team's rank among the league. The
  // page marks every scored category with Yahoo's own direction
  // (data-heat-dir); H/AB and IP are display-only and stay plain.
  window.FBPHeat.register({
    selector: '.standings-table',
    key: 'standings',
    defaultOn: true,
    mode: 'rank',
    minSample: { ab: 1, ip: 1 },
    mount: { selector: '.standings-controls', where: 'append' },
  });

  // Keeper draft pool: each stat by percentile among the players listed.
  // A full-season line needs real playing time before a rate stat, or a
  // "fewer is better" count, says anything about the player.
  window.FBPHeat.register({
    selector: '.keeper-stats-table',
    key: 'keeper-pool',
    defaultOn: false,
    mode: 'percentile',
    minSample: { ab: 100, ip: 20 },
    mount: { selector: '.draft-pool-table-container', where: 'before' },
  });
})();
