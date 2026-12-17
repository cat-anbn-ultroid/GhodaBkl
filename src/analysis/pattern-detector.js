import { Chess } from 'chess.js';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const LABELS = {
  fork: 'Missed fork opportunity',
  pin: 'Missed pin opportunity',
  skewer: 'Missed skewer opportunity',
  capture: 'Missed valuable capture',
  check: 'Missed forcing check',
  promotion: 'Missed promotion',
  exposed: 'Piece left vulnerable'
};

function parseUci(uci) {
  if (!uci || uci.length < 4) return null;
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

function findLegalMove(chess, uci) {
  const parsed = parseUci(uci);
  if (!parsed) return null;
  return chess.moves({ verbose: true }).find(m =>
    m.from === parsed.from && m.to === parsed.to &&
    (m.promotion || '') === (parsed.promotion || '')
  ) || null;
}

function isForkAfterBestMove(beforeFen, bestMove, moverColor) {
  const chess = new Chess(beforeFen);
  const move = parseUci(bestMove);
  if (!move) return false;
  try { chess.move(move); } catch { return false; }
  const movedPiece = chess.get(move.to);
  if (!movedPiece || movedPiece.color !== moverColor) return false;
  const enemy = moverColor === 'w' ? 'b' : 'w';
  const board = chess.board();
  const targets = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = board[r][c];
    if (!p || p.color !== enemy || VALUE[p.type] < 3) continue;
    const square = 'abcdefgh'[c] + (8-r);
    try {
      const attackers = chess.attackers(square, moverColor);
      if (attackers.includes(move.to)) targets.push({ square, value: VALUE[p.type] });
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
      if (attackers.length > 0 && attackers.length > defenders.length) {
        found.push({ square, piece: p.type, value: VALUE[p.type], attackers: attackers.length, defenders: defenders.length });
      }
    } catch {}
  }
  return found;
}

function missedPromotion(beforeFen, bestMove, playedUci) {
  const chess = new Chess(beforeFen);
  const best = findLegalMove(chess, bestMove);
  const played = findLegalMove(chess, playedUci);
  return !!best?.promotion && !played?.promotion;
}

export function extractBlunderPatterns(analyses, games) {
  const buckets = new Map();
  const add = (key, move, game, confidence, detail) => {
    if (!buckets.has(key)) buckets.set(key, {
      key, label: LABELS[key], occurrences: 0, gameIds: new Set(), totalCp: 0,
      examples: [], confidence, byClass: { Blunder: 0, Mistake: 0, Inaccuracy: 0 }
    });
    const bucket = buckets.get(key);
    bucket.occurrences++;
    bucket.gameIds.add(game.id);
    bucket.totalCp += Number(move.cpl || 0);
    if (bucket.byClass[move.classification] !== undefined) bucket.byClass[move.classification]++;
    if (confidence === 'probable') bucket.confidence = 'probable';
    if (bucket.examples.length < 12) bucket.examples.push({
      gameId: game.id, opponent: game.opponent || 'Unknown opponent', date: game.date || '',
      ply: move.ply, moveNumber: move.moveNumber, color: move.color,
      played: move.san, bestSan: move.bestSan || '', cpl: move.cpl,
      phase: move.phase, classification: move.classification,
      beforeFen: move.beforeFen, detail
    });
  };

  const gameById = new Map(games.map(g => [g.id, g]));
  const candidates = { Blunder: [], Mistake: [], Inaccuracy: [] };
  for (const analysis of analyses.values()) {
    const game = gameById.get(analysis.gameId);
    if (!game) continue;
    for (const move of analysis.moves || []) {
      if (move.color !== (game.playerColor === 'white' ? 'w' : 'b')) continue;
      if (!move.beforeFen || !move.bestMove || !candidates[move.classification]) continue;
      candidates[move.classification].push({ move, game });
    }
  }

  // Sample each severity band separately so inaccuracies are not hidden by
  // the much larger centipawn losses. Full engine classifications remain intact.
  const sampled = [];
  for (const classification of ['Blunder', 'Mistake', 'Inaccuracy']) {
    candidates[classification].sort((a, b) => Number(b.move.cpl || 0) - Number(a.move.cpl || 0));
    sampled.push(...candidates[classification].slice(0, 75));
  }

  for (const { move, game } of sampled) {
    const moverColor = move.color;
    const bestMove = move.bestMove;
    const playedMove = move.uci;

    if (isForkAfterBestMove(move.beforeFen, bestMove, moverColor)) {
      add('fork', move, game, 'probable', 'The engine-preferred move creates a double attack on at least two valuable enemy pieces.');
    }
    for (const motif of lineMotifsAfterBestMove(move.beforeFen, bestMove, moverColor)) {
      add(motif, move, game, 'candidate', motif === 'pin'
        ? 'The engine-preferred move creates a line attack that can restrict or win a more valuable piece.'
        : 'The engine-preferred move creates a line attack against a more valuable piece behind a less valuable target.');
    }

    const before = new Chess(move.beforeFen);
    const best = findLegalMove(before, bestMove);
    const played = findLegalMove(before, playedMove);
    if (best?.captured && !played?.captured) {
      add('capture', move, game, 'probable', 'The engine-preferred move captures material, while the played move does not.');
    }
    if (best && played && (best.san.includes('+') || best.san.includes('#')) && !played.san.includes('+') && !played.san.includes('#')) {
      add('check', move, game, 'probable', 'The engine-preferred move gives check or mate; the played move gives neither.');
    }
    if (missedPromotion(move.beforeFen, bestMove, playedMove)) {
      add('promotion', move, game, 'probable', 'The engine-preferred move promotes a pawn, while the played move does not.');
    }
    if (move.afterFen) {
      const exposed = exposedPieces(move.afterFen, moverColor);
      if (exposed.length) {
        const detail = 'After the played move, ' + exposed.slice(0, 3).map(p =>
          p.piece.toUpperCase() + ' on ' + p.square + ' is attacked ' + p.attackers + ' time(s) and defended ' + p.defenders + ' time(s)'
        ).join('; ') + '. This is a tactical vulnerability candidate, not proof of a forced loss.';
        add('exposed', move, game, 'candidate', detail);
      }
    }
  }

  return [...buckets.values()].map(bucket => ({
    ...bucket,
    gamesAffected: bucket.gameIds.size,
    gameIds: [...bucket.gameIds],
    averageCp: bucket.occurrences ? Math.round(bucket.totalCp / bucket.occurrences) : 0,
    examples: bucket.examples.sort((a, b) => b.cpl - a.cpl)
  })).sort((a, b) => (b.gamesAffected * 100 + b.occurrences) - (a.gamesAffected * 100 + a.occurrences));
}
