import { Chess } from 'chess.js';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const LABELS = {
  fork: 'Missed fork opportunity',
  pin: 'Missed pin opportunity',
  skewer: 'Missed skewer opportunity',
  capture: 'Missed valuable capture',
  check: 'Missed check opportunity',
  exposed: 'Piece left exposed'
};

function parseUci(uci) {
  if (!uci || uci.length < 4) return null;
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

function pieceAt(chess, square) { return chess.get(square); }

function isForkAfterBestMove(beforeFen, bestMove, moverColor) {
  const chess = new Chess(beforeFen);
  const move = parseUci(bestMove);
  if (!move) return false;
  try { chess.move(move); } catch { return false; }
  const movedPiece = pieceAt(chess, move.to);
  if (!movedPiece || movedPiece.color !== moverColor) return false;
  const enemy = moverColor === 'w' ? 'b' : 'w';
  const board = chess.board();
  const targets = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = board[r][c];
    if (!p || p.color !== enemy || p.type === 'p' && VALUE[p.type] < 1) continue;
    const square = 'abcdefgh'[c] + (8-r);
    try {
      const attackers = chess.attackers(square, moverColor);
      if (attackers.includes(move.to) && VALUE[p.type] >= 3) targets.push({ square, value: VALUE[p.type] });
    } catch {}
  }
  return targets.length >= 2;
}

function lineMotifsAfterBestMove(beforeFen, bestMove, moverColor) {
  const chess = new Chess(beforeFen);
  const move = parseUci(bestMove);
  if (!move) return [];
  try { chess.move(move); } catch { return []; }
  const moved = chess.get(move.to);
  if (!moved || moved.color !== moverColor || !['b', 'r', 'q'].includes(moved.type)) return [];
  const enemy = moverColor === 'w' ? 'b' : 'w';
  const board = chess.board();
  const file = 'abcdefgh'.indexOf(move.to[0]);
  const rank = Number(move.to[1]);
  const dirs = moved.type === 'b' ? [[1,1],[1,-1],[-1,1],[-1,-1]]
    : moved.type === 'r' ? [[1,0],[-1,0],[0,1],[0,-1]]
    : [[1,1],[1,-1],[-1,1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]];
  const found = new Set();
  for (const [df, dr] of dirs) {
    let f = file + df, r = rank + dr, first = null;
    while (f >= 0 && f < 8 && r >= 1 && r <= 8) {
      const p = board[8-r][f];
      if (p) {
        if (!first) {
          if (p.color !== enemy) break;
          first = p;
        } else {
          if (p.color === enemy) {
            if (first.type !== 'k' && p.type === 'k') found.add('pin');
            else if (VALUE[first.type] < VALUE[p.type] && ['q','r'].includes(p.type)) found.add('pin');
            else if (VALUE[first.type] >= 5 && VALUE[first.type] > VALUE[p.type] && VALUE[p.type] >= 3) found.add('skewer');
          }
          break;
        }
      }
      f += df; r += dr;
    }
  }
  return [...found];
}

function isMissedCapture(beforeFen, bestMove, playedUci, moverColor) {
  const chess = new Chess(beforeFen);
  const best = parseUci(bestMove), played = parseUci(playedUci);
  if (!best || !played || bestMove === playedUci) return false;
  const bestLegal = chess.moves({ verbose: true }).find(m => m.from === best.from && m.to === best.to && (m.promotion || '') === (best.promotion || ''));
  const playedLegal = chess.moves({ verbose: true }).find(m => m.from === played.from && m.to === played.to && (m.promotion || '') === (played.promotion || ''));
  return !!bestLegal?.captured && !playedLegal?.captured && bestLegal.color === moverColor;
}

function isMissedCheck(beforeFen, bestMove, playedUci, moverColor) {
  const chess = new Chess(beforeFen);
  const best = parseUci(bestMove), played = parseUci(playedUci);
  if (!best || !played || bestMove === playedUci) return false;
  const legal = chess.moves({ verbose: true });
  const b = legal.find(m => m.from === best.from && m.to === best.to && (m.promotion || '') === (best.promotion || ''));
  const p = legal.find(m => m.from === played.from && m.to === played.to && (m.promotion || '') === (played.promotion || ''));
  return !!b && !!p && b.color === moverColor && (b.san.includes('+') || b.san.includes('#')) && !p.san.includes('+') && !p.san.includes('#');
}

function exposedPieces(afterFen, moverColor) {
  const chess = new Chess(afterFen);
  const enemy = moverColor === 'w' ? 'b' : 'w';
  const board = chess.board();
  const found = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = board[r][c];
    if (!p || p.color !== moverColor || p.type === 'p' || p.type === 'k') continue;
    const square = 'abcdefgh'[c] + (8-r);
    try {
      const attackers = chess.attackers(square, enemy);
      const defenders = chess.attackers(square, moverColor);
      if (attackers.length > defenders.length) found.push({ square, piece: p.type, value: VALUE[p.type] });
    } catch {}
  }
  return found;
}

export function extractBlunderPatterns(analyses, games) {
  const buckets = new Map();
  const add = (key, move, game, confidence, detail) => {
    if (!buckets.has(key)) buckets.set(key, { key, label: LABELS[key], occurrences: 0, gameIds: new Set(), totalCp: 0, examples: [], confidence });
    const b = buckets.get(key);
    b.occurrences++;
    b.gameIds.add(game.id);
    b.totalCp += Number(move.cpl || 0);
    if (b.examples.length < 12) b.examples.push({
      gameId: game.id, opponent: game.opponent || 'Unknown opponent', date: game.date || '',
      ply: move.ply, moveNumber: move.moveNumber, color: move.color,
      played: move.san, bestSan: move.bestSan || '', cpl: move.cpl, phase: move.phase,
      beforeFen: move.beforeFen, detail
    });
  };

  const gameById = new Map(games.map(g => [g.id, g]));
  const candidates = [];
  for (const analysis of analyses.values()) {
    const game = gameById.get(analysis.gameId);
    if (!game) continue;
    for (const move of analysis.moves || []) {
      if (!move.beforeFen || !['Blunder', 'Mistake'].includes(move.classification)) continue;
      candidates.push({ move, game });
    }
  }
  // Keep the initial browser-side motif pass bounded: examine the most costly
  // mistakes first. The full engine scan remains intact and this cap can be raised later.
  candidates.sort((a, b) => Number(b.move.cpl || 0) - Number(a.move.cpl || 0));
  for (const { move, game } of candidates.slice(0, 1200)) {
      const moverColor = move.color;
      if (isForkAfterBestMove(move.beforeFen, move.bestMove, moverColor)) {
        add('fork', move, game, 'probable', 'The engine-preferred move creates a double attack on valuable enemy pieces.');
      }
      if (isMissedCapture(move.beforeFen, move.bestMove, move.uci, moverColor)) {
        add('capture', move, game, 'probable', 'The engine-preferred move captures a piece; the played move did not.');
      }
      if (isMissedCheck(move.beforeFen, move.bestMove, move.uci, moverColor)) {
        add('check', move, game, 'probable', 'The engine-preferred move gives check; the played move does not.');
      }
      if (move.afterFen) {
        const exposed = exposedPieces(move.afterFen, moverColor);
        if (exposed.length) add('exposed', move, game, 'candidate', 'After the played move, one or more valuable pieces are attacked more times than they are defended.');
      }
    }
  }

  return [...buckets.values()].map(b => ({
    ...b, gamesAffected: b.gameIds.size, gameIds: [...b.gameIds],
    averageCp: b.occurrences ? Math.round(b.totalCp / b.occurrences) : 0
  })).sort((a, b) => (b.gamesAffected * 100 + b.occurrences) - (a.gamesAffected * 100 + a.occurrences));
}
