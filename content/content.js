// content/content.js - Eval Bar (left of board, never overlapping native bar), Green Best-Move Highlight,
// Real-Time Chess.com-style Move Classification Badges, and Game Review Launcher.

(function () {
  'use strict';

  const parser = window.__SF19Parser;
  const classifier = window.__SF19Classifier;
  const reviewPanel = window.__SF19ReviewPanel;
  if (!parser) return;

  let settings = {
    enabled: true,
    engineFlavor: 'lite',
    depth: 16,
    movetime: 1200,
    showBestMove: true,
    showMoveBadges: true,
    showBestLine: true,
    barWidth: 26
  };

  let engineStatus = { state: 'idle', version: 'Stockfish 19', flavor: null, message: '' };
  let port = null;
  let reconnectTimer = null;

  let boardEl = null;
  let resizeObserver = null;
  let boardMutationObserver = null;
  let docMutationObserver = null;
  let analyzeDebounceTimer = null;
  let positionRaf = null;

  let lastFenSent = null;
  let lastDiagnostic = '';
  let currentMode = { allowed: true, mode: 'unknown', label: '' };
  let currentFlipped = false;
  let currentEval = null;
  let currentTerminal = null;
  let currentPos = null;
  let currentBadge = null; // { toSquare, classification }

  // Store last known eval per FEN so when a move is played we immediately classify it!
  const localEvalByFen = new Map();

  // Active Game Review state
  let activeReviewId = 0;
  let activeReviewHistory = null;
  let activeReviewEvals = [];

  // DOM elements
  let rootEl = null;
  let trackEl = null;
  let whiteEl = null;
  let midlineEl = null;
  let scoreEl = null;
  let pulseEl = null;
  let tooltipEl = null;
  let reviewFabEl = null;

  // Board overlay elements
  let overlayEl = null;
  let bestFromEl = null;
  let bestToEl = null;
  let arrowSvgEl = null;
  let badgeWrapEl = null;
  let badgeRingEl = null;
  let badgeIconEl = null;

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function createBarUi() {
    if (rootEl && document.body.contains(rootEl)) return;
    if (rootEl) rootEl.remove();
    if (reviewFabEl) reviewFabEl.remove();
    if (overlayEl) overlayEl.remove();

    rootEl = document.createElement('div');
    rootEl.id = 'sf19-eval-bar-root';
    rootEl.classList.add('sf19-hidden');

    trackEl = document.createElement('div');
    trackEl.id = 'sf19-eval-bar-track';

    whiteEl = document.createElement('div');
    whiteEl.id = 'sf19-eval-bar-white';

    midlineEl = document.createElement('div');
    midlineEl.id = 'sf19-eval-bar-midline';

    scoreEl = document.createElement('div');
    scoreEl.id = 'sf19-eval-bar-score';
    scoreEl.textContent = '0.0';

    pulseEl = document.createElement('div');
    pulseEl.id = 'sf19-eval-bar-pulse';

    tooltipEl = document.createElement('div');
    tooltipEl.id = 'sf19-eval-bar-tooltip';

    trackEl.appendChild(whiteEl);
    trackEl.appendChild(midlineEl);
    trackEl.appendChild(scoreEl);
    trackEl.appendChild(pulseEl);
    rootEl.appendChild(trackEl);
    rootEl.appendChild(tooltipEl);
    document.body.appendChild(rootEl);

    // Floating "Анализ" button
    reviewFabEl = document.createElement('button');
    reviewFabEl.id = 'sf19-review-fab';
    reviewFabEl.type = 'button';
    reviewFabEl.classList.add('sf19-hidden');
    reviewFabEl.title = 'Открыть полный анализ партии (как на Chess.com)';
    const starSvg = classifier?.META?.best?.svg || '';
    reviewFabEl.innerHTML = `${starSvg}<span>Анализ партии</span>`;
    reviewFabEl.addEventListener('click', (e) => {
      e.stopPropagation();
      openReviewModal();
    });
    document.body.appendChild(reviewFabEl);

    // Board overlay (green best-move highlight + arrow + live move classification badge)
    overlayEl = document.createElement('div');
    overlayEl.id = 'sf19-board-overlay';
    overlayEl.classList.add('sf19-hidden');

    bestFromEl = document.createElement('div');
    bestFromEl.className = 'sf19-sq-hl sf19-sq-best-from';
    bestFromEl.style.display = 'none';

    bestToEl = document.createElement('div');
    bestToEl.className = 'sf19-sq-hl sf19-sq-best-to';
    bestToEl.style.display = 'none';

    arrowSvgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrowSvgEl.id = 'sf19-best-arrow-svg';
    arrowSvgEl.setAttribute('viewBox', '0 0 800 800');

    badgeWrapEl = document.createElement('div');
    badgeWrapEl.className = 'sf19-move-badge-wrap';
    badgeWrapEl.style.display = 'none';

    badgeRingEl = document.createElement('div');
    badgeRingEl.className = 'sf19-move-badge-ring';

    badgeIconEl = document.createElement('div');
    badgeIconEl.className = 'sf19-move-badge-icon';

    badgeWrapEl.appendChild(badgeRingEl);
    badgeWrapEl.appendChild(badgeIconEl);

    overlayEl.appendChild(bestFromEl);
    overlayEl.appendChild(bestToEl);
    overlayEl.appendChild(arrowSvgEl);
    overlayEl.appendChild(badgeWrapEl);
    document.body.appendChild(overlayEl);

    updateTooltip();
  }

  function uciSquareToVisualGrid(sq, flipped) {
    if (!sq || sq.length < 2) return null;
    const f = sq.charCodeAt(0) - 97; // 0..7 (a..h)
    const rankNum = parseInt(sq[1], 10); // 1..8
    if (f < 0 || f > 7 || rankNum < 1 || rankNum > 8) return null;
    const col = flipped ? 7 - f : f;
    const row = flipped ? rankNum - 1 : 8 - rankNum;
    return { col, row };
  }

  function renderBestMoveOverlay() {
    if (!overlayEl || !bestFromEl || !bestToEl || !arrowSvgEl) return;

    const showBest =
      settings.enabled &&
      settings.showBestMove &&
      currentMode.allowed &&
      !currentTerminal &&
      currentEval &&
      typeof currentEval.bestmove === 'string' &&
      currentEval.bestmove.length >= 4;

    if (!showBest) {
      bestFromEl.style.display = 'none';
      bestToEl.style.display = 'none';
      arrowSvgEl.innerHTML = '';
      return;
    }

    const uci = currentEval.bestmove;
    const fromSq = uci.slice(0, 2);
    const toSq = uci.slice(2, 4);
    const from = uciSquareToVisualGrid(fromSq, currentFlipped);
    const to = uciSquareToVisualGrid(toSq, currentFlipped);
    if (!from || !to) {
      bestFromEl.style.display = 'none';
      bestToEl.style.display = 'none';
      arrowSvgEl.innerHTML = '';
      return;
    }

    bestFromEl.style.left = `${from.col * 12.5}%`;
    bestFromEl.style.top = `${from.row * 12.5}%`;
    bestFromEl.style.display = 'block';

    bestToEl.style.left = `${to.col * 12.5}%`;
    bestToEl.style.top = `${to.row * 12.5}%`;
    bestToEl.style.display = 'block';

    // Sleek green SVG arrow from center of `from` to center of `to`
    const x1 = from.col * 100 + 50;
    const y1 = from.row * 100 + 50;
    const x2 = to.col * 100 + 50;
    const y2 = to.row * 100 + 50;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const startX = x1 + (dx / len) * 14;
    const startY = y1 + (dy / len) * 14;
    const endX = x2 - (dx / len) * 26;
    const endY = y2 - (dy / len) * 26;

    arrowSvgEl.innerHTML = `
      <defs>
        <marker id="sf19-arrow-head" markerWidth="3.2" markerHeight="3.2" refX="1.8" refY="1.6" orient="auto">
          <polygon points="0 0, 3.2 1.6, 0 3.2" fill="rgba(129, 182, 76, 0.88)" />
        </marker>
      </defs>
      <line x1="${startX}" y1="${startY}" x2="${endX}" y2="${endY}"
            stroke="rgba(129, 182, 76, 0.78)" stroke-width="11" stroke-linecap="round"
            marker-end="url(#sf19-arrow-head)" />
    `;
  }

  function renderMoveBadge() {
    if (!badgeWrapEl || !badgeRingEl || !badgeIconEl) return;

    const show =
      settings.enabled &&
      settings.showMoveBadges &&
      currentMode.allowed &&
      currentBadge &&
      currentBadge.toSquare &&
      currentBadge.classification;

    if (!show) {
      badgeWrapEl.style.display = 'none';
      return;
    }

    const pos = uciSquareToVisualGrid(currentBadge.toSquare, currentFlipped);
    if (!pos) {
      badgeWrapEl.style.display = 'none';
      return;
    }

    const cls = currentBadge.classification;
    badgeWrapEl.style.left = `${pos.col * 12.5}%`;
    badgeWrapEl.style.top = `${pos.row * 12.5}%`;
    badgeWrapEl.style.display = 'block';
    badgeRingEl.style.boxShadow = `inset 0 0 0 3px ${cls.color}`;
    badgeIconEl.innerHTML = cls.svg;
    badgeIconEl.title = `${cls.label}`;
  }

  function cpToWhitePercent(cp) {
    const winProb = 2 / (1 + Math.exp(-0.00368208 * cp)) - 1;
    const pct = 50 + 50 * winProb;
    return Math.max(3, Math.min(97, pct));
  }

  function formatScore(ev, terminal) {
    if (terminal) {
      if (terminal.type === 'checkmate') {
        return { text: terminal.winner === 'w' ? '1-0' : '0-1', whitePct: terminal.winner === 'w' ? 100 : 0, whiteWinning: terminal.winner === 'w' };
      }
      return { text: '½-½', whitePct: 50, whiteWinning: true };
    }
    if (!ev) return { text: '...', whitePct: 50, whiteWinning: true };
    if (ev.scoreType === 'mate' && typeof ev.mate === 'number') {
      if (ev.mate === 0) return { text: '#', whitePct: 50, whiteWinning: true };
      const absM = Math.abs(ev.mate);
      return {
        text: ev.mate > 0 ? `M${absM}` : `-M${absM}`,
        whitePct: ev.mate > 0 ? 100 : 0,
        whiteWinning: ev.mate > 0
      };
    }
    if (ev.scoreType === 'cp' && typeof ev.cp === 'number') {
      const pawns = ev.cp / 100;
      const absP = Math.abs(pawns);
      let text;
      if (absP < 0.05) text = '0.0';
      else if (absP >= 10) text = `${pawns > 0 ? '+' : '-'}${Math.round(absP)}`;
      else text = `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
      return { text, whitePct: cpToWhitePercent(ev.cp), whiteWinning: ev.cp >= 0 };
    }
    return { text: '0.0', whitePct: 50, whiteWinning: true };
  }

  function renderEval() {
    if (!rootEl) return;

    rootEl.classList.toggle('sf19-flipped', currentFlipped);
    rootEl.classList.toggle('sf19-paused', !currentMode.allowed);
    rootEl.classList.toggle('sf19-loading', currentMode.allowed && engineStatus.state === 'loading');
    rootEl.classList.toggle('sf19-searching', currentMode.allowed && engineStatus.state === 'searching');

    if (!currentMode.allowed) {
      whiteEl.style.height = '50%';
      scoreEl.textContent = 'FP';
      scoreEl.className = 'sf19-score-top';
      renderBestMoveOverlay();
      renderMoveBadge();
      updateTooltip();
      return;
    }

    const { text, whitePct, whiteWinning } = formatScore(currentEval, currentTerminal);
    whiteEl.style.height = `${whitePct.toFixed(2)}%`;
    scoreEl.textContent = text;

    const onWhite = whiteWinning;
    const positionClass = !currentFlipped
      ? (onWhite ? 'sf19-score-bottom' : 'sf19-score-top')
      : (onWhite ? 'sf19-score-top' : 'sf19-score-bottom');
    scoreEl.className = `${positionClass} ${onWhite ? 'sf19-on-white' : 'sf19-on-black'}`;

    renderBestMoveOverlay();
    renderMoveBadge();
    updateTooltip();
  }

  function formatNps(nps) {
    if (!nps || nps <= 0) return '';
    if (nps >= 1e6) return `${(nps / 1e6).toFixed(2)}M n/s`;
    if (nps >= 1e3) return `${Math.round(nps / 1e3)}k n/s`;
    return `${nps} n/s`;
  }

  function updateTooltip() {
    if (!tooltipEl) return;

    const flavorLabel =
      engineStatus.flavor === 'lite' ? 'SF19 Lite' :
      engineStatus.flavor === 'full' ? 'SF19 Full' : 'Stockfish 19';

    if (!currentMode.allowed) {
      tooltipEl.innerHTML =
        `<div class="sf19-tt-header"><span>Stockfish 19</span><span class="sf19-tt-badge sf19-badge-paused">Пауза</span></div>` +
        `<div class="sf19-tt-row">Отключено во время активной партии против человека (Fair Play).</div>`;
      return;
    }

    let statusLine = '';
    if (engineStatus.state === 'loading') {
      statusLine = `<div class="sf19-tt-row">${escapeHtml(engineStatus.message || 'Загрузка движка...')}</div>`;
    } else if (engineStatus.state === 'error') {
      statusLine = `<div class="sf19-tt-row" style="color:#ff8a80;">Ошибка: ${escapeHtml(engineStatus.message || 'unknown')}</div>`;
    } else if (currentTerminal) {
      statusLine = `<div class="sf19-tt-row">${currentTerminal.type === 'checkmate' ? 'Мат на доске' : 'Пат (ничья)'}</div>`;
    } else if (currentEval) {
      const npsText = formatNps(currentEval.nps);
      const sel = currentEval.seldepth ? `/${currentEval.seldepth}` : '';
      const bestTxt = currentEval.bestmove ? ` · Лучший: <b>${escapeHtml(currentEval.bestmove)}</b>` : '';
      statusLine = `<div class="sf19-tt-row">Глубина: <b>${currentEval.depth || 0}${sel}</b>${bestTxt}${npsText ? `<br>${npsText}` : ''}</div>`;
    } else if (engineStatus.state === 'searching') {
      statusLine = `<div class="sf19-tt-row">Идёт расчёт позиции...</div>`;
    } else if (lastDiagnostic) {
      statusLine = `<div class="sf19-tt-row" style="color:#ffd180;">${escapeHtml(lastDiagnostic)}</div>`;
    } else if (lastFenSent) {
      statusLine = `<div class="sf19-tt-row">Ожидание ответа движка...</div>`;
    } else {
      statusLine = `<div class="sf19-tt-row">Ожидание позиции...</div>`;
    }

    let badgeLine = '';
    if (currentBadge && currentBadge.classification) {
      const c = currentBadge.classification;
      badgeLine = `<div class="sf19-tt-row" style="margin-top:3px;color:${c.color};font-weight:700;">Последний ход: ${escapeHtml(c.label)}</div>`;
    }

    let pvHtml = '';
    if (settings.showBestLine && currentEval && currentEval.pv && !currentTerminal) {
      const shortPv = currentEval.pv.split(' ').slice(0, 6).join(' ');
      pvHtml = `<div class="sf19-tt-pv">Линия: ${escapeHtml(shortPv)}</div>`;
    }

    tooltipEl.innerHTML =
      `<div class="sf19-tt-header"><span>${escapeHtml(flavorLabel)}</span><span class="sf19-tt-badge">${escapeHtml(currentMode.label || 'Анализ')}</span></div>` +
      statusLine + badgeLine + pvHtml;
  }

  function schedulePositionBar() {
    if (positionRaf) return;
    positionRaf = requestAnimationFrame(() => {
      positionRaf = null;
      positionBar();
    });
  }

  function positionBar() {
    if (!rootEl) return;
    if (!settings.enabled || !boardEl || !document.body.contains(boardEl)) {
      rootEl.classList.add('sf19-hidden');
      if (reviewFabEl) reviewFabEl.classList.add('sf19-hidden');
      if (overlayEl) overlayEl.classList.add('sf19-hidden');
      return;
    }

    const rect = boardEl.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120 || rect.bottom < 0 || rect.top > window.innerHeight) {
      rootEl.classList.add('sf19-hidden');
      if (reviewFabEl) reviewFabEl.classList.add('sf19-hidden');
      if (overlayEl) overlayEl.classList.add('sf19-hidden');
      return;
    }

    // Place eval bar strictly to the left of Chess.com's own eval bar if present!
    const width = Math.max(18, Math.min(36, parseInt(settings.barWidth, 10) || 26));
    const nativeRect = parser.getNativeEvalBarRect ? parser.getNativeEvalBarRect(boardEl) : null;
    const anchorLeft = nativeRect ? nativeRect.left : rect.left;
    const leftPos = Math.max(4, Math.round(anchorLeft - width - 6));

    const visTop = Math.max(4, Math.round(rect.top));
    const visBottom = Math.min(window.innerHeight - 4, Math.round(rect.bottom));
    const visHeight = Math.max(80, visBottom - visTop);

    rootEl.style.width = `${width}px`;
    rootEl.style.height = `${visHeight}px`;
    rootEl.style.top = `${visTop}px`;
    rootEl.style.left = `${leftPos}px`;
    const fontSize = width <= 22 ? '8.5px' : width >= 30 ? '11px' : '9.5px';
    rootEl.style.setProperty('--sf19-font-size', fontSize);
    rootEl.classList.remove('sf19-hidden');

    // Position "Анализ партии" button cleanly without overlapping player usernames or clocks!
    if (reviewFabEl) {
      if (currentMode.allowed) {
        reviewFabEl.classList.remove('sf19-hidden');
        // Prefer the open space in the top player bar right to the left of the opponent's clock
        let placed = false;
        const topClock = document.querySelector('#board-layout-player-top .clock-component, .player-top .clock-component, .player-component .clock-component');
        if (topClock) {
          const cr = topClock.getBoundingClientRect();
          if (cr.width > 0 && cr.top >= -10 && cr.top < rect.top + 10) {
            const fabW = reviewFabEl.offsetWidth || 124;
            const targetLeft = Math.round(cr.left - fabW - 10);
            const targetTop = Math.round(cr.top + (cr.height - 26) / 2);
            if (targetLeft > rect.left + 140 && targetTop >= 4) {
              reviewFabEl.style.top = `${targetTop}px`;
              reviewFabEl.style.left = `${targetLeft}px`;
              placed = true;
            }
          }
        }
        if (!placed) {
          // Fallback: place below the bottom player bar (never covering the player's name)
          const bottomPlayer = document.querySelector('#board-layout-player-bottom, .player-bottom');
          const bpRect = bottomPlayer ? bottomPlayer.getBoundingClientRect() : null;
          if (bpRect && bpRect.bottom + 34 < window.innerHeight) {
            reviewFabEl.style.top = `${Math.round(bpRect.bottom + 6)}px`;
            reviewFabEl.style.left = `${Math.max(8, Math.round(rect.left))}px`;
          } else {
            // Compact top-right corner of the top bar above the board
            reviewFabEl.style.top = `${Math.max(6, Math.round(rect.top - 36))}px`;
            reviewFabEl.style.left = `${Math.max(rect.left + 150, Math.round(rect.right - 220))}px`;
          }
        }
      } else {
        reviewFabEl.classList.add('sf19-hidden');
      }
    }

    // Sync board overlay to exact board rect (even when partially scrolled)
    if (overlayEl) {
      if (currentMode.allowed) {
        overlayEl.style.left = `${Math.round(rect.left)}px`;
        overlayEl.style.top = `${Math.round(rect.top)}px`;
        overlayEl.style.width = `${Math.round(rect.width)}px`;
        overlayEl.style.height = `${Math.round(rect.height)}px`;
        overlayEl.classList.remove('sf19-hidden');
      } else {
        overlayEl.classList.add('sf19-hidden');
      }
    }
  }

  function updateRealtimeMoveBadge(pos, currEval) {
    if (!classifier || !pos || !pos.lastMove) {
      currentBadge = null;
      return;
    }

    const mv = pos.lastMove;
    const uciHist = pos.uciHistory || [];
    const plyIdx = Math.max(0, uciHist.length - 1);

    // Check opening book immediately even before Stockfish finishes!
    if (plyIdx < 12 && classifier.isBookSequence(uciHist)) {
      currentBadge = {
        toSquare: mv.to,
        classification: { ...classifier.META.book }
      };
      return;
    }

    // Look up eval of previous position (by reconstructing full history's fenBefore)
    const full = parser.getFullMoveHistory ? parser.getFullMoveHistory() : null;
    const matchingMove = full?.moves?.[plyIdx];
    const prevFen = matchingMove?.fenBefore || null;
    const prevEval = prevFen ? localEvalByFen.get(prevFen) : null;

    if (pos.terminal && pos.terminal.type === 'checkmate') {
      currentBadge = {
        toSquare: mv.to,
        classification: { ...classifier.META.best }
      };
      return;
    }

    if (!prevEval || !currEval) {
      return;
    }

    const cls = classifier.classifyMove({
      prevEval,
      currEval,
      playedUci: mv.uci,
      bestUci: prevEval.bestmove || null,
      isWhiteMove: mv.color === 'w',
      plyIndex: plyIdx,
      uciHistory: uciHist,
      materialSacrificed: mv.materialSacrificed || 0,
      isTerminalMate: false
    });

    currentBadge = {
      toSquare: mv.to,
      classification: cls
    };
  }

  function openReviewModal() {
    if (!reviewPanel) return;
    currentMode = parser.detectMode();
    if (!currentMode.allowed) return;
    reviewPanel.open(settings.engineFlavor || 'lite');
  }

  function startGameReview(flavor, depth) {
    if (!parser.getFullMoveHistory || !reviewPanel) return;
    const history = parser.getFullMoveHistory();
    if (!history || history.moves.length === 0) {
      reviewPanel.setError('Список ходов не найден. Откройте партию с историей ходов.');
      return;
    }

    activeReviewId++;
    activeReviewHistory = history;
    activeReviewEvals = new Array(history.fens.length).fill(null);

    connectPort();
    if (!port) {
      reviewPanel.setError('Нет связи с фоновым процессом. Обновите страницу (F5).');
      return;
    }

    reviewPanel.setProgress(0, history.fens.length, null);
    port.postMessage({
      type: 'REVIEW_START',
      reviewId: activeReviewId,
      fens: history.fens,
      flavor: flavor || settings.engineFlavor || 'lite',
      depth: depth || 14,
      movetime: flavor === 'full' ? 400 : 220
    });
  }

  function cancelGameReview() {
    activeReviewId++;
    if (port) {
      try { port.postMessage({ type: 'REVIEW_CANCEL' }); } catch { /* ignore */ }
    }
    if (reviewPanel) reviewPanel.setCancelled();
  }

  function connectPort() {
    if (port) return;
    try {
      port = chrome.runtime.connect({ name: 'chess-eval' });
      lastDiagnostic = '';
    } catch (err) {
      lastDiagnostic = 'Нет связи с расширением (обновите F5)';
      console.warn('[SF19 Eval] Failed to connect port:', err);
      return;
    }

    port.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'SETTINGS' && msg.settings) {
        const prevDepth = settings.depth;
        const prevFlavor = settings.engineFlavor;
        const prevEnabled = settings.enabled;
        const prevMoveTime = settings.movetime;
        settings = { ...settings, ...msg.settings };
        schedulePositionBar();
        if (!settings.enabled) {
          stopEngine();
          renderEval();
          return;
        }
        if (prevEnabled !== settings.enabled || prevDepth !== settings.depth || prevFlavor !== settings.engineFlavor || prevMoveTime !== settings.movetime) {
          lastFenSent = null;
          scheduleAnalyze(true);
        } else {
          renderEval();
        }
      } else if (msg.type === 'ENGINE_STATUS' && msg.status) {
        engineStatus = { ...engineStatus, ...msg.status };
        renderEval();
      } else if (msg.type === 'EVAL_UPDATE' && msg.data) {
        if (msg.data.fen && msg.data.scoreType !== 'terminal') {
          localEvalByFen.set(msg.data.fen, msg.data);
          if (localEvalByFen.size > 300) {
            localEvalByFen.delete(localEvalByFen.keys().next().value);
          }
        }
        if (lastFenSent && msg.data.fen && msg.data.fen !== lastFenSent) {
          return;
        }
        if (msg.data.scoreType === 'terminal') {
          if (currentTerminal) renderEval();
          return;
        }
        currentEval = msg.data;
        updateRealtimeMoveBadge(currentPos, currentEval);
        renderEval();
      } else if (msg.type === 'REVIEW_PROGRESS') {
        if (msg.reviewId !== activeReviewId || !activeReviewHistory || !reviewPanel) return;
        activeReviewEvals[msg.index] = msg.result;
        if (msg.fen && msg.result && msg.result.scoreType !== 'terminal') {
          localEvalByFen.set(msg.fen, msg.result);
        }
        const partial = classifier && msg.index >= 1
          ? classifier.summarizeReview(activeReviewHistory.moves.slice(0, msg.index), activeReviewEvals)
          : null;
        reviewPanel.setProgress(msg.index + 1, msg.total, partial);
      } else if (msg.type === 'REVIEW_DONE') {
        if (msg.reviewId !== activeReviewId || !activeReviewHistory || !reviewPanel) return;
        const summary = classifier
          ? classifier.summarizeReview(activeReviewHistory.moves, activeReviewEvals)
          : null;
        reviewPanel.setDone(summary);
        // Refresh current move badge from completed review
        if (currentPos && currentEval) {
          updateRealtimeMoveBadge(currentPos, currentEval);
          renderEval();
        }
      } else if (msg.type === 'REVIEW_ERROR') {
        if (msg.reviewId !== activeReviewId || !reviewPanel) return;
        reviewPanel.setError(msg.message);
      } else if (msg.type === 'OPEN_REVIEW_MODAL') {
        openReviewModal();
      } else if (msg.type === 'STOPPED') {
        renderEval();
      }
    });

    port.onDisconnect.addListener(() => {
      port = null;
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        if (document.visibilityState !== 'hidden' && boardEl) {
          connectPort();
          lastFenSent = null;
          scheduleAnalyze(true);
        }
      }, 1000);
    });
  }

  function stopEngine() {
    lastFenSent = null;
    if (port) {
      try { port.postMessage({ type: 'STOP' }); } catch { /* ignore */ }
    }
  }

  function analyzeNow(force = false) {
    if (!settings.enabled || !boardEl) return;

    currentMode = parser.detectMode();
    currentFlipped = parser.isBoardFlipped(boardEl);
    schedulePositionBar();

    if (!currentMode.allowed) {
      currentEval = null;
      currentTerminal = null;
      currentBadge = null;
      stopEngine();
      renderEval();
      return;
    }

    const pos = parser.getCurrentPosition(boardEl);
    if (!pos || !pos.fen) {
      const diag = parser.getDiagnostics ? parser.getDiagnostics(boardEl) : '';
      lastDiagnostic = `Позиция не распознана${diag ? ` (${diag})` : ''}`;
      renderEval();
      return;
    }
    lastDiagnostic = '';
    currentPos = pos;
    currentFlipped = pos.flipped;
    currentTerminal = pos.terminal;

    if (pos.terminal) {
      lastFenSent = pos.fen;
      currentEval = null;
      updateRealtimeMoveBadge(pos, null);
      stopEngine();
      renderEval();
      return;
    }

    if (!force && pos.fen === lastFenSent) {
      renderEval();
      return;
    }

    lastFenSent = pos.fen;
    // Show cached eval immediately if we have it for instant move scrubbing!
    currentEval = localEvalByFen.get(pos.fen) || null;
    currentBadge = null;
    updateRealtimeMoveBadge(pos, currentEval);
    renderEval();

    connectPort();
    if (port) {
      try {
        port.postMessage({
          type: 'ANALYZE',
          fen: pos.fen,
          force
        });
      } catch {
        port = null;
      }
    }
  }

  function scheduleAnalyze(force = false) {
    clearTimeout(analyzeDebounceTimer);
    // Snappy 20ms debounce so switching moves feels instantaneous
    analyzeDebounceTimer = setTimeout(() => {
      analyzeNow(force);
    }, force ? 10 : 20);
  }

  function attachToBoard(newBoard) {
    if (boardEl === newBoard) return;

    if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null; }
    if (boardMutationObserver) { boardMutationObserver.disconnect(); boardMutationObserver = null; }

    boardEl = newBoard;
    lastFenSent = null;
    currentEval = null;
    currentTerminal = null;
    currentBadge = null;

    if (!boardEl) {
      if (rootEl) rootEl.classList.add('sf19-hidden');
      if (reviewFabEl) reviewFabEl.classList.add('sf19-hidden');
      if (overlayEl) overlayEl.classList.add('sf19-hidden');
      stopEngine();
      return;
    }

    createBarUi();
    connectPort();

    resizeObserver = new ResizeObserver(() => schedulePositionBar());
    resizeObserver.observe(boardEl);

    boardMutationObserver = new MutationObserver(() => scheduleAnalyze(false));
    boardMutationObserver.observe(boardEl, {
      attributes: true,
      attributeFilter: ['class', 'orientation'],
      childList: true,
      subtree: true
    });
    const innerRoot = parser.getBoardRoot ? parser.getBoardRoot(boardEl) : null;
    if (innerRoot && innerRoot !== boardEl) {
      boardMutationObserver.observe(innerRoot, {
        attributes: true,
        attributeFilter: ['class'],
        childList: true,
        subtree: true
      });
    }
    const moveListEl = parser.findMoveListElement ? parser.findMoveListElement() : null;
    if (moveListEl) {
      boardMutationObserver.observe(moveListEl.shadowRoot || moveListEl, {
        attributes: true,
        attributeFilter: ['class'],
        childList: true,
        subtree: true
      });
    }

    schedulePositionBar();
    scheduleAnalyze(true);
  }

  function checkForBoard() {
    const found = parser.findMainBoard();
    if (found !== boardEl) {
      attachToBoard(found);
    } else if (found) {
      schedulePositionBar();
      scheduleAnalyze(false);
    }
  }

  function init() {
    if (reviewPanel) {
      reviewPanel.setHandlers({
        onStart: (flavor, depth) => startGameReview(flavor, depth),
        onCancel: () => cancelGameReview()
      });
    }

    chrome.storage.sync.get(settings).then((stored) => {
      settings = { ...settings, ...stored };
      createBarUi();
      checkForBoard();
    }).catch(() => {
      createBarUi();
      checkForBoard();
    });

    let lastUrl = location.href;
    docMutationObserver = new MutationObserver(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        lastFenSent = null;
        currentBadge = null;
        setTimeout(checkForBoard, 200);
        return;
      }
      if (!boardEl || !document.body.contains(boardEl)) {
        checkForBoard();
      }
    });
    docMutationObserver.observe(document.body, { childList: true, subtree: true });

    window.addEventListener('resize', schedulePositionBar, { passive: true });
    window.addEventListener('scroll', schedulePositionBar, { passive: true });

    document.addEventListener('click', () => scheduleAnalyze(false), { passive: true });
    document.addEventListener('keyup', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        scheduleAnalyze(false);
      }
    }, { passive: true });

    setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      checkForBoard();
    }, 1500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
