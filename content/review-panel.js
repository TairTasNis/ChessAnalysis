// content/review-panel.js - Chess.com-style "Анализ партии" panel with Lite / Full engine selector

(function () {
  'use strict';

  let panelEl = null;
  let state = {
    open: false,
    running: false,
    flavor: 'lite',
    depth: 14,
    reviewId: 0,
    progress: 0,
    total: 0,
    summary: null,
    filterKey: null,
    error: ''
  };
  let callbacks = {
    onStart: null,
    onCancel: null
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function ensurePanel() {
    if (panelEl && document.body.contains(panelEl)) return panelEl;
    if (panelEl) panelEl.remove();

    panelEl = document.createElement('div');
    panelEl.id = 'sf19-review-panel';
    panelEl.className = 'sf19-review-hidden';
    document.body.appendChild(panelEl);
    return panelEl;
  }

  function renderGraph(points) {
    if (!Array.isArray(points) || points.length < 2) {
      return '<div class="sf19-rv-graph-empty">Недостаточно ходов для графика</div>';
    }
    const W = 316;
    const H = 74;
    const n = points.length - 1;

    const coords = points.map((pt, i) => {
      const x = (i / n) * W;
      const y = (1 - Math.max(0, Math.min(1, pt.wp))) * H;
      return { x, y, pt };
    });

    const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const whiteArea = `${linePath} L${W},${H} L0,${H} Z`;
    const dots = coords
      .filter((c) => c.pt.color && (c.pt.color === '##')) // reserved
      .map(() => '')
      .join('');

    return `
      <svg class="sf19-rv-graph" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <rect x="0" y="0" width="${W}" height="${H}" fill="#2b2926"/>
        <path d="${whiteArea}" fill="#f0eee9" fill-opacity="0.92"/>
        <line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" stroke="rgba(129,182,76,0.5)" stroke-width="1" stroke-dasharray="3,3"/>
        <path d="${linePath}" fill="none" stroke="#81b64c" stroke-width="1.6"/>
        ${dots}
      </svg>
    `;
  }

  function render() {
    const el = ensurePanel();
    el.classList.toggle('sf19-review-hidden', !state.open);
    if (!state.open) return;

    const classifier = window.__SF19Classifier;
    const order = classifier ? classifier.ORDER : [];
    const meta = classifier ? classifier.META : {};
    const summary = state.summary;

    const pct = state.total > 0 ? Math.round((state.progress / state.total) * 100) : 0;

    let countsHtml = '';
    if (summary) {
      countsHtml = order.map((key) => {
        const m = meta[key];
        const w = summary.whiteCounts[key] || 0;
        const b = summary.blackCounts[key] || 0;
        const active = state.filterKey === key ? 'sf19-rv-row-active' : '';
        return `
          <button type="button" class="sf19-rv-row ${active}" data-filter="${key}" title="Показать только: ${escapeHtml(m.label)}">
            <span class="sf19-rv-row-name">${escapeHtml(m.label)}</span>
            <span class="sf19-rv-row-num" style="color:${m.color}">${w}</span>
            <span class="sf19-rv-row-icon">${m.svg}</span>
            <span class="sf19-rv-row-num" style="color:${m.color}">${b}</span>
          </button>
        `;
      }).join('');
    } else {
      countsHtml = order.map((key) => {
        const m = meta[key];
        return `
          <div class="sf19-rv-row sf19-rv-row-dim">
            <span class="sf19-rv-row-name">${escapeHtml(m.label)}</span>
            <span class="sf19-rv-row-num" style="color:${m.color}">–</span>
            <span class="sf19-rv-row-icon">${m.svg}</span>
            <span class="sf19-rv-row-num" style="color:${m.color}">–</span>
          </div>
        `;
      }).join('');
    }

    let movesHtml = '';
    if (summary && summary.moves.length > 0) {
      const filtered = state.filterKey
        ? summary.moves.filter((mv) => mv.classification.key === state.filterKey)
        : summary.moves;

      if (filtered.length === 0) {
        movesHtml = `<div class="sf19-rv-empty">Нет ходов в этой категории</div>`;
      } else {
        movesHtml = filtered.map((mv) => {
          const prefix = mv.color === 'w' ? `${mv.moveNumber}.` : `${mv.moveNumber}...`;
          const c = mv.classification;
          const alt = c.bestUci && c.key !== 'best' && c.key !== 'book' && c.key !== 'brilliant' && c.key !== 'great'
            ? `<span class="sf19-rv-best">лучше: ${escapeHtml(c.bestUci)}</span>`
            : '';
          return `
            <div class="sf19-rv-move">
              <span class="sf19-rv-move-icon">${c.svg}</span>
              <span class="sf19-rv-move-san"><b>${prefix} ${escapeHtml(mv.san)}</b></span>
              <span class="sf19-rv-move-label" style="color:${c.color}">${escapeHtml(c.label)}</span>
              <span class="sf19-rv-move-eval">${escapeHtml(mv.evalText)}</span>
              ${alt}
            </div>
          `;
        }).join('');
      }
    }

    el.innerHTML = `
      <div class="sf19-rv-header">
        <div class="sf19-rv-title">
          <span class="sf19-rv-star">${meta.best ? meta.best.svg : ''}</span>
          <span>Анализ партии</span>
        </div>
        <button type="button" class="sf19-rv-close" id="sf19-rv-close" title="Закрыть">✕</button>
      </div>

      <div class="sf19-rv-controls">
        <div class="sf19-rv-engine-toggle">
          <button type="button" class="sf19-rv-eng-btn ${state.flavor === 'lite' ? 'active' : ''}" data-flavor="lite">
            <strong>Lite</strong><span>быстро</span>
          </button>
          <button type="button" class="sf19-rv-eng-btn ${state.flavor === 'full' ? 'active' : ''}" data-flavor="full">
            <strong>Full</strong><span>макс. сила</span>
          </button>
        </div>
        <select id="sf19-rv-depth" class="sf19-rv-depth" ${state.running ? 'disabled' : ''}>
          <option value="11" ${state.depth === 11 ? 'selected' : ''}>Быстро (d11)</option>
          <option value="14" ${state.depth === 14 ? 'selected' : ''}>Стандарт (d14)</option>
          <option value="17" ${state.depth === 17 ? 'selected' : ''}>Глубоко (d17)</option>
        </select>
        ${
          state.running
            ? `<button type="button" id="sf19-rv-stop" class="sf19-rv-btn sf19-rv-btn-stop">Стоп</button>`
            : `<button type="button" id="sf19-rv-start" class="sf19-rv-btn sf19-rv-btn-go">${summary ? 'Повторить' : 'Анализировать'}</button>`
        }
      </div>

      ${state.running ? `
        <div class="sf19-rv-progress-wrap">
          <div class="sf19-rv-progress-bar"><div class="sf19-rv-progress-fill" style="width:${pct}%"></div></div>
          <div class="sf19-rv-progress-text">Анализ позиции ${state.progress} / ${state.total} (${pct}%) · SF19 ${state.flavor === 'full' ? 'Full' : 'Lite'}</div>
        </div>
      ` : ''}

      ${state.error ? `<div class="sf19-rv-error">${escapeHtml(state.error)}</div>` : ''}

      <div class="sf19-rv-acc-row">
        <div class="sf19-rv-acc-card sf19-rv-acc-white">
          <span class="sf19-rv-acc-side">Белые</span>
          <span class="sf19-rv-acc-val">${summary ? `${summary.whiteAccuracy}%` : '—'}</span>
          <span class="sf19-rv-acc-rating">${summary ? `~${summary.whiteRating}` : ''}</span>
        </div>
        <div class="sf19-rv-acc-card sf19-rv-acc-black">
          <span class="sf19-rv-acc-side">Чёрные</span>
          <span class="sf19-rv-acc-val">${summary ? `${summary.blackAccuracy}%` : '—'}</span>
          <span class="sf19-rv-acc-rating">${summary ? `~${summary.blackRating}` : ''}</span>
        </div>
      </div>

      ${summary ? `<div class="sf19-rv-graph-wrap">${renderGraph(summary.graphPoints)}</div>` : ''}

      <div class="sf19-rv-table">
        ${countsHtml}
      </div>

      ${summary ? `
        <div class="sf19-rv-moves-header">
          <span>${state.filterKey ? `Фильтр: ${escapeHtml(meta[state.filterKey]?.label || '')}` : `Все ходы (${summary.moves.length})`}</span>
          ${state.filterKey ? `<button type="button" id="sf19-rv-clear-filter" class="sf19-rv-link">Сбросить</button>` : ''}
        </div>
        <div class="sf19-rv-moves-list">${movesHtml}</div>
      ` : ''}
    `;

    // Bind events
    el.querySelector('#sf19-rv-close')?.addEventListener('click', () => {
      state.open = false;
      render();
    });

    for (const btn of el.querySelectorAll('.sf19-rv-eng-btn')) {
      btn.addEventListener('click', () => {
        if (state.running) return;
        state.flavor = btn.dataset.flavor === 'full' ? 'full' : 'lite';
        render();
      });
    }

    el.querySelector('#sf19-rv-depth')?.addEventListener('change', (e) => {
      state.depth = parseInt(e.target.value, 10) || 14;
    });

    el.querySelector('#sf19-rv-start')?.addEventListener('click', () => {
      state.error = '';
      state.filterKey = null;
      if (callbacks.onStart) callbacks.onStart(state.flavor, state.depth);
    });

    el.querySelector('#sf19-rv-stop')?.addEventListener('click', () => {
      if (callbacks.onCancel) callbacks.onCancel();
    });

    el.querySelector('#sf19-rv-clear-filter')?.addEventListener('click', () => {
      state.filterKey = null;
      render();
    });

    for (const row of el.querySelectorAll('button.sf19-rv-row')) {
      row.addEventListener('click', () => {
        const key = row.dataset.filter;
        state.filterKey = state.filterKey === key ? null : key;
        render();
      });
    }
  }

  function open(defaultFlavor = 'lite') {
    if (!state.running && !state.summary) {
      state.flavor = defaultFlavor === 'full' ? 'full' : 'lite';
    }
    state.open = true;
    render();
  }

  function close() {
    state.open = false;
    render();
  }

  function setHandlers({ onStart, onCancel }) {
    callbacks.onStart = onStart;
    callbacks.onCancel = onCancel;
  }

  function setProgress(progress, total, partialSummary) {
    state.running = true;
    state.progress = progress;
    state.total = total;
    if (partialSummary) state.summary = partialSummary;
    render();
  }

  function setDone(summary) {
    state.running = false;
    state.progress = state.total;
    state.summary = summary;
    render();
  }

  function setCancelled() {
    state.running = false;
    render();
  }

  function setError(message) {
    state.running = false;
    state.error = message || 'Ошибка анализа';
    render();
  }

  window.__SF19ReviewPanel = {
    open,
    close,
    setHandlers,
    setProgress,
    setDone,
    setCancelled,
    setError,
    isOpen: () => state.open
  };
})();
