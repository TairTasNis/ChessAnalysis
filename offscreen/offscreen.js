// offscreen/offscreen.js - Fast Stockfish 19 Worker host with instant cancellation & batch Game Review

const ENGINE_FILES = {
  full: {
    js: 'engine/stockfish-19.js',
    wasm: 'engine/stockfish-19.wasm',
    label: 'Stockfish 19 Full',
    multiThreaded: true
  },
  lite: {
    js: 'engine/stockfish-19-lite.js',
    wasm: 'engine/stockfish-19-lite.wasm',
    label: 'Stockfish 19 Lite',
    multiThreaded: true
  },
  'lite-single': {
    js: 'engine/stockfish-19-lite-single.js',
    wasm: 'engine/stockfish-19-lite-single.wasm',
    label: 'Stockfish 19 Lite (1T)',
    multiThreaded: false
  }
};

let worker = null;
let currentFlavor = null; // 'full' | 'lite' | 'lite-single'
let engineVersion = 'Stockfish 19';
let uciReady = false;
let isSearching = false;
let stopTimer = null;
let loadWatchdogTimer = null;

let activeRequest = null;  // { mode: 'live'|'review', tabId, requestId, fen, sideSign, depth, movetime, aborted, lastEval, secondScore, multiPvLines }
let pendingRequest = null; // always holds the single latest live request (drops intermediate positions instantly)
let reviewQueue = null;    // { tabId, reviewId, fens, index, flavor, depth, movetime, threads, hash, cancelled }

let evalCache = new Map(); // key: `${flavor}:${fen}` -> eval payload
let currentOptions = {
  engineFlavor: 'lite',
  depth: 16,
  movetime: 1200,
  threads: 2,
  hash: 64
};
let lastEmittedMs = 0;

function emitStatus(state, message = '') {
  chrome.runtime.sendMessage({
    target: 'background',
    type: 'ENGINE_STATUS',
    status: {
      state,
      flavor: currentFlavor === 'full' ? 'full' : (currentFlavor ? 'lite' : null),
      version: engineVersion,
      crossOriginIsolated: Boolean(globalThis.crossOriginIsolated),
      message
    }
  }).catch(() => {});
}

function emitBg(msg) {
  chrome.runtime.sendMessage({ target: 'background', ...msg }).catch(() => {});
}

function clampThreads(requested) {
  const hw = navigator.hardwareConcurrency || 4;
  const maxSafe = Math.max(1, Math.min(8, hw));
  const val = parseInt(requested, 10);
  if (Number.isNaN(val)) return Math.min(2, maxSafe);
  return Math.max(1, Math.min(maxSafe, val));
}

function clampHash(requested, flavor) {
  const val = parseInt(requested, 10);
  const fallback = flavor === 'full' ? 64 : 32;
  if (Number.isNaN(val)) return fallback;
  return Math.max(16, Math.min(256, val));
}

function clampDepth(requested) {
  const val = parseInt(requested, 10);
  if (Number.isNaN(val)) return 16;
  return Math.max(6, Math.min(28, val));
}

function cacheKey(flavor, fen) {
  const normFlavor = flavor === 'full' ? 'full' : 'lite';
  return `${normFlavor}:${fen}`;
}

function cacheResult(flavor, fen, result) {
  const key = cacheKey(flavor, fen);
  if (evalCache.has(key)) evalCache.delete(key);
  evalCache.set(key, result);
  if (evalCache.size > 400) {
    evalCache.delete(evalCache.keys().next().value);
  }
}

function getCached(flavor, fen) {
  return evalCache.get(cacheKey(flavor, fen)) || null;
}

function sendUci(cmd) {
  if (!worker) return;
  worker.postMessage(cmd);
}

function applyUciOptions(settings, multiPv = 1) {
  if (!worker || !uciReady) return;
  currentOptions = { ...currentOptions, ...settings };

  const spec = ENGINE_FILES[currentFlavor] || ENGINE_FILES['lite-single'];
  if (spec.multiThreaded) {
    sendUci(`setoption name Threads value ${clampThreads(currentOptions.threads)}`);
  }
  sendUci(`setoption name Hash value ${clampHash(currentOptions.hash, currentFlavor)}`);
  sendUci(`setoption name MultiPV value ${multiPv}`);
}

function parseInfoLine(line) {
  if (!line.startsWith('info ') || !line.includes(' score ')) return null;
  const isBound = line.includes(' upperbound') || line.includes(' lowerbound');

  const depthMatch = line.match(/\bdepth (\d+)/);
  const seldepthMatch = line.match(/\bseldepth (\d+)/);
  const nodesMatch = line.match(/\bnodes (\d+)/);
  const npsMatch = line.match(/\bnps (\d+)/);
  const timeMatch = line.match(/\btime (\d+)/);
  const cpMatch = line.match(/\bscore cp (-?\d+)/);
  const mateMatch = line.match(/\bscore mate (-?\d+)/);
  const pvMatch = line.match(/\bpv (.+)$/);
  const multipvMatch = line.match(/\bmultipv (\d+)/);

  const multipv = multipvMatch ? parseInt(multipvMatch[1], 10) : 1;

  let scoreType = null;
  let rawScore = null;
  if (mateMatch) {
    scoreType = 'mate';
    rawScore = parseInt(mateMatch[1], 10);
  } else if (cpMatch) {
    scoreType = 'cp';
    rawScore = parseInt(cpMatch[1], 10);
  } else {
    return null;
  }

  return {
    isBound,
    multipv,
    scoreType,
    rawScore,
    depth: depthMatch ? parseInt(depthMatch[1], 10) : 0,
    seldepth: seldepthMatch ? parseInt(seldepthMatch[1], 10) : 0,
    nodes: nodesMatch ? parseInt(nodesMatch[1], 10) : 0,
    nps: npsMatch ? parseInt(npsMatch[1], 10) : 0,
    time: timeMatch ? parseInt(timeMatch[1], 10) : 0,
    pv: pvMatch ? pvMatch[1].trim() : ''
  };
}

function resolveTargetFlavor(requested) {
  const canMulti = Boolean(globalThis.crossOriginIsolated) && typeof SharedArrayBuffer !== 'undefined';
  if (requested === 'full') {
    return canMulti ? 'full' : 'lite-single';
  }
  return canMulti ? 'lite' : 'lite-single';
}

function handleWorkerMessage(event) {
  const line = typeof event.data === 'string' ? event.data.trim() : '';
  if (!line) return;

  if (line.startsWith('id name ')) {
    engineVersion = line.slice(8).trim();
    return;
  }

  if (line === 'uciok') {
    clearTimeout(loadWatchdogTimer);
    loadWatchdogTimer = null;
    uciReady = true;
    applyUciOptions(currentOptions, reviewQueue ? 2 : 1);
    sendUci('isready');
    return;
  }

  if (line === 'readyok') {
    if (pendingRequest) {
      startNextRequest();
    } else if (reviewQueue && !reviewQueue.cancelled && !isSearching) {
      pumpReviewQueue();
    } else if (!isSearching) {
      emitStatus('ready', ENGINE_FILES[currentFlavor]?.label || engineVersion);
    }
    return;
  }

  if (line.startsWith('info ')) {
    if (!activeRequest || activeRequest.aborted) return;
    const parsed = parseInfoLine(line);
    if (!parsed) return;

    const whiteScore = parsed.rawScore * activeRequest.sideSign;

    // Record MultiPV line 2 score for Great (!) / Interesting (!?) detection during Game Review
    if (parsed.multipv === 2) {
      if (!parsed.isBound) {
        activeRequest.secondEval = {
          scoreType: parsed.scoreType,
          cp: parsed.scoreType === 'cp' ? whiteScore : null,
          mate: parsed.scoreType === 'mate' ? whiteScore : null
        };
      }
      return;
    }

    if (parsed.multipv !== 1) return;

    const payload = {
      requestId: activeRequest.requestId,
      fen: activeRequest.fen,
      scoreType: parsed.scoreType,
      cp: parsed.scoreType === 'cp' ? whiteScore : null,
      mate: parsed.scoreType === 'mate' ? whiteScore : null,
      depth: parsed.depth,
      seldepth: parsed.seldepth,
      nodes: parsed.nodes,
      nps: parsed.nps,
      time: parsed.time,
      pv: parsed.pv,
      bestmove: parsed.pv ? parsed.pv.split(' ')[0] : null,
      secondEval: activeRequest.secondEval || null,
      engineName: engineVersion,
      engineFlavor: currentFlavor === 'full' ? 'full' : 'lite',
      isFinal: false
    };

    if (!parsed.isBound) {
      activeRequest.lastEval = payload;
      cacheResult(currentFlavor, activeRequest.fen, payload);
    }

    // Stream live updates immediately for smooth real-time eval bar & best-move arrow
    if (activeRequest.mode === 'live' && !parsed.isBound) {
      const now = performance.now();
      if (now - lastEmittedMs >= 30 || parsed.depth <= 6 || parsed.scoreType === 'mate') {
        lastEmittedMs = now;
        emitBg({ type: 'EVAL_UPDATE', tabId: activeRequest.tabId, data: payload });
      }
    }
    return;
  }

  if (line.startsWith('bestmove ')) {
    clearTimeout(stopTimer);
    stopTimer = null;
    isSearching = false;

    const bestmoveToken = line.split(' ')[1] || null;
    const finished = activeRequest;
    activeRequest = null;

    if (finished && !finished.aborted) {
      const finalPayload = finished.lastEval
        ? {
            ...finished.lastEval,
            bestmove: bestmoveToken && bestmoveToken !== '(none)' ? bestmoveToken : finished.lastEval.bestmove,
            secondEval: finished.secondEval || finished.lastEval.secondEval || null,
            isFinal: true
          }
        : {
            requestId: finished.requestId,
            fen: finished.fen,
            scoreType: 'terminal',
            cp: null,
            mate: null,
            depth: 0,
            seldepth: 0,
            nodes: 0,
            nps: 0,
            time: 0,
            pv: '',
            bestmove: bestmoveToken && bestmoveToken !== '(none)' ? bestmoveToken : null,
            engineName: engineVersion,
            engineFlavor: currentFlavor === 'full' ? 'full' : 'lite',
            isFinal: true
          };

      if (finalPayload.scoreType !== 'terminal') {
        cacheResult(currentFlavor, finished.fen, finalPayload);
      }

      if (finished.mode === 'live' && !pendingRequest) {
        emitBg({ type: 'EVAL_UPDATE', tabId: finished.tabId, data: finalPayload });
      } else if (finished.mode === 'review' && reviewQueue && !reviewQueue.cancelled && finished.reviewId === reviewQueue.reviewId) {
        emitBg({
          type: 'REVIEW_PROGRESS',
          tabId: reviewQueue.tabId,
          reviewId: reviewQueue.reviewId,
          index: finished.reviewIndex,
          total: reviewQueue.fens.length,
          fen: finished.fen,
          result: finalPayload
        });
        reviewQueue.index = finished.reviewIndex + 1;
      }
    }

    // Immediately dispatch whatever is waiting (live takes priority over background review)
    if (pendingRequest) {
      startNextRequest();
    } else if (reviewQueue && !reviewQueue.cancelled) {
      pumpReviewQueue();
    } else {
      emitStatus('ready', ENGINE_FILES[currentFlavor]?.label || engineVersion);
    }
  }
}

function startSearch(req) {
  activeRequest = req;
  isSearching = true;
  lastEmittedMs = 0;

  emitStatus('searching', ENGINE_FILES[currentFlavor]?.label || engineVersion);

  sendUci(`position fen ${req.fen}`);

  const depth = clampDepth(req.depth);
  const movetime = parseInt(req.movetime, 10) || 0;

  if (movetime > 0) {
    // Cap thinking time so complex positions never block switching or drag on forever
    sendUci(`go movetime ${Math.max(120, Math.min(20000, movetime))}`);
  } else {
    sendUci(`go depth ${depth}`);
  }
}

function startNextRequest() {
  if (!worker || !uciReady || !pendingRequest) return;
  const req = pendingRequest;
  pendingRequest = null;

  // Live analysis uses MultiPV 2 so we can also detect Great (!) moves in real time
  sendUci('setoption name MultiPV value 2');
  startSearch(req);
}

function pumpReviewQueue() {
  if (!worker || !uciReady || !reviewQueue || reviewQueue.cancelled) return;

  while (reviewQueue.index < reviewQueue.fens.length) {
    const idx = reviewQueue.index;
    const fen = reviewQueue.fens[idx];
    const cached = getCached(currentFlavor, fen);
    // Reuse cache if it already has sufficient depth for this review
    if (cached && (cached.depth >= Math.min(12, reviewQueue.depth) || cached.scoreType === 'mate')) {
      emitBg({
        type: 'REVIEW_PROGRESS',
        tabId: reviewQueue.tabId,
        reviewId: reviewQueue.reviewId,
        index: idx,
        total: reviewQueue.fens.length,
        fen,
        result: { ...cached, isFinal: true }
      });
      reviewQueue.index = idx + 1;
      continue;
    }

    const sideSign = fen.split(' ')[1] === 'b' ? -1 : 1;
    sendUci('setoption name MultiPV value 2');
    startSearch({
      mode: 'review',
      tabId: reviewQueue.tabId,
      reviewId: reviewQueue.reviewId,
      reviewIndex: idx,
      requestId: idx,
      fen,
      sideSign,
      depth: reviewQueue.depth,
      movetime: reviewQueue.movetime || 0,
      aborted: false,
      lastEval: null,
      secondEval: null
    });
    return;
  }

  // Review complete!
  const done = reviewQueue;
  reviewQueue = null;
  emitBg({
    type: 'REVIEW_DONE',
    tabId: done.tabId,
    reviewId: done.reviewId,
    flavor: currentFlavor === 'full' ? 'full' : 'lite',
    engineName: engineVersion
  });
  emitStatus('ready', ENGINE_FILES[currentFlavor]?.label || engineVersion);
}

function abortCurrentSearch() {
  clearTimeout(stopTimer);
  stopTimer = null;

  if (activeRequest) {
    activeRequest.aborted = true;
  }
  if (!worker || !uciReady) {
    activeRequest = null;
    isSearching = false;
    return;
  }
  if (isSearching) {
    sendUci('stop');
    // Tight 100ms failsafe so position switching feels instant even on heavy positions
    stopTimer = setTimeout(() => {
      if (isSearching) {
        isSearching = false;
        activeRequest = null;
        if (pendingRequest) {
          startNextRequest();
        } else if (reviewQueue && !reviewQueue.cancelled) {
          pumpReviewQueue();
        }
      }
    }, 100);
  } else {
    activeRequest = null;
  }
}

function destroyWorker() {
  clearTimeout(stopTimer);
  stopTimer = null;
  clearTimeout(loadWatchdogTimer);
  loadWatchdogTimer = null;
  if (worker) {
    try { worker.postMessage('quit'); } catch { /* ignore */ }
    try { worker.terminate(); } catch { /* ignore */ }
    worker = null;
  }
  uciReady = false;
  isSearching = false;
  activeRequest = null;
}

function initWorker(requestedFlavor) {
  destroyWorker();

  const targetFlavor = resolveTargetFlavor(requestedFlavor);
  const spec = ENGINE_FILES[targetFlavor];
  currentFlavor = targetFlavor;
  engineVersion = spec.label;
  emitStatus('loading', `Загрузка ${spec.label}...`);

  const jsUrl = chrome.runtime.getURL(spec.js);
  const wasmUrl = chrome.runtime.getURL(spec.wasm);
  const workerUrl = `${jsUrl}#${encodeURIComponent(wasmUrl)}`;

  try {
    worker = new Worker(workerUrl);
  } catch (err) {
    if (targetFlavor === 'full') {
      initWorker('lite');
      return;
    }
    if (targetFlavor === 'lite') {
      initWorker('lite-single');
      return;
    }
    emitStatus('error', err?.message || 'Failed to spawn Stockfish worker');
    return;
  }

  worker.onmessage = handleWorkerMessage;
  worker.onerror = (err) => {
    console.error('[SF19 Eval] Worker error:', err);
    if (currentFlavor === 'full') {
      initWorker('lite');
      return;
    }
    if (currentFlavor === 'lite') {
      initWorker('lite-single');
      return;
    }
    emitStatus('error', err?.message || 'Stockfish worker crashed');
  };

  // Watchdog: fall back smoothly if Full or multi-threaded Lite stalls
  loadWatchdogTimer = setTimeout(() => {
    if (!uciReady) {
      if (currentFlavor === 'full') {
        initWorker('lite');
      } else if (currentFlavor === 'lite') {
        initWorker('lite-single');
      } else {
        emitStatus('error', 'Таймаут запуска Stockfish 19');
      }
    }
  }, 7000);

  sendUci('uci');
}

function queueAnalyze({ tabId, requestId, fen, force, settings }) {
  if (!fen) return;
  const sideSign = fen.split(' ')[1] === 'b' ? -1 : 1;

  if (settings) {
    const desiredFlavor = settings.engineFlavor === 'full' ? 'full' : 'lite';
    const target = resolveTargetFlavor(desiredFlavor);
    currentOptions = { ...currentOptions, ...settings };

    if (!worker || currentFlavor !== target) {
      pendingRequest = {
        mode: 'live',
        tabId,
        requestId,
        fen,
        sideSign,
        depth: currentOptions.depth,
        movetime: currentOptions.movetime,
        aborted: false,
        lastEval: null,
        secondEval: null
      };
      initWorker(desiredFlavor);
      return;
    }
  }

  // If already analyzing this exact same FEN and not forced, don't restart
  if (!force && activeRequest && !activeRequest.aborted && activeRequest.mode === 'live' && activeRequest.fen === fen && activeRequest.tabId === tabId) {
    if (activeRequest.lastEval) {
      emitBg({ type: 'EVAL_UPDATE', tabId, data: activeRequest.lastEval });
    }
    return;
  }

  // Instant cached hit while optionally refining
  const cached = !force ? getCached(currentFlavor, fen) : null;
  if (cached) {
    emitBg({ type: 'EVAL_UPDATE', tabId, data: { ...cached, requestId, isFinal: false } });
    if (cached.depth >= clampDepth(currentOptions.depth) || cached.scoreType === 'mate') {
      emitBg({ type: 'EVAL_UPDATE', tabId, data: { ...cached, requestId, isFinal: true } });
      abortCurrentSearch();
      return;
    }
  }

  // Always drop any stale pending request and preempt immediately
  pendingRequest = {
    mode: 'live',
    tabId,
    requestId,
    fen,
    sideSign,
    depth: currentOptions.depth,
    movetime: currentOptions.movetime,
    aborted: false,
    lastEval: null,
    secondEval: null
  };

  if (!uciReady) return;
  if (isSearching) {
    abortCurrentSearch();
  } else {
    startNextRequest();
  }
}

function startGameReview(msg) {
  const desiredFlavor = msg.flavor === 'full' ? 'full' : 'lite';
  const target = resolveTargetFlavor(desiredFlavor);

  reviewQueue = {
    tabId: msg.tabId,
    reviewId: msg.reviewId,
    fens: msg.fens,
    index: 0,
    flavor: desiredFlavor,
    depth: clampDepth(msg.depth || 14),
    movetime: parseInt(msg.movetime, 10) || (desiredFlavor === 'full' ? 350 : 200),
    cancelled: false
  };

  pendingRequest = null;

  if (typeof msg.threads === 'number') currentOptions.threads = msg.threads;
  if (typeof msg.hash === 'number') currentOptions.hash = msg.hash;

  if (!worker || currentFlavor !== target) {
    initWorker(desiredFlavor);
    return;
  }

  if (isSearching) {
    abortCurrentSearch();
  } else if (uciReady) {
    pumpReviewQueue();
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return;

  if (msg.type === 'ANALYZE') {
    queueAnalyze(msg);
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'STOP') {
    pendingRequest = null;
    abortCurrentSearch();
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'REVIEW_START') {
    startGameReview(msg);
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'REVIEW_CANCEL') {
    if (reviewQueue) reviewQueue.cancelled = true;
    reviewQueue = null;
    if (activeRequest && activeRequest.mode === 'review') {
      abortCurrentSearch();
    }
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'UPDATE_OPTIONS') {
    const prev = { ...currentOptions };
    currentOptions = { ...currentOptions, ...msg.settings };
    if (worker && uciReady) {
      if (isSearching) sendUci('stop');
      applyUciOptions(currentOptions, 2);
      sendUci('isready');
    }
    if (activeRequest && activeRequest.mode === 'live' && !activeRequest.aborted &&
        (prev.depth !== currentOptions.depth || prev.movetime !== currentOptions.movetime)) {
      queueAnalyze({
        tabId: activeRequest.tabId,
        requestId: activeRequest.requestId + 1,
        fen: activeRequest.fen,
        force: true,
        settings: currentOptions
      });
    }
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'RELOAD_ENGINE') {
    currentOptions = { ...currentOptions, ...msg.settings };
    initWorker(currentOptions.engineFlavor || 'lite');
    sendResponse({ ok: true });
    return;
  }
});
