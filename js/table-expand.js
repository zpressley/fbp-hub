/**
 * FBP Hub - phone tables
 * ----------------------
 * Wide stat tables do not fit a phone. Instead of a sideways scroll, a
 * registered table shows its key columns, lets the reader pick one more
 * stat to show, and opens every other column under a row when it is tapped.
 *
 * Nothing changes above the phone breakpoint.
 *
 *   FBPTableExpand.table({ selector, keep, pick, expand, groups, hint })
 *     selector  CSS selector for the <table>
 *     keep      number of leading columns that stay visible on a phone
 *     pick      true to add the "Show" stat picker above the table
 *     expand    false when a row tap already does something (draft pool)
 *     groups    optional function(table) -> [{ label, start, end }] with
 *               1-based column numbers, used to label the opened row
 *
 *   FBPTableExpand.rows({ row, cells, labels })
 *     For grids built from <div>s (the lineup builder): tapping `row`
 *     opens a panel listing every `cells(row)` value under `labels(row)`.
 */
(function () {
  'use strict';

  const PHONE = window.matchMedia('(max-width: 768px)');
  const tableConfigs = [];
  const rowConfigs = [];
  const INTERACTIVE = 'a, button, select, input, textarea, label, [role="button"]';
  let nextId = 1;
  let styleEl = null;
  const keepRules = new Set();

  function sheet() {
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'fbp-table-expand-rules';
      document.head.appendChild(styleEl);
    }
    return styleEl;
  }

  function addKeepRule(keep) {
    if (keepRules.has(keep)) return;
    keepRules.add(keep);
    sheet().appendChild(document.createTextNode(
      `@media (max-width: 768px) {` +
      ` table[data-tx-keep="${keep}"] > thead > tr > :nth-child(n+${keep + 1}),` +
      ` table[data-tx-keep="${keep}"] > tbody > tr:not(.tx-detail) > :nth-child(n+${keep + 1}) { display: none; } }\n`
    ));
  }

  function headerCells(table) {
    const rows = table.tHead ? table.tHead.rows : [];
    return rows.length ? Array.from(rows[rows.length - 1].cells) : [];
  }

  function labelOf(th) {
    // "P_HR" is the pitching HR column; the group heading already says so.
    return (th.textContent || '').replace(/\s+/g, ' ').trim().replace(/^P_/, '');
  }

  function groupsFor(cfg, table) {
    let groups = [];
    try { groups = (cfg.groups && cfg.groups(table)) || []; } catch (e) { groups = []; }
    return groups.filter(g => g && g.start && g.end);
  }

  function groupLabel(groups, col) {
    const g = groups.find(x => col >= x.start && col <= x.end);
    return g ? g.label : '';
  }

  /* ---- picker: one extra column of the reader's choosing ---- */

  function pickKey(cfg) { return 'fbp_tx_pick:' + cfg.selector; }

  function applyPick(table, col) {
    const id = table.dataset.txId;
    let rule = document.getElementById('fbp-tx-pick-' + id);
    if (!rule) {
      rule = document.createElement('style');
      rule.id = 'fbp-tx-pick-' + id;
      document.head.appendChild(rule);
    }
    rule.textContent = col
      ? `@media (max-width: 768px) {` +
        ` table[data-tx-id="${id}"] > thead > tr:last-child > :nth-child(${col}),` +
        ` table[data-tx-id="${id}"] > tbody > tr:not(.tx-detail) > :nth-child(${col}) { display: table-cell; } }`
      : '';
    table.dataset.txPick = col ? String(col) : '';
  }

  function buildPicker(cfg, table) {
    const heads = headerCells(table);
    if (heads.length <= cfg.keep) return;
    const groups = groupsFor(cfg, table);

    let bar = table._txBar;
    if (!bar || !bar.isConnected) {
      bar = document.createElement('div');
      bar.className = 'tx-bar';
      const anchor = table.closest('[class*="wrapper"], [class*="scroll"]') || table;
      anchor.parentNode.insertBefore(bar, anchor);
      table._txBar = bar;
    }

    let saved = '';
    try { saved = localStorage.getItem(pickKey(cfg)) || ''; } catch (e) { saved = ''; }

    let options = '<option value="">Key columns only</option>';
    let current = '';
    let chosenCol = 0;
    heads.forEach((th, i) => {
      const col = i + 1;
      if (col <= cfg.keep) return;
      const g = groupLabel(groups, col);
      if (g !== current) {
        if (current) options += '</optgroup>';
        if (g) options += `<optgroup label="${g}">`;
        current = g;
      }
      const label = labelOf(th);
      const value = (g ? g + ':' : '') + label;
      const selected = saved && saved === value;
      if (selected) chosenCol = col;
      options += `<option value="${value}" data-col="${col}"${selected ? ' selected' : ''}>${label}</option>`;
    });
    if (current) options += '</optgroup>';

    const hint = cfg.expand === false ? '' : '<span class="tx-hint">Tap a row for every column</span>';
    bar.innerHTML = `<label class="tx-pick"><span class="tx-pick-label">Show</span><select class="tx-pick-select" aria-label="Extra column to show">${options}</select></label>${hint}`;
    const select = bar.querySelector('select');
    select.addEventListener('change', () => {
      const opt = select.selectedOptions[0];
      const col = opt ? parseInt(opt.dataset.col, 10) || 0 : 0;
      try { localStorage.setItem(pickKey(cfg), select.value); } catch (e) { /* private mode */ }
      applyPick(table, col);
    });
    applyPick(table, chosenCol);
  }

  /* ---- tap a row: every hidden column underneath ---- */

  function closeDetail(row) {
    const next = row.nextElementSibling;
    if (next && next.classList.contains('tx-detail')) next.remove();
    row.classList.remove('tx-open');
    row.setAttribute('aria-expanded', 'false');
  }

  function openTableDetail(cfg, table, row) {
    const heads = headerCells(table);
    const groups = groupsFor(cfg, table);
    const picked = parseInt(table.dataset.txPick, 10) || 0;
    let html = '';
    let current = null;
    Array.from(row.cells).forEach((cell, i) => {
      const col = i + 1;
      if (col <= cfg.keep || col === picked) return;
      const g = groupLabel(groups, col);
      if (g !== current) {
        if (current !== null) html += '</div>';
        html += g ? `<div class="tx-group-label">${g}</div>` : '';
        html += '<div class="tx-grid">';
        current = g;
      }
      const label = heads[i] ? labelOf(heads[i]) : '';
      const flags = Array.from(cell.classList).filter(c => /leader|risk|hot/.test(c)).join(' ');
      html += `<div class="tx-item ${flags}"><span class="tx-l">${label}</span><span class="tx-v">${cell.innerHTML}</span></div>`;
    });
    if (current !== null) html += '</div>';
    if (!html) return;

    const detail = document.createElement('tr');
    detail.className = 'tx-detail';
    detail.innerHTML = `<td colspan="${row.cells.length}">${html}</td>`;
    row.after(detail);
    row.classList.add('tx-open');
    row.setAttribute('aria-expanded', 'true');
  }

  function openRowDetail(cfg, row) {
    const cells = cfg.cells(row) || [];
    const labels = cfg.labels(row) || [];
    if (!cells.length) return;
    let html = '<div class="tx-grid">';
    cells.forEach((cell, i) => {
      const flags = Array.from(cell.classList).filter(c => /hot|dim/.test(c)).join(' ');
      html += `<div class="tx-item ${flags}"><span class="tx-l">${labels[i] || ''}</span><span class="tx-v">${cell.innerHTML}</span></div>`;
    });
    html += '</div>';
    const detail = document.createElement('div');
    detail.className = 'tx-detail tx-detail-block';
    detail.innerHTML = html;
    row.after(detail);
    row.classList.add('tx-open');
    row.setAttribute('aria-expanded', 'true');
  }

  document.addEventListener('click', (e) => {
    if (!PHONE.matches) return;
    if (e.target.closest(INTERACTIVE)) return;
    if (e.target.closest('.tx-detail')) return;

    const tr = e.target.closest('tbody > tr');
    if (tr) {
      const table = tr.closest('table[data-tx-id]');
      const cfg = table && tableConfigs.find(c => c.selector === table.dataset.txSelector);
      if (cfg && cfg.expand !== false && tr.cells.length > cfg.keep) {
        if (tr.classList.contains('tx-open')) closeDetail(tr);
        else openTableDetail(cfg, table, tr);
        return;
      }
    }

    for (const cfg of rowConfigs) {
      const row = e.target.closest(cfg.row);
      if (!row) continue;
      if (row.classList.contains('tx-open')) closeDetail(row);
      else openRowDetail(cfg, row);
      return;
    }
  });

  /* ---- find registered tables as pages render them ---- */

  function scan() {
    tableConfigs.forEach(cfg => {
      document.querySelectorAll(cfg.selector).forEach(table => {
        const cols = headerCells(table).length;
        if (!cols) return;
        if (table.dataset.txId && table.dataset.txCols === String(cols)) return;
        if (!table.dataset.txId) table.dataset.txId = String(nextId++);
        table.dataset.txSelector = cfg.selector;
        table.dataset.txKeep = String(cfg.keep);
        table.dataset.txCols = String(cols);
        if (cfg.expand !== false) table.classList.add('tx-expandable');
        addKeepRule(cfg.keep);
        if (cfg.pick) buildPicker(cfg, table);
      });
    });
    rowConfigs.forEach(cfg => {
      document.querySelectorAll(cfg.row).forEach(row => row.classList.add('tx-row-expandable'));
    });
  }

  let scanQueued = false;
  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(() => { scanQueued = false; scan(); });
  }

  function start() {
    scan();
    new MutationObserver(queueScan).observe(document.body, { childList: true, subtree: true });
  }

  window.FBPTableExpand = {
    table(cfg) { tableConfigs.push(cfg); if (document.body) queueScan(); },
    rows(cfg) { rowConfigs.push(cfg); if (document.body) queueScan(); },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();

  /* ---- the tables this applies to ---- */

  // Standings: rank, team, record, games back, opponent and score stay.
  window.FBPTableExpand.table({
    selector: '.standings-table',
    keep: 6,
    pick: true,
    groups(table) {
      const heads = headerCells(table);
      const bat = heads.findIndex(th => th.classList.contains('th-bat-start')) + 1;
      let pitch = heads.findIndex(th => th.classList.contains('th-pitch-start')) + 1;
      // The pitching marker is not always present; fall back to the
      // first pitching category by name.
      if (!pitch) pitch = heads.findIndex(th => /^(APP|IP)$/.test(labelOf(th))) + 1;
      if (!bat || !pitch) return [];
      return [
        { label: 'Batting', start: bat, end: pitch - 1 },
        { label: 'Pitching', start: pitch, end: heads.length },
      ];
    },
  });

  // Keeper draft pool: a row tap already opens the player panel, so this
  // table only gets the key columns and the stat picker.
  window.FBPTableExpand.table({
    selector: '.keeper-stats-table',
    keep: 5,
    pick: true,
    expand: false,
    groups(table) {
      const first = table.tHead && table.tHead.rows[0];
      if (!first || table.tHead.rows.length < 2) return [];
      const groups = [];
      let col = 1;
      Array.from(first.cells).forEach(th => {
        const span = th.colSpan || 1;
        const label = labelOf(th);
        if (label) {
          groups.push({
            label: label.charAt(0) + label.slice(1).toLowerCase(),
            start: col,
            end: col + span - 1,
          });
        }
        col += span;
      });
      return groups;
    },
  });

  // Dashboard lineup and bench: stats live in a strip of <span>s.
  window.FBPTableExpand.rows({
    row: '.lb-player-row',
    cells: row => Array.from(row.querySelectorAll('.lb-row-stats > span')),
    labels(row) {
      let el = row.previousElementSibling;
      while (el && !el.classList.contains('lb-header-row')) el = el.previousElementSibling;
      return el ? Array.from(el.querySelectorAll('.lb-hdr-stats > span')).map(s => s.textContent.trim()) : [];
    },
  });
})();
