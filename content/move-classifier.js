// content/move-classifier.js - Chess.com-style 11-tier move classification, SVG icons, and accuracy calculation

(function () {
  'use strict';

  const ORDER = [
    'brilliant',
    'great',
    'interesting',
    'book',
    'best',
    'excellent',
    'good',
    'inaccuracy',
    'mistake',
    'miss',
    'blunder'
  ];

  const META = {
    brilliant: {
      key: 'brilliant',
      label: 'Блестящий',
      color: '#1baca6',
      symbol: '!!',
      svg: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11.5" fill="#1baca6"/><text x="12" y="16.5" text-anchor="middle" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="12.5" font-weight="900" fill="#fff" letter-spacing="-0.5">!!</text></svg>'
    },
    great: {
      key: 'great',
      label: 'Замечательный',
      color: '#5c8bb0',
      symbol: '!',
      svg: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11.5" fill="#5c8bb0"/><text x="12" y="17" text-anchor="middle" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="14" font-weight="900" fill="#fff">!</text></svg>'
    },
    interesting: {
      key: 'interesting',
      label: 'Сложно',
      color: '#8f6fd6',
      symbol: '!?',
      svg: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11.5" fill="#8f6fd6"/><text x="12" y="16.2" text-anchor="middle" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="11.5" font-weight="900" fill="#fff" letter-spacing="-0.4">!?</text></svg>'
    },
    book: {
      key: 'book',
      label: 'Теоретический',
      color: '#a88865',
      symbol: '📖',
      svg: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11.5" fill="#a88865"/><path d="M12 8.2C10.5 7 8.4 6.6 6.2 6.9v8.8c2.2-.3 4.3.1 5.8 1.3 1.5-1.2 3.6-1.6 5.8-1.3V6.9c-2.2-.3-4.3.1-5.8 1.3zm0 1.4v6.1" fill="#fff" stroke="#a88865" stroke-width="0.9" stroke-linejoin="round"/></svg>'
    },
    best: {
      key: 'best',
      label: 'Лучший',
      color: '#81b64c',
      symbol: '★',
      svg: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11.5" fill="#81b64c"/><path d="M12 5.6l1.9 3.9 4.3.6-3.1 3 .7 4.3-3.8-2-3.8 2 .7-4.3-3.1-3 4.3-.6z" fill="#fff"/></svg>'
    },
    excellent: {
      key: 'excellent',
      label: 'Отличный',
      color: '#96bc4b',
      symbol: '👍',
      svg: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11.5" fill="#96bc4b"/><path d="M9.5 11.2v6.1H6.8v-6.1h2.7zm1.5 0l2.4-4.7c.3-.5 1-.7 1.5-.3.4.3.5.8.4 1.3l-.6 2.8h2.6c.8 0 1.4.7 1.2 1.5l-.9 4.1c-.1.8-.8 1.4-1.6 1.4H11v-6.1z" fill="#fff"/></svg>'
    },
    good: {
      key: 'good',
      label: 'Неплохой',
      color: '#8ba964',
      symbol: '✓',
      svg: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11.5" fill="#8ba964"/><path d="M7.2 12.5l3.2 3.2 6.4-6.9" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    },
    inaccuracy: {
      key: 'inaccuracy',
      label: 'Неточность',
      color: '#f0c15c',
      symbol: '?!',
      svg: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11.5" fill="#f0c15c"/><text x="12" y="16.2" text-anchor="middle" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="11.5" font-weight="900" fill="#fff" letter-spacing="-0.4">?!</text></svg>'
    },
    mistake: {
      key: 'mistake',
      label: 'Ошибка',
      color: '#e58f2a',
      symbol: '?',
      svg: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11.5" fill="#e58f2a"/><text x="12" y="17" text-anchor="middle" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="14" font-weight="900" fill="#fff">?</text></svg>'
    },
    miss: {
      key: 'miss',
      label: 'Упущенный шанс',
      color: '#db6d5a',
      symbol: '✕',
      svg: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11.5" fill="#db6d5a"/><path d="M8.3 8.3l7.4 7.4M15.7 8.3l-7.4 7.4" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></svg>'
    },
    blunder: {
      key: 'blunder',
      label: 'Зевок',
      color: '#ca3431',
      symbol: '??',
      svg: '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11.5" fill="#ca3431"/><text x="12" y="16.2" text-anchor="middle" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="12" font-weight="900" fill="#fff" letter-spacing="-0.5">??</text></svg>'
    }
  };

  // Compact opening book of popular UCI move prefixes for "Теоретический" detection
  const OPENING_LINES = [
    // Italian & Two Knights
    'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3',
    'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8c5',
    'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5',
    // Ruy Lopez
    'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7',
    'e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6e4',
    // Scotch & Petrov
    'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6',
    'e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4',
    // Sicilian
    'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6',
    'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6',
    'e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5',
    'e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 a7a6',
    'e2e4 c7c5 c2c3 d7d5 e4d5 d8d5 d2d4',
    // Caro-Kann
    'e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6',
    'e2e4 c7c6 d2d4 d7d5 e4e5 c7c5',
    'e2e4 c7c6 d2d4 d7d5 e4e5 c6c5',
    'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5',
    'e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 f1d3 b8c6',
    // French
    'e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3',
    'e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5 f6d7',
    'e2e4 e7e6 d2d4 d7d5 b1d2 c7c5',
    'e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3',
    // Scandinavian & Pirc & Alekhine
    'e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4',
    'e2e4 d7d6 d2d4 g8f6 b1c3 g7g6',
    'e2e4 g8f6 e4e5 f6d5 d2d4 d7d6',
    // Queen's Gambit & Slav
    'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7',
    'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4',
    'd2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3',
    // London
    'd2d4 d7d5 c1f4 g8f6 e2e3 c7c5 c2c3 b8c6',
    'd2d4 g8f6 c1f4 d7d5 e2e3 e7e6 g1f3',
    // King's Indian, Nimzo, Grunfeld
    'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e1g1',
    'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e1g1',
    'd2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5',
    // English & Reti
    'c2c4 e7e5 b1c3 g8f6 g1f3 b8c6',
    'c2c4 c7c5 b1c3 b8c6 g1f3 g8f6',
    'g1f3 d7d5 c2c4 e7e6 g2g3 g8f6 f1g2',
    'g1f3 d7d5 d2d4 g8f6 c2c4 e7e6'
  ];

  // Build fast prefix set
  const BOOK_PREFIXES = new Set();
  for (const line of OPENING_LINES) {
    const parts = line.split(' ');
    for (let i = 1; i <= parts.length; i++) {
      BOOK_PREFIXES.add(parts.slice(0, i).join(' '));
    }
  }

  function isBookSequence(uciMoves) {
    if (!Array.isArray(uciMoves) || uciMoves.length === 0 || uciMoves.length > 12) return false;
    return BOOK_PREFIXES.has(uciMoves.join(' '));
  }

  // Convert Stockfish evaluation (from White's perspective) to White expected win probability (0..1)
  function evalToWinProb(ev) {
    if (!ev) return 0.5;
    if (ev.scoreType === 'mate' && typeof ev.mate === 'number') {
      if (ev.mate === 0) return 0.5;
      // Shorter mates score closer to 1.0 / 0.0
      const absM = Math.max(1, Math.min(20, Math.abs(ev.mate)));
      return ev.mate > 0 ? (0.995 + (20 - absM) * 0.00025) : (0.005 - (20 - absM) * 0.00025);
    }
    if (ev.scoreType === 'cp' && typeof ev.cp === 'number') {
      return 1 / (1 + Math.exp(-0.00368208 * ev.cp));
    }
    return 0.5;
  }

  function calcMoveAccuracy(loss) {
    const clamped = Math.max(0, Math.min(1, loss));
    const acc = 103.1668 * Math.exp(-4.354 * clamped) - 3.1669;
    return Math.max(0, Math.min(100, acc));
  }

  function formatEvalText(ev) {
    if (!ev) return '0.0';
    if (ev.scoreType === 'terminal') return '#';
    if (ev.scoreType === 'mate' && typeof ev.mate === 'number') {
      if (ev.mate === 0) return '#';
      return ev.mate > 0 ? `M${ev.mate}` : `-M${Math.abs(ev.mate)}`;
    }
    if (ev.scoreType === 'cp' && typeof ev.cp === 'number') {
      const p = ev.cp / 100;
      if (Math.abs(p) < 0.05) return '0.0';
      if (Math.abs(p) >= 10) return `${p > 0 ? '+' : '-'}${Math.round(Math.abs(p))}`;
      return `${p > 0 ? '+' : ''}${p.toFixed(1)}`;
    }
    return '0.0';
  }

  function classifyMove({
    prevEval,
    currEval,
    playedUci,
    bestUci,
    isWhiteMove,
    plyIndex,
    uciHistory,
    materialSacrificed = 0,
    isTerminalMate = false
  }) {
    if (isTerminalMate) {
      return {
        ...META.best,
        loss: 0,
        accuracy: 100,
        bestUci: playedUci
      };
    }

    // Opening book check
    if (typeof plyIndex === 'number' && plyIndex < 12 && Array.isArray(uciHistory) && isBookSequence(uciHistory)) {
      return {
        ...META.book,
        loss: 0,
        accuracy: 100,
        bestUci: bestUci || playedUci
      };
    }

    const prevWpWhite = evalToWinProb(prevEval);
    const currWpWhite = evalToWinProb(currEval);
    const prevWpMover = isWhiteMove ? prevWpWhite : (1 - prevWpWhite);
    const currWpMover = isWhiteMove ? currWpWhite : (1 - currWpWhite);
    const loss = Math.max(0, prevWpMover - currWpMover);
    const accuracy = calcMoveAccuracy(loss);

    const isBest = Boolean(bestUci && playedUci && playedUci.slice(0, 4) === bestUci.slice(0, 4));
    const wasMateForMover = prevEval?.scoreType === 'mate' && (isWhiteMove ? prevEval.mate > 0 : prevEval.mate < 0);
    const isMateForMover = currEval?.scoreType === 'mate' && (isWhiteMove ? currEval.mate > 0 : currEval.mate < 0);
    const isMateAgainstMover = currEval?.scoreType === 'mate' && (isWhiteMove ? currEval.mate < 0 : currEval.mate > 0);

    // Check MultiPV gap between best move and 2nd best move
    let secondWpGap = 0;
    if (prevEval?.secondEval) {
      const secondWpWhite = evalToWinProb(prevEval.secondEval);
      const secondWpMover = isWhiteMove ? secondWpWhite : (1 - secondWpWhite);
      secondWpGap = Math.max(0, prevWpMover - secondWpMover);
    }

    let key = 'good';

    if (isBest || loss <= 0.008) {
      // Brilliant: sacrifices material while staying good/winning and clearly best
      if (materialSacrificed >= 2 && currWpMover >= 0.56 && prevWpMover < 0.96 && !isMateAgainstMover) {
        key = 'brilliant';
      } else if ((secondWpGap >= 0.14 && currWpMover >= 0.52) || (prevWpMover < 0.45 && currWpMover >= 0.60)) {
        key = 'great';
      } else {
        key = 'best';
      }
    } else if (loss <= 0.028) {
      if (materialSacrificed >= 2 && currWpMover >= 0.52) {
        key = 'interesting';
      } else {
        key = 'excellent';
      }
    } else if (loss <= 0.055) {
      if (materialSacrificed >= 1 && currWpMover >= 0.55) {
        key = 'interesting';
      } else {
        key = 'good';
      }
    } else if (loss <= 0.105) {
      key = 'inaccuracy';
    } else if (wasMateForMover && !isMateForMover && currWpMover >= 0.42) {
      // Missed forced mate without losing the game
      key = 'miss';
    } else if (prevWpMover >= 0.72 && currWpMover >= 0.40 && loss >= 0.14 && !isMateAgainstMover) {
      // Missed a big winning chance while remaining roughly equal or playable
      key = 'miss';
    } else if (loss <= 0.20) {
      key = 'mistake';
    } else {
      key = 'blunder';
    }

    return {
      ...META[key],
      loss,
      accuracy,
      bestUci: bestUci || null
    };
  }

  function estimateRating(accuracy) {
    // Rough intuitive Chess.com-style performance rating mapping from accuracy %
    if (accuracy >= 96) return 2400;
    if (accuracy >= 90) return Math.round(1900 + (accuracy - 90) * 80);
    if (accuracy >= 80) return Math.round(1400 + (accuracy - 80) * 50);
    if (accuracy >= 70) return Math.round(1000 + (accuracy - 70) * 40);
    if (accuracy >= 55) return Math.round(600 + (accuracy - 55) * 26);
    return Math.max(300, Math.round(300 + accuracy * 5));
  }

  function summarizeReview(moveRecords, evalsByIndex) {
    const emptyCounts = () => {
      const c = {};
      for (const k of ORDER) c[k] = 0;
      return c;
    };

    const whiteCounts = emptyCounts();
    const blackCounts = emptyCounts();
    const whiteAccs = [];
    const blackAccs = [];
    const classified = [];
    const graphPoints = []; // White win probability (0..1) per ply (0 = startpos)

    if (evalsByIndex[0]) {
      graphPoints.push({
        ply: 0,
        wp: evalToWinProb(evalsByIndex[0]),
        text: formatEvalText(evalsByIndex[0])
      });
    } else {
      graphPoints.push({ ply: 0, wp: 0.5, text: '0.0' });
    }

    const uciSoFar = [];
    for (let i = 0; i < moveRecords.length; i++) {
      const mv = moveRecords[i];
      uciSoFar.push(mv.uci);
      const prevEval = evalsByIndex[i];
      const currEval = evalsByIndex[i + 1];
      const isWhiteMove = mv.color === 'w';
      const isTerminalMate = Boolean(mv.terminal && mv.terminal.type === 'checkmate');

      const result = classifyMove({
        prevEval,
        currEval,
        playedUci: mv.uci,
        bestUci: prevEval?.bestmove || null,
        isWhiteMove,
        plyIndex: i,
        uciHistory: uciSoFar.slice(),
        materialSacrificed: mv.materialSacrificed || 0,
        isTerminalMate
      });

      if (isWhiteMove) {
        whiteCounts[result.key]++;
        if (result.key !== 'book') whiteAccs.push(result.accuracy);
      } else {
        blackCounts[result.key]++;
        if (result.key !== 'book') blackAccs.push(result.accuracy);
      }

      const evalText = mv.terminal
        ? (mv.terminal.type === 'checkmate' ? (mv.terminal.winner === 'w' ? '1-0' : '0-1') : '½-½')
        : formatEvalText(currEval);

      graphPoints.push({
        ply: i + 1,
        wp: mv.terminal
          ? (mv.terminal.type === 'checkmate' ? (mv.terminal.winner === 'w' ? 1 : 0) : 0.5)
          : evalToWinProb(currEval),
        text: evalText,
        color: result.color
      });

      classified.push({
        ...mv,
        evalText,
        prevEvalText: formatEvalText(prevEval),
        classification: result
      });
    }

    const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 100);
    const whiteAccuracy = Number(avg(whiteAccs).toFixed(1));
    const blackAccuracy = Number(avg(blackAccs).toFixed(1));

    return {
      order: ORDER,
      meta: META,
      whiteCounts,
      blackCounts,
      whiteAccuracy,
      blackAccuracy,
      whiteRating: estimateRating(whiteAccuracy),
      blackRating: estimateRating(blackAccuracy),
      moves: classified,
      graphPoints
    };
  }

  window.__SF19Classifier = {
    ORDER,
    META,
    evalToWinProb,
    formatEvalText,
    calcMoveAccuracy,
    classifyMove,
    summarizeReview,
    isBookSequence
  };
})();
