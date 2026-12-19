// content/chess-parser.js - Reads Chess.com board DOM, reconstructs exact FEN from move list,
// checks terminal states (checkmate/stalemate), and detects page mode for Fair Play compliance.

(function () {
  'use strict';

  const PIECE_MAP = {
    wp: 'P', wn: 'N', wb: 'B', wr: 'R', wq: 'Q', wk: 'K',
    bp: 'p', bn: 'n', bb: 'b', br: 'r', bq: 'q', bk: 'k'
  };

  const FIGURINE_MAP = {
    K: 'K', Q: 'Q', R: 'R', B: 'B', N: 'N',
    king: 'K', queen: 'Q', rook: 'R', bishop: 'B', knight: 'N'
  };

  const START_PLACEMENT = [
    ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'],
    ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p'],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'],
    ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R']
  ];

  function cloneGrid(grid) {
    return grid.map((row) => row.slice());
  }

  function gridToPlacement(grid) {
    return grid
      .map((row) => {
        let out = '';
        let empty = 0;
        for (let f = 0; f < 8; f++) {
          const p = row[f];
          if (!p) {
            empty++;
          } else {
            if (empty > 0) {
              out += empty;
              empty = 0;
            }
            out += p;
          }
        }
        if (empty > 0) out += empty;
        return out;
      })
      .join('/');
  }

  function isWhitePiece(p) {
    return Boolean(p) && p === p.toUpperCase();
  }

  function pieceColor(p) {
    if (!p) return null;
    return isWhitePiece(p) ? 'w' : 'b';
  }

  function squareToCoords(sq) {
    if (!sq || sq.length !== 2) return null;
    const f = sq.charCodeAt(0) - 97;
    const r = 8 - parseInt(sq[1], 10);
    if (f < 0 || f > 7 || r < 0 || r > 7 || Number.isNaN(r)) return null;
    return { r, f };
  }

  function coordsToSquare(r, f) {
    return String.fromCharCode(97 + f) + String(8 - r);
  }

  function findKing(grid, color) {
    const target = color === 'w' ? 'K' : 'k';
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        if (grid[r][f] === target) return { r, f };
      }
    }
    return null;
  }

  function isSquareAttacked(grid, tr, tf, byColor) {
    const pawnDir = byColor === 'w' ? 1 : -1; // pawn attacking (tr, tf) comes from (tr + pawnDir, tf ± 1)
    const pawnChar = byColor === 'w' ? 'P' : 'p';
    const pr = tr + pawnDir;
    if (pr >= 0 && pr < 8) {
      if (tf - 1 >= 0 && grid[pr][tf - 1] === pawnChar) return true;
      if (tf + 1 < 8 && grid[pr][tf + 1] === pawnChar) return true;
    }

    const knightChar = byColor === 'w' ? 'N' : 'n';
    const kOffsets = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
    for (const [dr, df] of kOffsets) {
      const r = tr + dr;
      const f = tf + df;
      if (r >= 0 && r < 8 && f >= 0 && f < 8 && grid[r][f] === knightChar) return true;
    }

    const kingChar = byColor === 'w' ? 'K' : 'k';
    for (let dr = -1; dr <= 1; dr++) {
      for (let df = -1; df <= 1; df++) {
        if (dr === 0 && df === 0) continue;
        const r = tr + dr;
        const f = tf + df;
        if (r >= 0 && r < 8 && f >= 0 && f < 8 && grid[r][f] === kingChar) return true;
      }
    }

    const bishopChar = byColor === 'w' ? 'B' : 'b';
    const rookChar = byColor === 'w' ? 'R' : 'r';
    const queenChar = byColor === 'w' ? 'Q' : 'q';

    const diagDirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    for (const [dr, df] of diagDirs) {
      let r = tr + dr;
      let f = tf + df;
      while (r >= 0 && r < 8 && f >= 0 && f < 8) {
        const p = grid[r][f];
        if (p) {
          if (p === bishopChar || p === queenChar) return true;
          break;
        }
        r += dr;
        f += df;
      }
    }

    const orthoDirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const [dr, df] of orthoDirs) {
      let r = tr + dr;
      let f = tf + df;
      while (r >= 0 && r < 8 && f >= 0 && f < 8) {
        const p = grid[r][f];
        if (p) {
          if (p === rookChar || p === queenChar) return true;
          break;
        }
        r += dr;
        f += df;
      }
    }

    return false;
  }

  function isInCheck(grid, color) {
    const king = findKing(grid, color);
    if (!king) return false;
    return isSquareAttacked(grid, king.r, king.f, color === 'w' ? 'b' : 'w');
  }

  function canPieceReach(grid, fr, ff, tr, tf, pieceType, isCapture, color, epTarget) {
    const dr = tr - fr;
    const df = tf - ff;
    const absR = Math.abs(dr);
    const absF = Math.abs(df);

    if (pieceType === 'P') {
      const forward = color === 'w' ? -1 : 1;
      const startRow = color === 'w' ? 6 : 1;
      if (isCapture) {
        if (dr !== forward || absF !== 1) return false;
        const target = grid[tr][tf];
        if (target && pieceColor(target) !== color) return true;
        if (epTarget && epTarget.r === tr && epTarget.f === tf) return true;
        return false;
      } else {
        if (df !== 0) return false;
        if (dr === forward && !grid[tr][tf]) return true;
        if (fr === startRow && dr === 2 * forward && !grid[fr + forward][ff] && !grid[tr][tf]) return true;
        return false;
      }
    }

    if (pieceType === 'N') {
      return (absR === 2 && absF === 1) || (absR === 1 && absF === 2);
    }

    if (pieceType === 'K') {
      return absR <= 1 && absF <= 1 && (absR + absF > 0);
    }

    if (pieceType === 'B' || pieceType === 'Q') {
      if (absR === absF && absR > 0) {
        const sr = dr > 0 ? 1 : -1;
        const sf = df > 0 ? 1 : -1;
        for (let r = fr + sr, f = ff + sf; r !== tr; r += sr, f += sf) {
          if (grid[r][f]) return false;
        }
        return true;
      }
    }

    if (pieceType === 'R' || pieceType === 'Q') {
      if ((dr === 0 || df === 0) && (absR + absF > 0)) {
        const sr = dr === 0 ? 0 : dr > 0 ? 1 : -1;
        const sf = df === 0 ? 0 : df > 0 ? 1 : -1;
        for (let r = fr + sr, f = ff + sf; r !== tr || f !== tf; r += sr, f += sf) {
          if (grid[r][f]) return false;
        }
        return true;
      }
    }

    return false;
  }

  function applyMoveClone(state, fr, ff, tr, tf, promo, epCapture, castleSide) {
    const grid = cloneGrid(state.grid);
    const moving = grid[fr][ff];
    const color = state.turn;
    const target = grid[tr][tf];
    let castling = state.castling;
    let enPassant = null;
    let halfmove = state.halfmove + 1;

    if (castleSide) {
      const row = color === 'w' ? 7 : 0;
      if (castleSide === 'K') {
        grid[row][4] = null;
        grid[row][7] = null;
        grid[row][6] = color === 'w' ? 'K' : 'k';
        grid[row][5] = color === 'w' ? 'R' : 'r';
      } else {
        grid[row][4] = null;
        grid[row][0] = null;
        grid[row][2] = color === 'w' ? 'K' : 'k';
        grid[row][3] = color === 'w' ? 'R' : 'r';
      }
      castling = color === 'w' ? castling.replace(/[KQ]/g, '') : castling.replace(/[kq]/g, '');
    } else {
      grid[fr][ff] = null;
      if (epCapture) {
        grid[fr][tf] = null;
      }
      const placed = promo ? (color === 'w' ? promo.toUpperCase() : promo.toLowerCase()) : moving;
      grid[tr][tf] = placed;

      if (moving.toUpperCase() === 'P' || target || epCapture) {
        halfmove = 0;
      }
      if (moving.toUpperCase() === 'P' && Math.abs(tr - fr) === 2) {
        enPassant = { r: (fr + tr) / 2, f: ff };
      }

      // Update castling rights
      if (moving === 'K') castling = castling.replace(/[KQ]/g, '');
      if (moving === 'k') castling = castling.replace(/[kq]/g, '');
      if ((fr === 7 && ff === 0) || (tr === 7 && tf === 0)) castling = castling.replace('Q', '');
      if ((fr === 7 && ff === 7) || (tr === 7 && tf === 7)) castling = castling.replace('K', '');
      if ((fr === 0 && ff === 0) || (tr === 0 && tf === 0)) castling = castling.replace('q', '');
      if ((fr === 0 && ff === 7) || (tr === 0 && tf === 7)) castling = castling.replace('k', '');
    }

    return {
      grid,
      turn: color === 'w' ? 'b' : 'w',
      castling: castling || '-',
      enPassant,
      halfmove,
      fullmove: color === 'b' ? state.fullmove + 1 : state.fullmove
    };
  }

  const PIECE_VALUES = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };

  function lowestAttackerValue(grid, r, f, byColor) {
    const pawnDir = byColor === 'w' ? 1 : -1;
    const pawnChar = byColor === 'w' ? 'P' : 'p';
    const pr = r + pawnDir;
    if (pr >= 0 && pr < 8) {
      if ((f - 1 >= 0 && grid[pr][f - 1] === pawnChar) || (f + 1 < 8 && grid[pr][f + 1] === pawnChar)) return 1;
    }
    const knightChar = byColor === 'w' ? 'N' : 'n';
    const kOffsets = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
    for (const [dr, df] of kOffsets) {
      const rr = r + dr, ff = f + df;
      if (rr >= 0 && rr < 8 && ff >= 0 && ff < 8 && grid[rr][ff] === knightChar) return 3;
    }
    const bishopChar = byColor === 'w' ? 'B' : 'b';
    const diagDirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    for (const [dr, df] of diagDirs) {
      let rr = r + dr, ff = f + df;
      while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
        const p = grid[rr][ff];
        if (p) { if (p === bishopChar) return 3; break; }
        rr += dr; ff += df;
      }
    }
    const rookChar = byColor === 'w' ? 'R' : 'r';
    const orthoDirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const [dr, df] of orthoDirs) {
      let rr = r + dr, ff = f + df;
      while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
        const p = grid[rr][ff];
        if (p) { if (p === rookChar) return 5; break; }
        rr += dr; ff += df;
      }
    }
    const queenChar = byColor === 'w' ? 'Q' : 'q';
    for (const [dr, df] of [...diagDirs, ...orthoDirs]) {
      let rr = r + dr, ff = f + df;
      while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
        const p = grid[rr][ff];
        if (p) { if (p === queenChar) return 9; break; }
        rr += dr; ff += df;
      }
    }
    const kingChar = byColor === 'w' ? 'K' : 'k';
    for (let dr = -1; dr <= 1; dr++) {
      for (let df = -1; df <= 1; df++) {
        if (dr === 0 && df === 0) continue;
        const rr = r + dr, ff = f + df;
        if (rr >= 0 && rr < 8 && ff >= 0 && ff < 8 && grid[rr][ff] === kingChar) return 100;
      }
    }
    return 0;
  }

  function applySanMoveDetailed(state, rawSan) {
    if (!rawSan) return null;
    let san = rawSan
      .replace(/[+#!?]+$/g, '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, '')
      .replace(/0/g, 'O')
      .trim();

    if (!san || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(san)) return null;

    const color = state.turn;
    const opp = color === 'w' ? 'b' : 'w';

    if (san === 'O-O' || san === 'O-O-O') {
      const row = color === 'w' ? 7 : 0;
      const kingChar = color === 'w' ? 'K' : 'k';
      const rookChar = color === 'w' ? 'R' : 'r';
      const side = san === 'O-O' ? 'K' : 'Q';
      const rightChar = color === 'w' ? side : side.toLowerCase();
      if (!state.castling.includes(rightChar)) return null;
      if (state.grid[row][4] !== kingChar) return null;
      if (side === 'K') {
        if (state.grid[row][7] !== rookChar) return null;
        if (state.grid[row][5] || state.grid[row][6]) return null;
        if (isSquareAttacked(state.grid, row, 4, opp) || isSquareAttacked(state.grid, row, 5, opp) || isSquareAttacked(state.grid, row, 6, opp)) return null;
        const next = applyMoveClone(state, row, 4, row, 6, null, false, 'K');
        const from = coordsToSquare(row, 4);
        const to = coordsToSquare(row, 6);
        return { state: next, meta: { from, to, uci: from + to, san: rawSan, color, captured: null, materialSacrificed: 0 } };
      } else {
        if (state.grid[row][0] !== rookChar) return null;
        if (state.grid[row][1] || state.grid[row][2] || state.grid[row][3]) return null;
        if (isSquareAttacked(state.grid, row, 4, opp) || isSquareAttacked(state.grid, row, 3, opp) || isSquareAttacked(state.grid, row, 2, opp)) return null;
        const next = applyMoveClone(state, row, 4, row, 2, null, false, 'Q');
        const from = coordsToSquare(row, 4);
        const to = coordsToSquare(row, 2);
        return { state: next, meta: { from, to, uci: from + to, san: rawSan, color, captured: null, materialSacrificed: 0 } };
      }
    }

    let promo = null;
    const promoMatch = san.match(/=?([QRBN])$/i);
    if (promoMatch && san.length >= 3) {
      if (san.includes('=') || /[18][QRBN]$/i.test(san)) {
        promo = promoMatch[1].toUpperCase();
        san = san.replace(/=?[QRBN]$/i, '');
      }
    }

    const match = san.match(/^([KQRBN])?([a-h])?([1-8])?(x)?([a-h][1-8])$/);
    if (!match) return null;

    const pieceType = match[1] || 'P';
    const disambFile = match[2] ? match[2].charCodeAt(0) - 97 : -1;
    const disambRank = match[3] ? 8 - parseInt(match[3], 10) : -1;
    const isCapture = Boolean(match[4]);
    const dest = squareToCoords(match[5]);
    if (!dest) return null;

    const targetChar = color === 'w' ? pieceType : pieceType.toLowerCase();
    let chosen = null;

    for (let r = 0; r < 8; r++) {
      if (disambRank !== -1 && r !== disambRank) continue;
      for (let f = 0; f < 8; f++) {
        if (disambFile !== -1 && f !== disambFile) continue;
        if (state.grid[r][f] !== targetChar) continue;
        const destPiece = state.grid[dest.r][dest.f];
        if (destPiece && pieceColor(destPiece) === color) continue;
        const epCapture =
          pieceType === 'P' &&
          isCapture &&
          !destPiece &&
          state.enPassant &&
          state.enPassant.r === dest.r &&
          state.enPassant.f === dest.f;

        if (!canPieceReach(state.grid, r, f, dest.r, dest.f, pieceType, isCapture, color, state.enPassant)) {
          continue;
        }
        const next = applyMoveClone(state, r, f, dest.r, dest.f, promo, epCapture, null);
        if (!isInCheck(next.grid, color)) {
          chosen = { r, f, destPiece, epCapture, next };
          break;
        }
      }
      if (chosen) break;
    }

    if (!chosen) return null;

    const from = coordsToSquare(chosen.r, chosen.f);
    const to = coordsToSquare(dest.r, dest.f);
    const uci = from + to + (promo ? promo.toLowerCase() : '');
    const capturedChar = chosen.epCapture ? (color === 'w' ? 'p' : 'P') : chosen.destPiece;
    const capturedVal = capturedChar ? (PIECE_VALUES[capturedChar.toUpperCase()] || 0) : 0;
    const movedVal = PIECE_VALUES[promo || pieceType] || 0;

    // Detect simple tactical sacrifice: landed piece is attacked by opponent and worth more than captured piece
    let materialSacrificed = 0;
    if (movedVal >= 3) {
      const attackerVal = lowestAttackerValue(chosen.next.grid, dest.r, dest.f, opp);
      if (attackerVal > 0) {
        const net = movedVal - capturedVal;
        if (net >= 2 && (attackerVal < movedVal || !isSquareAttacked(chosen.next.grid, dest.r, dest.f, color))) {
          materialSacrificed = net;
        }
      }
    }

    return {
      state: chosen.next,
      meta: { from, to, uci, san: rawSan, color, captured: capturedChar || null, materialSacrificed }
    };
  }

  function applySanMove(state, rawSan) {
    const res = applySanMoveDetailed(state, rawSan);
    return res ? res.state : null;
  }

  function hasAnyLegalMove(state) {
    const color = state.turn;
    for (let fr = 0; fr < 8; fr++) {
      for (let ff = 0; ff < 8; ff++) {
        const p = state.grid[fr][ff];
        if (!p || pieceColor(p) !== color) continue;
        const pieceType = p.toUpperCase();
        for (let tr = 0; tr < 8; tr++) {
          for (let tf = 0; tf < 8; tf++) {
            if (fr === tr && ff === tf) continue;
            const destPiece = state.grid[tr][tf];
            if (destPiece && pieceColor(destPiece) === color) continue;
            const isCapture = Boolean(destPiece) || (pieceType === 'P' && state.enPassant && state.enPassant.r === tr && state.enPassant.f === tf);
            if (!canPieceReach(state.grid, fr, ff, tr, tf, pieceType, isCapture, color, state.enPassant)) continue;
            const epCapture = pieceType === 'P' && !destPiece && isCapture;
            const promo = pieceType === 'P' && (tr === 0 || tr === 7) ? 'Q' : null;
            const next = applyMoveClone(state, fr, ff, tr, tf, promo, epCapture, null);
            if (!isInCheck(next.grid, color)) return true;
          }
        }
      }
    }
    return false;
  }

  function stateToFen(state) {
    const ep = state.enPassant ? coordsToSquare(state.enPassant.r, state.enPassant.f) : '-';
    return `${gridToPlacement(state.grid)} ${state.turn} ${state.castling || '-'} ${ep} ${state.halfmove} ${state.fullmove}`;
  }

  function createInitialState() {
    return {
      grid: cloneGrid(START_PLACEMENT),
      turn: 'w',
      castling: 'KQkq',
      enPassant: null,
      halfmove: 0,
      fullmove: 1
    };
  }

  function getTerminalStatusFromState(state) {
    if (!state) return null;
    const anyLegal = hasAnyLegalMove(state);
    if (anyLegal) return null;
    if (isInCheck(state.grid, state.turn)) {
      return { type: 'checkmate', winner: state.turn === 'w' ? 'b' : 'w' };
    }
    return { type: 'stalemate', winner: null };
  }

  // Extract SAN string from a single Chess.com move node (handles figurine icons like knight-white)
  function extractSanFromNode(node) {
    if (!node) return '';
    let text = '';
    const figEl = node.querySelector('[data-figurine]');
    if (figEl) {
      const fig = (figEl.getAttribute('data-figurine') || '').trim();
      const key = fig.replace(/-(white|black)$/i, '').toLowerCase();
      if (FIGURINE_MAP[fig]) {
        text += FIGURINE_MAP[fig];
      } else if (FIGURINE_MAP[key]) {
        text += FIGURINE_MAP[key];
      }
    } else {
      const iconEl = node.querySelector('.icon-font-chess, [class*="figurine"], [class*="knight"], [class*="bishop"], [class*="rook"], [class*="queen"], [class*="king"]');
      if (iconEl) {
        for (const c of iconEl.classList) {
          const base = c.replace(/-(white|black)$/i, '').toLowerCase();
          if (FIGURINE_MAP[base]) {
            text += FIGURINE_MAP[base];
            break;
          }
        }
      }
    }

    const rawText = (node.textContent || '').trim().replace(/\s+/g, '');
    if (!rawText || /^\d+\.+$/.test(rawText) || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(rawText)) {
      return '';
    }
    if (text && /^[KQRBN]/.test(rawText)) {
      return rawText;
    }
    return text + rawText;
  }

  function getBoardRoot(board) {
    if (!board) return null;
    return board.shadowRoot || board;
  }

  function queryAllDeep(root, selector, maxDepth = 4) {
    const results = [];
    if (!root) return results;
    const seen = new Set();

    function walk(node, depth) {
      if (!node || seen.has(node) || depth > maxDepth) return;
      seen.add(node);
      try {
        if (node.querySelectorAll) {
          for (const el of node.querySelectorAll(selector)) {
            results.push(el);
          }
          for (const el of node.querySelectorAll('*')) {
            if (el.shadowRoot) {
              walk(el.shadowRoot, depth + 1);
            }
          }
        }
      } catch {
        // ignore inaccessible nodes
      }
    }

    walk(root, 0);
    return results;
  }

  // Collect ordered SAN moves from Chess.com move list up to the currently selected move
  function findMoveListElement() {
    return document.querySelector(
      'wc-simple-move-list, .move-list, .vertical-move-list, [data-cy="move-list"], .play-controller-moveList, .move-list-wrapper-component'
    );
  }

  function readMoveListSan(includeAfterSelected = false) {
    const moveListEl = findMoveListElement();
    if (!moveListEl) return null;

    const listRoot = moveListEl.shadowRoot || moveListEl;
    // Collect mainline move nodes (skip variation lines inside parentheses if present)
    const nodes = Array.from(
      listRoot.querySelectorAll('.main-line-ply, .node-highlight-content, .move-text-component, .node, [data-node], .move-node')
    );

    if (nodes.length === 0) return null;

    // Deduplicate nested elements (e.g., .node wrapping .node-highlight-content)
    const uniqueNodes = [];
    for (const el of nodes) {
      if (el.closest && el.closest('.sub-line, .variation, .comment')) continue;
      if (uniqueNodes.some((prev) => prev.contains(el) || el.contains(prev))) {
        const idx = uniqueNodes.findIndex((prev) => prev.contains(el));
        if (idx !== -1 && (el.classList.contains('node-highlight-content') || el.classList.contains('main-line-ply'))) {
          uniqueNodes[idx] = el;
        }
        continue;
      }
      uniqueNodes.push(el);
    }

    const moves = [];
    let selectedIndex = -1;

    for (let i = 0; i < uniqueNodes.length; i++) {
      const el = uniqueNodes[i];
      const san = extractSanFromNode(el);
      if (!san) continue;

      const isSelected =
        el.classList.contains('selected') ||
        el.classList.contains('highlight') ||
        Boolean(el.querySelector('.selected')) ||
        Boolean(el.closest && el.closest('.selected'));

      moves.push(san);
      if (isSelected) {
        selectedIndex = moves.length - 1;
      }
    }

    if (moves.length === 0) return null;
    if (!includeAfterSelected && selectedIndex >= 0) {
      return moves.slice(0, selectedIndex + 1);
    }
    return moves;
  }

  function getFullMoveHistory() {
    const allSan = readMoveListSan(true);
    if (!allSan || allSan.length === 0) return null;

    let state = createInitialState();
    const initialFen = stateToFen(state);
    const fens = [initialFen];
    const moves = [];

    for (let i = 0; i < allSan.length; i++) {
      const san = allSan[i];
      const fenBefore = stateToFen(state);
      const res = applySanMoveDetailed(state, san);
      if (!res) break;
      state = res.state;
      const fenAfter = stateToFen(state);
      const terminal = getTerminalStatusFromState(state);
      fens.push(fenAfter);
      moves.push({
        ply: i + 1,
        moveNumber: Math.floor(i / 2) + 1,
        ...res.meta,
        fenBefore,
        fenAfter,
        terminal
      });
    }

    if (moves.length === 0) return null;
    return { initialFen, fens, moves };
  }

  function findMainBoard() {
    const candidates = Array.from(
      document.querySelectorAll('wc-chess-board, chess-board, [id^="board-single"], .board-layout-chessboard .board')
    );
    let best = null;
    let bestArea = 0;

    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 120) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        best = el;
      }
    }
    return best;
  }

  function isBoardFlipped(board) {
    if (!board) return false;

    // 1. Direct attribute / class check on board and close wrapper
    if (board.classList.contains('flipped') || board.getAttribute('orientation') === 'black') {
      return true;
    }
    if (board.closest && board.closest('.flipped, [orientation="black"]')) {
      return true;
    }

    const root = getBoardRoot(board);
    const boardRect = board.getBoundingClientRect ? board.getBoundingClientRect() : null;

    // 2. Check rendered board coordinate labels (1-8 / a-h) — 100% matches visual screen orientation!
    if (boardRect && boardRect.width >= 120 && boardRect.height >= 120) {
      let coordEls = Array.from(root.querySelectorAll('svg.coordinates text, .coordinate-light, .coordinate-dark, text[class*="coordinate"]'));
      if (coordEls.length === 0) {
        coordEls = queryAllDeep(board, 'svg.coordinates text, .coordinate-light, .coordinate-dark, text[class*="coordinate"]');
      }
      for (const el of coordEls) {
        const t = (el.textContent || '').trim();
        if (!t || !el.getBoundingClientRect) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const relX = (r.left + r.width / 2 - boardRect.left) / boardRect.width;
        const relY = (r.top + r.height / 2 - boardRect.top) / boardRect.height;
        if (t === '1' && relY < 0.3) return true;
        if (t === '1' && relY > 0.7) return false;
        if (t === '8' && relY > 0.7) return true;
        if (t === '8' && relY < 0.3) return false;
        if (t === 'a' && relX > 0.7) return true;
        if (t === 'a' && relX < 0.3) return false;
        if (t === 'h' && relX < 0.3) return true;
        if (t === 'h' && relX > 0.7) return false;
      }

      // 3. Piece geometry cross-check: compare algebraic rank from class vs visual Y position
      let pieces = Array.from(root.querySelectorAll('.piece'));
      if (pieces.length === 0) {
        pieces = queryAllDeep(board, '.piece');
      }
      for (const p of pieces) {
        if (!p.getBoundingClientRect || p.classList.contains('dragging')) continue;
        const sq = parseSquareClass(p.classList);
        if (!sq) continue;
        const rankNum = 8 - sq.r; // 1..8
        if (rankNum >= 3 && rankNum <= 6) continue;
        const pr = p.getBoundingClientRect();
        if (pr.width === 0 && pr.height === 0) continue;
        const relY = (pr.top + pr.height / 2 - boardRect.top) / boardRect.height;
        if (rankNum <= 2) return relY < 0.5;
        if (rankNum >= 7) return relY > 0.5;
      }
    }

    return false;
  }

  function parseSquareClass(cls) {
    for (const c of cls) {
      if (/^square-[1-8][1-8]$/.test(c)) {
        return {
          f: parseInt(c[7], 10) - 1,
          r: 7 - (parseInt(c[8], 10) - 1)
        };
      }
      if (/^square-[a-h][1-8]$/.test(c)) {
        return {
          f: c.charCodeAt(7) - 97,
          r: 8 - parseInt(c[8], 10)
        };
      }
    }
    return null;
  }

  function parsePieceCode(el) {
    for (const c of el.classList) {
      if (PIECE_MAP[c]) return PIECE_MAP[c];
    }
    const dataPiece = el.getAttribute ? (el.getAttribute('data-piece') || '') : '';
    if (PIECE_MAP[dataPiece.toLowerCase()]) return PIECE_MAP[dataPiece.toLowerCase()];

    // Check inline background-image or nested <img> src for piece code (e.g., .../wp.png or .../bk.svg)
    const imgSrc = el.querySelector ? (el.querySelector('img')?.getAttribute('src') || '') : '';
    const bgInline = (el.style && el.style.backgroundImage) ? el.style.backgroundImage : '';
    const combined = `${imgSrc} ${bgInline}`;
    const m = combined.match(/(?:^|\/)([wb][prnbqk])\.(?:png|svg|webp)/i);
    if (m && PIECE_MAP[m[1].toLowerCase()]) return PIECE_MAP[m[1].toLowerCase()];

    // Try computed style only if nothing matched above
    try {
      const bg = window.getComputedStyle(el).backgroundImage || '';
      const mc = bg.match(/(?:^|\/)([wb][prnbqk])\.(?:png|svg|webp)/i);
      if (mc && PIECE_MAP[mc[1].toLowerCase()]) return PIECE_MAP[mc[1].toLowerCase()];
    } catch {
      // ignore
    }
    return null;
  }

  function parseCoordsFromGeometry(el, boardRect, flipped) {
    if (!el.getBoundingClientRect || !boardRect || boardRect.width < 120 || boardRect.height < 120) {
      return null;
    }
    const pr = el.getBoundingClientRect();
    if (pr.width < 5 || pr.height < 5) return null;
    const cx = pr.left + pr.width / 2;
    const cy = pr.top + pr.height / 2;
    let col = Math.floor(((cx - boardRect.left) / boardRect.width) * 8);
    let row = Math.floor(((cy - boardRect.top) / boardRect.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    if (flipped) {
      col = 7 - col;
      row = 7 - row;
    }
    return { r: row, f: col };
  }

  function readDomGrid(board) {
    const grid = Array.from({ length: 8 }, () => Array(8).fill(null));
    if (!board) return null;

    const flipped = isBoardFlipped(board);
    const boardRect = board.getBoundingClientRect ? board.getBoundingClientRect() : null;
    const root = getBoardRoot(board);

    let pieces = Array.from(root.querySelectorAll('.piece, [data-piece]'));
    if (pieces.length === 0) {
      pieces = queryAllDeep(board, '.piece, [data-piece]');
    }
    // Fallback: search whole document if board host is a sibling overlay
    if (pieces.length === 0 && boardRect && boardRect.width >= 120) {
      const globalPieces = Array.from(document.querySelectorAll('.piece, [data-piece]'));
      pieces = globalPieces.filter((el) => {
        if (!el.getBoundingClientRect) return false;
        const r = el.getBoundingClientRect();
        return r.left >= boardRect.left - 4 && r.right <= boardRect.right + 4 && r.top >= boardRect.top - 4 && r.bottom <= boardRect.bottom + 4;
      });
    }

    let count = 0;
    for (const el of pieces) {
      const cls = el.classList;
      if (cls.contains('dragging')) continue;

      const pieceCode = parsePieceCode(el);
      if (!pieceCode) continue;

      let sqCoords = parseSquareClass(cls);
      if (!sqCoords) {
        sqCoords = parseCoordsFromGeometry(el, boardRect, flipped);
      }
      if (!sqCoords) continue;

      grid[sqCoords.r][sqCoords.f] = pieceCode;
      count++;
    }

    return count > 0 ? grid : null;
  }

  function inferSideToMoveFromDom(board, grid) {
    // 1. Check highlighted last-move squares: the piece standing on a highlight square just moved!
    const root = getBoardRoot(board);
    let highlights = Array.from(root.querySelectorAll('.highlight'));
    if (highlights.length === 0) {
      highlights = queryAllDeep(board, '.highlight');
    }
    for (const hl of highlights) {
      const sqCoords = parseSquareClass(hl.classList);
      if (!sqCoords) continue;
      const p = grid[sqCoords.r][sqCoords.f];
      if (p) {
        return isWhitePiece(p) ? 'b' : 'w';
      }
    }

    // 2. Check active clock (.clock-player-turn)
    const activeClock = document.querySelector('.clock-player-turn');
    if (activeClock) {
      const isBlackClock = activeClock.classList.contains('clock-black');
      const isWhiteClock = activeClock.classList.contains('clock-white');
      if (isWhiteClock) return 'w';
      if (isBlackClock) return 'b';
    }

    return 'w';
  }

  function inferCastlingFromGrid(grid) {
    let castling = '';
    if (grid[7][4] === 'K') {
      if (grid[7][7] === 'R') castling += 'K';
      if (grid[7][0] === 'R') castling += 'Q';
    }
    if (grid[0][4] === 'k') {
      if (grid[0][7] === 'r') castling += 'k';
      if (grid[0][0] === 'r') castling += 'q';
    }
    return castling || '-';
  }

  function getCurrentPosition(board) {
    if (!board) return null;
    const domGrid = readDomGrid(board);
    const domPlacement = domGrid ? gridToPlacement(domGrid) : null;
    const flipped = isBoardFlipped(board);

    // Try exact reconstruction from move list first
    const moves = readMoveListSan(false);
    if (moves && moves.length > 0) {
      let state = createInitialState();
      let lastMove = null;
      const uciHistory = [];
      let ok = true;
      for (const san of moves) {
        const res = applySanMoveDetailed(state, san);
        if (!res) {
          ok = false;
          break;
        }
        state = res.state;
        lastMove = res.meta;
        uciHistory.push(res.meta.uci);
      }
      if (ok && (!domPlacement || gridToPlacement(state.grid) === domPlacement)) {
        return {
          fen: stateToFen(state),
          state,
          source: domPlacement ? 'movelist' : 'movelist-only',
          flipped,
          terminal: getTerminalStatusFromState(state),
          moveCount: moves.length,
          lastMove,
          uciHistory
        };
      }
    }

    if (!domGrid) {
      return null;
    }

    // Starting position check (when no moves have been made yet)
    const startPlacement = gridToPlacement(START_PLACEMENT);
    if (domPlacement === startPlacement) {
      const state = createInitialState();
      return {
        fen: stateToFen(state),
        state,
        source: 'startpos',
        flipped,
        terminal: null,
        moveCount: 0
      };
    }

    // Fallback: DOM placement + inferred turn/castling
    const turn = inferSideToMoveFromDom(board, domGrid);
    const castling = inferCastlingFromGrid(domGrid);
    const fallbackState = {
      grid: domGrid,
      turn,
      castling,
      enPassant: null,
      halfmove: 0,
      fullmove: 1
    };
    return {
      fen: stateToFen(fallbackState),
      state: fallbackState,
      source: 'dom',
      flipped,
      terminal: getTerminalStatusFromState(fallbackState),
      moveCount: moves ? moves.length : null
    };
  }

  function getDiagnostics(board) {
    const tag = board ? board.tagName.toLowerCase() : 'none';
    const hasShadow = Boolean(board && board.shadowRoot);
    const pieceCount = document.querySelectorAll('.piece').length;
    const ml = findMoveListElement();
    const moves = ml ? readMoveListSan() : null;
    return `tag=${tag}${hasShadow ? '(shadow)' : ''}, pieces=${pieceCount}, moves=${moves ? moves.length : 0}`;
  }

  // Fair Play & Page Mode Detection
  function getLoggedInUsername() {
    // Best-effort read of the current user's Chess.com handle from navigation DOM
    const selectors = [
      'a.nav-user-component[href*="/member/"]',
      '[data-test-element="sidebar-user-profile"] a[href*="/member/"]',
      '.nav-menu-area a.home-username-link[href*="/member/"]',
      '.sidebar-link[href*="/member/"]'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) {
        const href = el.getAttribute('href') || '';
        const m = href.match(/\/member\/([^/?#]+)/i);
        if (m) return m[1].toLowerCase();
      }
    }
    const bodyUser = document.body?.getAttribute('data-username') || document.querySelector('[data-username]')?.getAttribute('data-username');
    return bodyUser ? bodyUser.toLowerCase() : null;
  }

  function isGameFinished() {
    if (document.querySelector('.game-over-modal-content, .game-over-header-component, .live-game-over-component, .game-review-buttons-review')) {
      return true;
    }
    const resultEl = document.querySelector('.game-result, [data-cy="game-result"]');
    if (resultEl && /(1-0|0-1|1\/2|½|checkmate|draw|resign|timeout|aborted|победа|ничья|мат|время|сдался)/i.test(resultEl.textContent || '')) {
      return true;
    }
    // Check for rematch / new game / game review buttons indicating game over
    const buttons = Array.from(document.querySelectorAll('button, a'));
    const hasPostGame = buttons.some((b) => {
      const t = (b.textContent || '').trim().toLowerCase();
      return t === 'game review' || t === 'анализ партии' || t === 'rematch' || t === 'реванш';
    });
    const hasLiveAction = hasActiveGameControls();
    return hasPostGame && !hasLiveAction;
  }

  function hasActiveGameControls() {
    const resignOrDraw = document.querySelector(
      '.resign-button-component, [data-cy="resign-button"], [data-cy="draw-button"], [data-cy="abort-button"], ' +
      'button[aria-label*="Resign" i], button[aria-label*="Offer Draw" i], button[aria-label*="Abort" i], ' +
      'button[aria-label*="Сдаться" i], button[aria-label*="Ничья" i], button[aria-label*="Прервать" i]'
    );
    if (!resignOrDraw) return false;
    const rect = resignOrDraw.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isBotGame(path) {
    if (/^\/play\/computer/i.test(path) || /^\/game\/computer/i.test(path)) {
      return true;
    }
    // Check if either player tagline explicitly indicates a bot
    const botBadge = document.querySelector(
      '.player-tagline .user-tagline-bot, .user-tagline-component .bot, [data-cy="player-bot-badge"], .player-component [title*="Bot" i]'
    );
    return Boolean(botBadge);
  }

  function detectMode() {
    // Strip optional localization prefix like /ru/, /es/, /pt-br/
    const path = window.location.pathname.toLowerCase().replace(/^\/[a-z]{2}(?:-[a-z]{2})?(?=\/|$)/, '') || '/';

    // Always allowed study / analysis / broadcast / review pages
    if (/^\/analysis/.test(path) || /^\/game\/review/.test(path)) {
      return { allowed: true, mode: 'analysis', label: 'Анализ' };
    }
    if (/^\/events/.test(path) || /^\/watch/.test(path) || /^\/tv/.test(path)) {
      return { allowed: true, mode: 'spectator', label: 'Просмотр партии' };
    }
    if (/^\/(practice|endgames|openings|classroom|explorer|library|puzzles|daily)/.test(path) && !/^\/daily\/game/.test(path)) {
      return { allowed: true, mode: 'study', label: 'Разбор / Задачи' };
    }
    if (isBotGame(path)) {
      return { allowed: true, mode: 'bot', label: 'Игра с ботом' };
    }

    const isGameRoute = /^\/(game\/live|game\/daily|game\/\d+|live|play\/online)/.test(path);
    if (!isGameRoute) {
      return { allowed: true, mode: 'spectator', label: 'Просмотр' };
    }

    if (isGameFinished()) {
      return { allowed: true, mode: 'finished', label: 'Завершённая партия' };
    }

    // Active game: determine if the user is playing or merely spectating
    if (hasActiveGameControls()) {
      return { allowed: false, mode: 'live-player', label: 'Активная партия (Fair Play)' };
    }

    const myUser = getLoggedInUsername();
    if (myUser) {
      const playerEls = Array.from(
        document.querySelectorAll('.user-username-component, [data-test-element="user-tagline-username"], .player-component .user-tagline-username')
      );
      const isSeated = playerEls.some((el) => (el.textContent || '').trim().toLowerCase() === myUser);
      if (isSeated) {
        return { allowed: false, mode: 'live-player', label: 'Активная партия (Fair Play)' };
      }
    }

    return { allowed: true, mode: 'spectator', label: 'Просмотр партии' };
  }

  function getNativeEvalBarRect(board) {
    // 1. Check known Chess.com evaluation bar selectors
    const selectors = [
      'wc-evaluation-bar',
      '.evaluation-bar-bar',
      '.evaluation-bar-fill',
      '#board-layout-evaluation',
      '[class*="evaluation-bar"]'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width >= 10 && rect.width <= 52 && rect.height >= 120) {
        return rect;
      }
    }

    // 2. Geometry fallback: any narrow tall bar sitting right next to the left edge of the board
    if (board && board.getBoundingClientRect) {
      const br = board.getBoundingClientRect();
      const candidates = document.querySelectorAll('div, section, aside');
      for (const el of candidates) {
        if (el.id === 'sf19-eval-bar-root' || el.closest('#sf19-eval-bar-root')) continue;
        const r = el.getBoundingClientRect();
        if (r.width >= 12 && r.width <= 46 && r.height >= br.height * 0.72) {
          if (r.right >= br.left - 18 && r.right <= br.left + 8 && Math.abs(r.top - br.top) <= 24) {
            return r;
          }
        }
      }
    }
    return null;
  }

  function hasNativeChessComEvalBar(board) {
    return Boolean(getNativeEvalBarRect(board));
  }

  window.__SF19Parser = {
    findMainBoard,
    findMoveListElement,
    getBoardRoot,
    isBoardFlipped,
    getCurrentPosition,
    getFullMoveHistory,
    getDiagnostics,
    detectMode,
    getNativeEvalBarRect,
    hasNativeChessComEvalBar
  };
})();
