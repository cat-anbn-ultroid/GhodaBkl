import { Chess } from 'chess.js';

const SEVERITY = ['Blunder', 'Mistake', 'Inaccuracy'];
const WEIGHT = { Blunder: 3, Mistake: 2, Inaccuracy: 1 };

function safeMove(fen, uci) {
  if (!fen || !uci || uci.length < 4) return null;
  try {
    const chess = new Chess(fen);
    return chess.moves({ verbose: true }).find(m =>
      m.from === uci.slice(0, 2) && m.to === uci.slice(2, 4) &&
      (m.promotion || '') === (uci[4] || '')
    ) || null;
  } catch { return null; }
}

function emptyBucket(key, title, explanation) {
  return { key, title, explanation, occurrences: 0, games: new Set(), totalCp: 0,
    weightedImpact: 0, bySeverity: { Blunder: 0, Mistake: 0, Inaccuracy: 0 }, examples: [] };
}

function add(bucket, move, game) {
  bucket.occurrences++;
  bucket.games.add(game.id);
  bucket.totalCp += Number(move.cpl || 0);
  bucket.weightedImpact += Number(move.cpl || 0) * WEIGHT[move.classification];
  if (bucket.bySeverity[move.classification] !== undefined) bucket.bySeverity[move.classification]++;
  if (bucket.examples.length < 8) bucket.examples.push({
    gameId: game.id, ply: move.ply, moveNumber: move.moveNumber,
    opponent: game.opponent, date: game.date, played: move.san,
    bestSan: move.bestSan, cpl: move.cpl, classification: move.classification,
    phase: move.phase, beforeFen: move.beforeFen, detail: bucket.explanation
  });
}

export function buildChessDNA(analyses, games) {
  const gameById = new Map(games.map(g => [g.id, g]));
  const records = [...analyses.values()].filter(a => a.complete);
  const gameCount = records.length;
  const allMoves = [];
  const errorMoves = [];
  const byPhase = new Map();
  const byMoveType = new Map();
  const bySeverity = { Blunder: 0, Mistake: 0, Inaccuracy: 0 };
  const buckets = new Map();
  const captureCandidates = [];

  const ensure = (map, key, title, explanation) => {
    if (!map.has(key)) map.set(key, emptyBucket(key, title, explanation));
    return map.get(key);
  };

  for (const record of records) {
    const game = gameById.get(record.gameId);
    if (!game) continue;
    const moves = record.moves || [];
    for (let i = 0; i < moves.length; i++) {
      const move = moves[i];
      if (move.color !== (game.playerColor === 'white' ? 'w' : 'b')) continue;
      allMoves.push(move);
      if (!SEVERITY.includes(move.classification)) continue;
      const item = { ...move, gameId: game.id };
      errorMoves.push(item);
      bySeverity[move.classification]++;

      const phase = move.phase || 'Unknown';
      add(ensure(byPhase, phase, phase + ' decisions',
        'Your saved engine classifications occur in the ' + phase.toLowerCase() + ' phase. This is a location pattern, not proof of a specific thinking error.'), item, game);
      const type = move.moveType || 'Unknown';
      add(ensure(byMoveType, type, type + ' moves',
        'Your errors are associated with moves recorded as ' + type.toLowerCase() + ' moves. This describes the move you played, not necessarily the cause.'), item, game);

      const reply = moves[i + 1];
      if (reply && reply.beforeFen === move.afterFen && reply.bestMove) captureCandidates.push({ item, game, reply });

      if (move.moveType === 'Quiet' && move.classification === 'Blunder') {
        add(ensure(buckets, 'quiet-blunder', 'Quiet moves with major evaluation drops',
          'These are non-capturing, non-checking moves followed by a large engine evaluation loss. Review the opponent\'s forcing reply in each position.'), item, game);
      }
    }
  }

  // Reconstruct only the highest-impact candidate positions. Counts above still
  // include every player's classified error; this cap bounds expensive chess.js work.
  captureCandidates.sort((a,b) => Number(b.item.cpl||0) - Number(a.item.cpl||0));
  for (const candidate of captureCandidates.slice(0, 250)) {
    const { item, game, reply } = candidate;
    const capture = safeMove(reply.beforeFen, reply.bestMove);
    if (capture && capture.captured && ['n','b','r','q'].includes(capture.captured)) {
      const pieceName = ({q:'queen',r:'rook',b:'bishop',n:'knight'})[capture.captured];
      const explanation = 'After ' + item.san + ', the engine\'s best reply ' + (reply.bestSan || reply.bestMove) +
        ' captures your ' + pieceName + '. This is an engine-line signal, not proof the opponent found it in the game.';
      add(ensure(buckets,'allowed-capture','Allowed an immediate valuable-piece capture',explanation),item,game);
    }
  }

  const rates = map => [...map.values()].map(b => ({
    ...b, gamesAffected: b.games.size, averageCp: b.occurrences ? Math.round(b.totalCp / b.occurrences) : 0,
    ratePer100: allMoves.length ? +(100 * b.occurrences / allMoves.length).toFixed(2) : 0
  })).sort((a, b) => b.weightedImpact - a.weightedImpact || b.occurrences - a.occurrences);

  const phaseRates = rates(byPhase);
  const moveTypeRates = rates(byMoveType);
  const tacticalPatterns = rates(buckets);
  const totalErrors = errorMoves.length;
  const totalCpLoss = errorMoves.reduce((n, m) => n + Number(m.cpl || 0), 0);
  const blundersPer100 = allMoves.length ? +(100 * bySeverity.Blunder / allMoves.length).toFixed(2) : 0;

  const priorities = [];
  if (blundersPer100 > 0) priorities.push({
    title: 'Reduce one-move blunders first',
    evidence: blundersPer100 + ' blunders per 100 analysed moves across ' + gameCount + ' fully scanned games.',
    action: 'Before every move, run a short safety check: opponent checks, captures, threats; then identify your undefended pieces.'
  });
  const capturePattern = tacticalPatterns.find(p => p.key === 'allowed-capture');
  if (capturePattern) priorities.push({
    title: 'Check what your opponent can capture',
    evidence: capturePattern.occurrences + ' error positions allow an engine-preferred immediate capture of a knight, bishop, rook or queen.',
    action: 'After choosing a move, pause and ask: what is the opponent\'s strongest capture or check?'
  });
  const phase = phaseRates.filter(p => p.occurrences >= 10).sort((a,b) => b.ratePer100-a.ratePer100)[0];
  if (phase) priorities.push({
    title: 'Review your ' + phase.title.toLowerCase(),
    evidence: phase.ratePer100 + ' classified errors per 100 moves in this phase, based on ' + phase.occurrences + ' errors.',
    action: 'Review a small sample from this phase and look for the concrete tactical or strategic cause before assigning a lesson.'
  });
  if (!priorities.length && gameCount) priorities.push({
    title: 'Build a reliable baseline',
    evidence: gameCount + ' complete games and ' + allMoves.length + ' engine-scored moves are available.',
    action: 'Continue analysing representative games. Avoid drawing a strong diagnosis from a small sample.'
  });

  return {
    gameCount, totalMoves: allMoves.length, totalErrors,
    bySeverity, blundersPer100, averageErrorCp: totalErrors ? Math.round(totalCpLoss / totalErrors) : 0,
    phaseRates, moveTypeRates, tacticalPatterns, priorities,
    coverage: games.length ? +(100 * gameCount / games.length).toFixed(1) : 0
  };
}
