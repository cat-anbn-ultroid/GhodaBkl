import { Chess } from 'chess.js';
import './style.css';
import { extractBlunderPatterns } from './analysis/pattern-detector.js';
import { buildChessDNA } from './analysis/chess-dna.js';

const state = {
  games: [], summary: null, view: 'overview', selectedGame: 0, ply: 0,
  search: '', resultFilter: 'all', colorFilter: 'all', openingFilter: null, analyses: new Map(),
  engine: null, engineReady: false, engineCurrent: null, engineInitPromise: null,
  analysisRunning: false, pauseRequested: false, analysisDepth: 8,
  reviewExplore: false, exploreFen: null, selectedSquare: null,
  expandedGame: null, puzzleItems: [], currentPuzzle: 0, puzzleChess: null,
  uploadedCount: 0, patternCacheKey: '', patternCache: [], blunderFilter: 'all', blunderLimit: 50, reviewedGameIds: new Set(JSON.parse(localStorage.getItem('chess360-reviewed-games') || '[]'))
};

const root = document.querySelector('#app');
const $ = (selector, parent = document) => parent.querySelector(selector);
const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
const pieceGlyph = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' }
};
const resultLabel = { win: 'Win', loss: 'Loss', draw: 'Draw', unknown: 'Unfinished' };
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const pct = (n, d) => d ? `${(100 * n / d).toFixed(1)}%` : '—';
const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const datePretty = (s) => s ? s.replaceAll('.', '-') : '—';
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function init() {
  root.innerHTML = '<div class="boot"><div class="boot-mark">♞</div><div class="boot-title">CHESS <span>360</span></div><div class="boot-sub">Loading your game archive…</div><div class="boot-bar"><i></i></div></div>';
  try {
    const res = await fetch('/data/games.json');
    if (!res.ok) throw new Error(`Could not load game archive (${res.status})`);
    const data = await res.json();
    state.games = data.games;
    state.summary = data.summary;
    await loadSavedAnalyses();
    render();
  } catch (err) {
    root.innerHTML = `<div class="fatal"><h1>Chess 360 could not load</h1><p>${esc(err.message)}</p><p>Run the project through <code>npm run dev</code> rather than opening index.html directly.</p></div>`;
  }
}

function render() {
  root.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="brand"><div class="brand-mark">♞</div><div><b>CHESS<span>360</span></b><small>PERFORMANCE INTELLIGENCE</small></div></div>
        <div class="side-label">WORKSPACE</div>
        <nav class="nav">
          ${navItem('overview', '◫', 'Overview')}
          ${navItem('games', '▤', 'My games', state.games.length)}
          ${navItem('review', '♟', 'Game review')}
          ${navItem('blunders', '⌁', 'Blunder DNA')}
          ${navItem('openings', '⌘', 'Opening lab')}
          ${navItem('phases', '◷', 'Game phases')}
          ${navItem('opponents', '◎', 'Opponent lab')}
        </nav>
        <div class="side-label side-label-gap">IMPROVEMENT</div>
        <nav class="nav">
          ${navItem('coach', '✳', 'AI chess coach')}
          ${navItem('training', '♜', 'Training center')}
          ${navItem('progress', '↗', 'Progress tracker')}
        </nav>
        <div class="sidebar-bottom">
          <div class="engine-status"><span class="status-dot ${state.engineReady ? 'on' : ''}"></span><div><b>${state.engineReady ? 'Stockfish ready' : 'Engine not started'}</b><small>${state.analysisRunning ? 'Analysis in progress' : 'Runs locally in your browser'}</small></div></div>
          <button class="side-import" data-action="upload"><span>＋</span> Import games</button>
          <div class="profile"><div class="avatar">V</div><div><b>${esc(state.summary.player)}</b><small>Personal chess lab</small></div><span class="profile-dots">•••</span></div>
        </div>
      </aside>
      <nav class="mobile-nav" aria-label="Primary navigation">
        ${navItem('overview', '◫', 'Home')}
        ${navItem('games', '▤', 'Games')}
        ${navItem('blunders', '⌁', 'DNA')}
        ${navItem('training', '♜', 'Train')}
        ${navItem('progress', '↗', 'Progress')}
      </nav>
      <main class="main">
        <header class="topbar"><div class="crumb">PERSONAL ANALYTICS <span>/</span> ${esc(currentTitle().toUpperCase())}</div><div class="top-actions"><div class="archive-chip"><span class="green-dot"></span>${fmt(state.games.length)} GAMES LOADED</div><button class="top-button" data-action="export">↧ <span>Export</span></button><button class="top-button primary" data-action="upload">＋ <span>Import PGN</span></button></div></header>
        <section class="content">${renderView()}</section>
      </main>
    </div>
    <input type="file" id="pgn-upload" accept=".pgn,.txt,text/plain" multiple hidden />
    <div id="toast" class="toast"></div>
  `;
  bindViewEvents();
}

function navItem(id, icon, label, count) {
  return `<button class="nav-item ${state.view === id ? 'active' : ''}" data-view="${id}"><span class="nav-icon">${icon}</span><span>${label}</span>${count ? `<em>${count}</em>` : ''}</button>`;
}
function currentTitle() {
  return ({ overview: 'Overview', games: 'My games', review: 'Game review', 'error-detail': 'Error analysis', blunders: 'Blunder DNA', openings: 'Opening lab', phases: 'Game phases', opponents: 'Opponent lab', coach: 'AI chess coach', training: 'Training center', progress: 'Progress tracker' })[state.view] || 'Overview';
}

function getSortedGames() {
  return [...state.games].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
}
function calcSummary(games = state.games) {
  const c = { win: 0, loss: 0, draw: 0, unknown: 0, white: 0, black: 0 };
  for (const g of games) { c[g.outcome]++; c[g.playerColor]++; }
  const decisive = c.win + c.loss + c.draw;
  const ratings = games.map(g => g.playerRating).filter(Number.isFinite);
  return { ...c, total: games.length, decisive, scoreRate: decisive ? (c.win + c.draw / 2) / decisive * 100 : 0, winRate: games.length ? c.win / games.length * 100 : 0, avgRating: ratings.length ? ratings.reduce((a,b)=>a+b,0)/ratings.length : null };
}
function renderView() {
  switch (state.view) {
    case 'games': return renderGames();
    case 'review': return renderReview();
    case 'blunders': return renderBlunders();
    case 'error-detail': return renderErrorDetail();
    case 'openings': return renderOpenings();
    case 'phases': return renderPhases();
    case 'opponents': return renderOpponents();
    case 'coach': return renderCoach();
    case 'training': return renderTraining();
    case 'progress': return renderProgress();
    default: return renderOverview();
  }
}

function renderOverview() {
  const s = calcSummary();
  const ratings = getSortedGames().filter(g => g.playerRating != null);
  const recent = [...state.games].slice(-6).reverse();
  const analysis = aggregateAnalysis();
  return `
    <div class="page-head"><div><div class="eyebrow">YOUR CHESS, DECODED</div><h1>Performance overview<span class="accent-period">.</span></h1><p class="subhead">A data-led view of how you play, where you score, and what to work on next.</p></div><div class="head-actions"><span class="date-range">${datePretty(state.summary.dateStart)} — ${datePretty(state.summary.dateEnd)}</span></div></div>
    <div class="hero-strip"><div class="hero-icon">♞</div><div><b>${esc(state.summary.player)}'s archive is connected</b><p>${fmt(state.games.length)} games · ${fmt(state.summary.plies)} half-moves · ${state.summary.timeControls['600'] === state.summary.games ? 'All games use a 10-minute base time control' : 'Mixed time controls'}</p></div><div class="hero-right"><span class="live-pill"><i></i> DATA LOADED</span><button class="text-button" data-view="games">Explore games ↗</button></div></div>
    <div class="metric-grid">
      ${metricCard('WIN RATE', `${s.winRate.toFixed(1)}%`, `${fmt(s.win)} wins from ${fmt(s.total)} games`, '↗', 'green')}
      ${metricCard('SCORE RATE', `${s.scoreRate.toFixed(1)}%`, 'Wins + half of draws · completed games', '◌', 'gold')}
      ${metricCard('AVERAGE PGN RATING', s.avgRating ? Math.round(s.avgRating) : '—', `Recorded range ${state.summary.minRating}–${state.summary.maxRating}`, '⌁', 'blue')}
      ${metricCard('ENGINE COVERAGE', `${analysis.games}/${state.games.length}`, analysis.games ? `${fmt(analysis.moves)} moves scored` : 'Stockfish scan not run yet', '♟', analysis.games ? 'green' : 'muted')}
    </div>
    <div class="dashboard-grid">
      <section class="panel chart-panel"><div class="panel-head"><div><div class="eyebrow">RATING TIMELINE</div><h2>Recorded rating history</h2></div><span class="panel-note">From PGN headers · ${ratings.length} records</span></div>${renderRatingChart(ratings)}</section>
      <section class="panel outcome-panel"><div class="panel-head"><div><div class="eyebrow">RESULT DISTRIBUTION</div><h2>Game outcomes</h2></div><span class="panel-note">${fmt(s.total)} total</span></div>${renderOutcomeBars(s)}<div class="outcome-foot"><span><i class="swatch win"></i> Win</span><span><i class="swatch loss"></i> Loss</span><span><i class="swatch draw"></i> Draw</span></div></section>
    </div>
    <div class="dashboard-grid lower-grid">
      <section class="panel"><div class="panel-head"><div><div class="eyebrow">COLOUR SPLIT</div><h2>White vs Black</h2></div><span class="panel-note">Win rate excludes unfinished games</span></div>${renderColorSplit()}</section>
      <section class="panel"><div class="panel-head"><div><div class="eyebrow">ENGINE INTELLIGENCE</div><h2>Analysis status</h2></div><span class="status-tag ${analysis.games ? 'ready' : 'pending'}">${analysis.games ? 'PARTIAL DATA' : 'NOT RUN'}</span></div><div class="engine-callout"><div class="engine-orb">✳</div><div><b>${analysis.games ? `${analysis.games} games have saved analysis` : 'Your engine report is waiting'}</b><p>${analysis.games ? 'Open Blunder DNA to inspect scored moves and recurring error signatures.' : 'Run Stockfish locally to calculate centipawn loss, move classifications and missed opportunities from the actual positions.'}</p><button class="small-cta" data-view="blunders">${analysis.games ? 'View engine findings' : 'Set up analysis'} <span>→</span></button></div></div></section>
    </div>
    <section class="panel recent-panel"><div class="panel-head"><div><div class="eyebrow">LATEST GAMES</div><h2>Recently played</h2></div><button class="text-button" data-view="games">All games →</button></div>${renderRecentTable(recent)}</section>
    <div class="footnote">Source: uploaded Chess.com PGNs. Rating, result and move-count metrics are derived directly from file headers and move text. Engine insights are shown only after local Stockfish analysis.</div>
  `;
}
function metricCard(label, value, desc, icon, tone) {
  return `<div class="metric-card"><div class="metric-top"><span>${label}</span><span class="metric-icon ${tone}">${icon}</span></div><div class="metric-value">${value}</div><div class="metric-desc">${desc}</div></div>`;
}
function renderRatingChart(ratings) {
  if (ratings.length < 2) return '<div class="empty-state">Not enough rating records to draw a timeline.</div>';
  const W=760,H=204,L=42,R=14,T=14,B=30;
  const values=ratings.map(g=>g.playerRating), min=Math.floor(Math.min(...values)/50)*50, max=Math.ceil(Math.max(...values)/50)*50;
  const x=i=>L+i/(values.length-1)*(W-L-R), y=v=>T+(max-v)/(max-min || 1)*(H-T-B);
  const pts=values.map((v,i)=>`${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area=`${L},${H-B} ${pts} ${W-R},${H-B}`;
  const ticks=[min,Math.round((min+max)/2),max];
  return `<div class="chart-wrap"><svg class="rating-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Recorded rating history">${ticks.map(t=>`<g><line x1="${L}" y1="${y(t)}" x2="${W-R}" y2="${y(t)}" class="grid-line"/><text x="${L-8}" y="${y(t)+4}" text-anchor="end" class="axis-label">${t}</text></g>`).join('')}<polygon points="${area}" class="rating-area"/><polyline points="${pts}" class="rating-line"/><circle cx="${x(values.length-1)}" cy="${y(values.at(-1))}" r="4.5" class="rating-dot"/><text x="${L}" y="${H-7}" class="axis-label">${datePretty(ratings[0].date)}</text><text x="${W-R}" y="${H-7}" text-anchor="end" class="axis-label">${datePretty(ratings.at(-1).date)}</text><text x="${W-R}" y="${Math.max(13,y(values.at(-1))-12)}" text-anchor="end" class="end-label">${values.at(-1)} Elo</text></svg></div>`;
}
function renderOutcomeBars(s) {
  const total = s.win+s.loss+s.draw || 1;
  return `<div class="result-total"><strong>${fmt(s.win+s.loss+s.draw)}</strong><span>completed games</span></div><div class="stacked-bar"><i class="bar-win" style="width:${s.win/total*100}%"></i><i class="bar-loss" style="width:${s.loss/total*100}%"></i><i class="bar-draw" style="width:${s.draw/total*100}%"></i></div><div class="result-lines">${[['Wins',s.win,'win'],['Losses',s.loss,'loss'],['Draws',s.draw,'draw']].map(([label,n,c])=>`<div><span><i class="swatch ${c}"></i>${label}</span><b>${fmt(n)} <small>${pct(n,total)}</small></b></div>`).join('')}</div><div class="tiny-note">${s.unknown} unfinished / unknown result${s.unknown===1?'':'s'} excluded from score rate.</div>`;
}
function renderColorSplit() {
  const out = ['white','black'].map(color => {
    const list=state.games.filter(g=>g.playerColor===color); const s=calcSummary(list); const completed=s.win+s.loss+s.draw;
    return `<div class="color-row"><div class="color-name"><span class="color-disc ${color}">${color==='white'?'♔':'♚'}</span><b>${color==='white'?'As White':'As Black'}</b><small>${list.length} games</small></div><div class="color-meter"><div><i style="width:${s.winRate}%"></i></div><span>${pct(s.win,completed)} wins</span></div><div class="color-record"><b>${s.win}–${s.loss}–${s.draw}</b><small>W–L–D</small></div></div>`;
  });
  return `<div class="color-split">${out.join('')}</div><div class="tiny-note">Win rate uses all games of that colour with a known result.</div>`;
}
function renderRecentTable(games) {
  return `<div class="table-scroll"><table class="data-table"><thead><tr><th>DATE</th><th>OPPONENT</th><th>COLOUR</th><th>OPP. RATING</th><th>RESULT</th><th>PLIES</th><th></th></tr></thead><tbody>${games.map(g=>gameRow(g)).join('')}</tbody></table></div>`;
}
function gameRow(g) {
  const cls = g.outcome==='win'?'win':g.outcome==='loss'?'loss':'draw';
  return `<tr data-game="${g.id-1}" class="clickable-row"><td>${datePretty(g.date)}</td><td class="opponent-cell">${esc(g.opponent || 'Unknown')}</td><td><span class="color-tag ${g.playerColor}">${g.playerColor==='white'?'White':'Black'}</span></td><td>${g.opponentRating ?? '—'}</td><td><span class="result-pill ${cls}">${resultLabel[g.outcome]}</span></td><td>${g.plies}</td><td class="row-arrow">↗</td></tr>`;
}

function renderGames() {
  const filtered=filterGames();
  return `<div class="page-head"><div><div class="eyebrow">YOUR GAME ARCHIVE</div><h1>My games<span class="accent-period">.</span></h1><p class="subhead">Search, filter and inspect every imported game.</p></div><div class="head-actions"><button class="outline-button" data-action="download-pgn">↧ Download PGN</button></div></div>
    <div class="filter-bar"><div class="search-box"><span>⌕</span><input id="game-search" type="search" placeholder="Search opponents, dates, result…" value="${esc(state.search)}" /></div><select id="result-filter"><option value="all" ${state.resultFilter==='all'?'selected':''}>All results</option><option value="win" ${state.resultFilter==='win'?'selected':''}>Wins</option><option value="loss" ${state.resultFilter==='loss'?'selected':''}>Losses</option><option value="draw" ${state.resultFilter==='draw'?'selected':''}>Draws</option><option value="unknown" ${state.resultFilter==='unknown'?'selected':''}>Unfinished</option></select><select id="color-filter"><option value="all" ${state.colorFilter==='all'?'selected':''}>All colours</option><option value="white" ${state.colorFilter==='white'?'selected':''}>White</option><option value="black" ${state.colorFilter==='black'?'selected':''}>Black</option></select>${state.openingFilter?`<button class="clear-filter" data-action="clear-opening">Opening: ${esc(state.openingFilter)} ×</button>`:''}<span class="filter-count">${filtered.length} of ${state.games.length} games</span></div>
    <section class="panel game-list-panel">${renderRecentTable(filtered.slice().reverse().slice(0,250))}<div class="table-pagination">Showing latest ${Math.min(250,filtered.length)} matching games. The full archive remains available for search and filters.</div></section>
    <div class="footnote">Click any row to open its move-by-move board review. PGN headers contain no ECO tags, so opening labels are inferred from early move sequences rather than treated as a validated opening database.</div>`;
}
function filterGames() {
  const q=state.search.trim().toLowerCase();
  return state.games.filter(g => (state.resultFilter==='all'||g.outcome===state.resultFilter) && (state.colorFilter==='all'||g.playerColor===state.colorFilter) && (!state.openingFilter || openingName(g.moves)===state.openingFilter) && (!q || [g.opponent,g.date,g.outcome,g.playerColor,g.playerRating,g.opponentRating].join(' ').toLowerCase().includes(q)));
}

function getGameHistory(game) {
  const chess = new Chess();
  try { chess.loadPgn(game.pgn, { strict: false }); return chess.history({ verbose: true }); }
  catch { return game.moves.map((san, index) => ({ san, from: '', to: '', color: index%2?'b':'w', flags:'' })); }
}
function positionAt(game, ply) {
  const chess = new Chess();
  const history = getGameHistory(game);
  for (let i=0;i<Math.min(ply,history.length);i++) {
    try { chess.move(history[i].san); } catch { break; }
  }
  return chess;
}
function renderReview() {
  const g=state.games[state.selectedGame] || state.games[0];
  if (g && !state.reviewedGameIds.has(g.id)) { state.reviewedGameIds.add(g.id); localStorage.setItem('chess360-reviewed-games', JSON.stringify([...state.reviewedGameIds])); }
  if(!g) return '<div class="empty-state">No games loaded.</div>';
  const history=getGameHistory(g); const live=positionAt(g,state.ply); const boardChess=state.reviewExplore && state.exploreFen ? new Chess(state.exploreFen) : live;
  const a=state.analyses.get(g.id); const move=history[state.ply-1];
  const moveList=history.map((m,i)=>`<button class="move-chip ${i+1===state.ply?'active':''}" data-ply="${i+1}"><small>${Math.floor(i/2)+1}${i%2===0?'.':''}</small>${esc(m.san)}</button>`).join('');
  const classification = a?.moves?.[state.ply-1];
  return `<div class="page-head compact-head"><div><div class="eyebrow">MOVE-BY-MOVE INSPECTION</div><h1>Game review<span class="accent-period">.</span></h1><p class="subhead">${datePretty(g.date)} · ${esc(g.opponent)} · ${g.playerColor==='white'?'You played White':'You played Black'} · <span class="reviewed-mark">✓ Review remembered</span></p></div><div class="head-actions"><button class="outline-button" data-action="open-chesscom">↗ Open on Chess.com</button><button class="outline-button" data-action="analyze-current">✳ Analyse this game</button></div></div>
    <div class="review-layout"><section class="panel board-panel"><div class="board-topline"><div><b>${esc(state.summary.player)}</b><span class="rating-mini">${g.playerRating ?? '—'}</span><span class="vs">vs</span><b>${esc(g.opponent)}</b><span class="rating-mini">${g.opponentRating ?? '—'}</span></div><span class="result-pill ${g.outcome==='win'?'win':g.outcome==='loss'?'loss':'draw'}">${resultLabel[g.outcome]}</span></div>
      ${renderBoard(boardChess, state.reviewExplore)}
      <div class="board-controls"><button data-action="first-ply" title="First move">|◀</button><button data-action="prev-ply" title="Previous move">◀</button><span class="ply-label">${state.ply===0?'Start position':`Ply ${state.ply} / ${history.length}`}</span><button data-action="next-ply" title="Next move">▶</button><button data-action="last-ply" title="Last move">▶|</button></div>
      <div class="board-bottom"><label class="toggle-label"><input id="explore-toggle" type="checkbox" ${state.reviewExplore?'checked':''}/> Explore position</label><span class="muted-small">Click a piece, then a highlighted square</span></div>
    </section>
    <section class="panel review-side"><div class="panel-head"><div><div class="eyebrow">MOVE LIST</div><h2>${fmt(history.length)} half-moves</h2></div><span class="panel-note">${esc(g.headers.TimeControl==='600'?'10 min':'Time control unavailable')}</span></div><div class="moves-scroll">${moveList || '<div class="empty-state">No moves found.</div>'}</div>
      <div class="move-insight"><div class="eyebrow">SELECTED MOVE</div>${move ? `<div class="selected-move-line"><b>${Math.ceil(state.ply/2)}${state.ply%2?'.':'…'} ${esc(move.san)}</b><span class="muted-small">${move.color==='w'?'White':'Black'} to move next</span></div>` : '<div class="selected-move-line"><b>Starting position</b><span class="muted-small">Select a move to inspect it.</span></div>'}
      ${classification ? `<div class="classification ${classTone(classification.classification)}">${esc(classification.classification)} · ${classification.cpl} cp loss</div><p>${classification.bestSan ? `Engine preferred <b>${esc(classification.bestSan)}</b>.` : 'Engine best move available in saved analysis.'} ${esc(classification.phase)} phase.</p>` : `<p class="muted-small">${a ? 'This move is not in the saved scan.' : 'Run Stockfish analysis to see move quality, best lines and evaluation loss.'}</p>`}</div>
    </section></div>
    <div class="review-bottom-grid"><section class="panel"><div class="panel-head"><div><div class="eyebrow">ENGINE EVALUATION</div><h2>Position assessment</h2></div><span class="status-tag ${a?'ready':'pending'}">${a?'SAVED ANALYSIS':'AWAITING ENGINE'}</span></div>${a ? renderMoveEvalChart(a) : '<div class="engine-placeholder"><span>✳</span><div><b>No engine evaluation saved for this game</b><p>Run a local Stockfish scan to score the moves in this game. Results are saved in this browser.</p></div></div>'}</section>
      <section class="panel"><div class="panel-head"><div><div class="eyebrow">GAME DETAILS</div><h2>PGN metadata</h2></div></div><div class="metadata-grid"><div><small>EVENT</small><b>${esc(g.headers.Event||'—')}</b></div><div><small>SITE</small><b>${esc(g.headers.Site||'—')}</b></div><div><small>TERMINATION</small><b>${esc(g.headers.Termination||'Not recorded')}</b></div><div><small>ROUND</small><b>${esc(g.headers.Round||'—')}</b></div></div></section></div>`;
}
function classTone(c) { return c==='Blunder'?'red':c==='Mistake'?'orange':c==='Inaccuracy'?'gold':'green'; }
function renderBoard(chess, explore=false) {
  const board=chess.board(); const selected=state.selectedSquare;
  let legalTargets=[];
  if(explore && selected) { try { legalTargets=chess.moves({square:selected,verbose:true}).map(m=>m.to); } catch {} }
  return `<div class="board-shell"><div class="board-ranks">${[8,7,6,5,4,3,2,1].map(n=>`<span>${n}</span>`).join('')}</div><div class="chessboard">${board.flatMap((row,r)=>row.map((piece,c)=>{
    const square='abcdefgh'[c]+(8-r), light=(r+c)%2===0, isSel=selected===square, target=legalTargets.includes(square);
    return `<button class="square ${light?'light':'dark'} ${isSel?'selected':''} ${target?'target':''}" data-square="${square}" aria-label="${square} ${piece?piece.color==='w'?'white':'black':''} ${piece?piece.type:''}">${piece?`<span class="piece ${piece.color==='w'?'white-piece':'black-piece'}">${pieceGlyph[piece.color][piece.type]}</span>`:''}${c===0?`<i class="coord rank">${8-r}</i>`:''}${r===7?`<i class="coord file">${'abcdefgh'[c]}</i>`:''}</button>`;
  })).join('')}</div></div>`;
}
function renderMoveEvalChart(a) {
  const values=a.moves.map(m=>m.cpl); const w=700,h=130,p=8, max=Math.max(100,...values);
  const pts=values.map((v,i)=>`${p+i/(Math.max(1,values.length-1))*(w-2*p)},${h-p-(v/max)*(h-2*p)}`).join(' ');
  return `<div class="mini-chart"><svg viewBox="0 0 ${w} ${h}"><line x1="0" y1="${h-p}" x2="${w}" y2="${h-p}" class="grid-line"/><polyline points="${pts}" class="cpl-line"/>${values.map((v,i)=>v>80?`<circle cx="${p+i/(Math.max(1,values.length-1))*(w-2*p)}" cy="${h-p-(v/max)*(h-2*p)}" r="3" class="cpl-dot"/>`:'' ).join('')}</svg><div class="mini-legend">Move-by-move centipawn loss · Custom Stockfish score comparison</div></div>`;
}

function aggregateAnalysis() {
  const arr=[...state.analyses.values()];
  return { games:arr.length, moves:arr.reduce((s,a)=>s+(a.moves?.length||0),0), blunders:arr.reduce((s,a)=>s+(a.moves||[]).filter(m=>m.classification==='Blunder').length,0), mistakes:arr.reduce((s,a)=>s+(a.moves||[]).filter(m=>m.classification==='Mistake').length,0), inaccuracies:arr.reduce((s,a)=>s+(a.moves||[]).filter(m=>m.classification==='Inaccuracy').length,0), accuracy:arr.length?arr.reduce((s,a)=>s+(a.qualityScore||0),0)/arr.length:null };
}
function renderErrorDetail() {
  const kind = ['Blunder','Mistake','Inaccuracy'].includes(state.blunderFilter) ? state.blunderFilter : 'Blunder';
  const all = [];
  const indexById = new Map(state.games.map((g,i)=>[g.id,i]));
  for (const record of state.analyses.values()) {
    const gi=indexById.get(record.gameId);
    if (gi===undefined) continue;
    for (const m of record.moves||[]) if(m.color===(state.games[gi].playerColor==='white'?'w':'b') && m.classification===kind) all.push({...m,gameId:record.gameId,gameIndex:gi});
  }
  all.sort((a,b)=>Number(b.cpl||0)-Number(a.cpl||0));
  const n=all.length, avg=n?Math.round(all.reduce((v,m)=>v+Number(m.cpl||0),0)/n):0;
  const max=n?Math.max(...all.map(m=>Number(m.cpl||0))):0;
  const phases={Opening:0,Middlegame:0,Endgame:0};
  const byLoss={'80–149 cp':0,'150–299 cp':0,'300–499 cp':0,'500+ cp':0};
  for(const m of all){
    if(phases[m.phase]!==undefined)phases[m.phase]++;
    const cp=Number(m.cpl||0);
    if(cp<150)byLoss['80–149 cp']++;
    else if(cp<300)byLoss['150–299 cp']++;
    else if(cp<500)byLoss['300–499 cp']++;
    else byLoss['500+ cp']++;
  }
  const reviewed=all.filter(m=>state.reviewedGameIds.has(m.gameId)).length;
  const definition={
    Blunder:{range:'More than 300 centipawns lost',meaning:'A major swing in the position. The engine found a substantially stronger continuation than the move played. Prioritise these first, especially when the position changed from equal or favourable to clearly worse.',focus:'Reconstruct the position before moving. Identify checks, captures and threats for both sides; then compare your move with the engine’s best continuation.'},
    Mistake:{range:'150–300 centipawns lost',meaning:'A meaningful deterioration. The move may overlook a tactical reply, allow an opponent threat, or surrender material or positional control.',focus:'Before committing, list your opponent’s forcing replies. Check loose pieces, king safety and whether your intended move leaves something undefended.'},
    Inaccuracy:{range:'80–150 centipawns lost',meaning:'A smaller but measurable concession. One inaccuracy may not decide the game, but repeated small losses can steadily give away the advantage.',focus:'Compare candidate moves and improve piece activity, development, pawn structure and king safety. Look for a more active move without creating weaknesses.'}
  }[kind];
  const rows=all.slice(0,state.blunderLimit||50).map(m=>{
    const g=state.games[m.gameIndex], seen=state.reviewedGameIds.has(m.gameId);
    return '<tr class="clickable-row" data-game="'+m.gameIndex+'" data-ply="'+Number(m.ply||0)+'"><td>'+datePretty(g?.date)+'<small class="table-subline">'+esc(g?.opponent||'Unknown')+'</small></td><td>'+m.moveNumber+(m.color==='w'?'.':'…')+'</td><td><b>'+esc(m.san||'—')+'</b><small class="table-subline">Engine: '+esc(m.bestSan||'not recorded')+'</small></td><td>'+esc(m.phase||'—')+'</td><td><strong class="cp-value">'+fmt(m.cpl)+'</strong></td><td>'+(seen?'<span class="reviewed-mark">✓ Reviewed</span>':'<span class="muted-small">Not reviewed</span>')+'</td></tr>';
  }).join('');
  return '<div class="page-head"><div><div class="eyebrow">360° ERROR REPORT</div><h1>'+kind+' analysis<span class="accent-period">.</span></h1><p class="subhead">Every saved '+kind.toLowerCase()+' in your '+state.games.length+'-game archive, ranked by centipawn loss.</p></div><div class="head-actions"><button class="outline-button" data-view="blunders">← Back to Blunder DNA</button></div></div>'+
    '<section class="panel severity-explainer"><div class="eyebrow">WHAT THIS SEVERITY MEANS</div><h2>'+definition.range+'</h2><p>'+definition.meaning+'</p><div class="severity-focus"><b>360° improvement focus</b><p>'+definition.focus+'</p></div></section>'+
    '<div class="metric-grid four">'+metricCard('TOTAL '+kind.toUpperCase(),fmt(n),'Saved engine classifications','⌁','red')+metricCard('AVERAGE LOSS',avg+' cp','Mean centipawn loss','↘','orange')+metricCard('LARGEST LOSS',max+' cp','Most costly recorded move','!','gold')+metricCard('REVIEWED GAMES',reviewed,'Matching errors in games already opened','✓','green')+'</div>'+
    '<div class="dashboard-grid"><section class="panel"><div class="panel-head"><div><div class="eyebrow">MAGNITUDE DISTRIBUTION</div><h2>How severe were the swings?</h2></div></div>'+barList(byLoss)+'</section><section class="panel"><div class="panel-head"><div><div class="eyebrow">WHERE IT HAPPENS</div><h2>Phase breakdown</h2></div></div>'+barList(phases)+'</section></div>'+
    '<section class="panel"><div class="panel-head"><div><div class="eyebrow">MOVE-BY-MOVE CASE FILES</div><h2>Open a position to review it</h2></div><span class="panel-note">Tap any row · '+fmt(n)+' total</span></div><div class="table-scroll"><table class="data-table"><thead><tr><th>GAME</th><th>MOVE</th><th>PLAYED / BEST</th><th>PHASE</th><th>CP LOSS</th><th>REVIEW STATUS</th></tr></thead><tbody>'+(rows||'<tr><td colspan="6">No saved moves in this severity band yet.</td></tr>')+'</tbody></table></div><div class="table-pagination">Showing '+Math.min(state.blunderLimit||50,n)+' of '+n+' moves.</div>'+(n>(state.blunderLimit||50)?'<button class="show-more-errors" data-error-more>Show next 50 moves ↓</button>':'')+'</section>'+
    '<p class="footnote">Centipawn loss is the engine evaluation difference, not a direct probability of losing the game. These reports use your saved Stockfish scan; they do not invent explanations when the engine data is missing.</p>';
}

async function fetchChessComMonth(year,month) {
  return new Promise((resolve,reject)=>{
    const callback='__chess360_'+Date.now()+'_'+Math.random().toString(36).slice(2);
    const script=document.createElement('script');
    const timer=setTimeout(()=>{cleanup();reject(new Error('Chess.com lookup timed out'));},15000);
    const cleanup=()=>{clearTimeout(timer);delete window[callback];script.remove();};
    window[callback]=data=>{cleanup();resolve(data);};
    script.onerror=()=>{cleanup();reject(new Error('Chess.com archive could not be reached'));};
    script.src='https://api.chess.com/pub/player/v_weasleyy/games/'+year+'/'+month+'?callback='+callback;
    document.head.appendChild(script);
  });
}
async function openChessComGame(game) {
  if (!game) return;
  const parts=String(game.date||'').split('.');
  if(parts.length!==3){toast('This game has no valid date in its PGN.');return;}
  const [year,month]=parts;
  const popup=window.open('about:blank','_blank');
  if(popup) popup.document.write('<title>Finding Chess.com game…</title><p style="font:16px sans-serif;padding:24px">Finding your exact game on Chess.com…</p>');
  try {
    const cacheKey='chess360-chesscom-'+year+'-'+month;
    let archive;
    const cached=localStorage.getItem(cacheKey);
    if(cached) archive=JSON.parse(cached);
    else {
      archive=await fetchChessComMonth(year,month);
      localStorage.setItem(cacheKey,JSON.stringify(archive));
    }
    const norm=x=>String(x||'').trim().toLowerCase();
    const opponent=norm(game.opponent);
    const me='v_weasleyy';
    const candidates=(archive.games||[]).filter(item=>{
      const white=norm(item.white?.username),black=norm(item.black?.username);
      const isMyGame=(white===me&&black===opponent)||(black===me&&white===opponent);
      if(!isMyGame)return false;
      const stamp=Number(item.end_time||0);
      if(!stamp)return false;
      const d=new Date(stamp*1000);
      const itemDate=[d.getUTCFullYear(),String(d.getUTCMonth()+1).padStart(2,'0'),String(d.getUTCDate()).padStart(2,'0')].join('.');
      return itemDate===game.date;
    });
    const sameRating=candidates.find(item=>{
      const mySide=norm(item.white?.username)===me?'white':'black';
      const opponentSide=mySide==='white'?'black':'white';
      const myRating=mySide==='white'?item.white?.rating:item.black?.rating;
      const oppRating=opponentSide==='white'?item.white?.rating:item.black?.rating;
      return (!game.playerRating||Number(myRating)===Number(game.playerRating))&&
        (!game.opponentRating||Number(oppRating)===Number(game.opponentRating));
    });
    let match=sameRating||candidates[0];
    if(candidates.length>1&&game.moves?.length){
      const exact=candidates.find(item=>{
        try{const c=new Chess();c.loadPgn(item.pgn||'',{strict:false});return JSON.stringify(c.history())===JSON.stringify(game.moves);}
        catch{return false;}
      });
      if(exact)match=exact;
    }
    if(match?.url){
      if(popup&&!popup.closed)popup.location.replace(match.url);
      else window.location.assign(match.url);
      toast('Opening your exact Chess.com game.');
    } else {
      if(popup&&!popup.closed)popup.close();
      toast(candidates.length?'Found the opponent and date, but could not verify the exact game link.':'No matching Chess.com game found for this opponent and date.');
    }
  } catch(err) {
    if(popup&&!popup.closed)popup.close();
    toast('Chess.com lookup failed: '+err.message+'. Try again in a moment.');
  }
}
function renderBlunders() {
  const a = aggregateAnalysis();
  if (!a.games) return '<div class="page-head"><div><div class="eyebrow">RECURRING ERROR PATTERNS</div><h1>Blunder DNA<span class="accent-period">.</span></h1><p class="subhead">Find the mistakes that keep costing you points, backed by your actual positions.</p></div></div><section class="panel engine-empty"><div class="engine-orb large">✳</div><div class="eyebrow">NO ENGINE FINDINGS YET</div><h2>Your blunder patterns need a position scan.</h2><p>The uploaded PGNs contain moves and results, but no engine evaluations. Stockfish will score each move, compare your move against the best continuation, and build a recurring error profile.</p><div class="engine-controls"><label>Analysis depth<select id="scan-depth"><option value="7">Quick · depth 7</option><option value="9" selected>Balanced · depth 9</option><option value="12">Deep · depth 12</option></select></label><button class="primary-button" data-action="analyze-all">✳ Start 850-game scan</button></div><div class="fine-print">Runs locally in this browser. A full-archive scan is compute-intensive; keep this tab open. Results are saved locally as each game completes.</div></section>';

  const all = state.analyses;
  const dna = buildChessDNA(all, state.games);
  const gameIndex = new Map(state.games.map((g, i) => [g.id, i]));
  const errors = [];
  const byPhase = { Opening: 0, Middlegame: 0, Endgame: 0 };
  const types = { Quiet: 0, Capture: 0, Check: 0 };
  for (const analysis of all.values()) {
    const index = gameIndex.get(analysis.gameId);
    if (index === undefined) continue;
    for (const move of analysis.moves || []) {
      if (move.color !== (state.games[index].playerColor === 'white' ? 'w' : 'b')) continue;
      if (!['Blunder', 'Mistake', 'Inaccuracy'].includes(move.classification)) continue;
      errors.push({ ...move, gameId: analysis.gameId, gameIndex: index });
      if (byPhase[move.phase] !== undefined) byPhase[move.phase]++;
      if (types[move.moveType] !== undefined) types[move.moveType]++;
      else types[move.moveType] = 1;
    }
  }
  errors.sort((x, y) => Number(y.cpl || 0) - Number(x.cpl || 0));

  const cacheKey = [...all.values()].map(r => r.gameId + ':' + r.depth + ':' + (r.moves?.length || 0) + ':' + (r.analysedAt || '')).join('|');
  if (state.patternCacheKey !== cacheKey) {
    state.patternCache = extractBlunderPatterns(all, state.games);
    state.patternCacheKey = cacheKey;
  }
  const patterns = state.patternCache;
  const dnaExamples = pattern => pattern.examples.slice(0, 2).map(ex => {
    const index = gameIndex.get(ex.gameId);
    return index === undefined ? '' : '<button class="dna-example" data-game="' + index + '" data-ply="' + Number(ex.ply || 0) + '"><span>' +
      esc(ex.opponent || 'Opponent') + ' · ' + datePretty(ex.date) + '</span><b>' + esc(ex.played || '') +
      (ex.bestSan ? ' → ' + esc(ex.bestSan) : '') + '</b><small>' + ex.classification + ' · ' + fmt(ex.cpl) + ' cp loss · move ' + ex.moveNumber + '</small></button>';
  }).join('');
  const dnaPriorityCards = dna.priorities.map((p,i) =>
    '<article class="dna-priority"><div class="dna-priority-index">0' + (i+1) + '</div><div><h3>' + esc(p.title) +
    '</h3><p class="dna-evidence">' + esc(p.evidence) + '</p><p>' + esc(p.action) + '</p></div></article>'
  ).join('');
  const phaseEvidence = dna.phaseRates.filter(p => ['Opening','Middlegame','Endgame'].includes(p.key)).map(p =>
    '<div class="dna-rate-row"><span>' + esc(p.title) + '</span><b>' + p.ratePer100 + '<small> / 100 moves</small></b></div>'
  ).join('');
  const typeEvidence = dna.moveTypeRates.map(p =>
    '<div class="dna-rate-row"><span>' + esc(p.title) + '</span><b>' + p.occurrences + '</b></div>'
  ).join('');
  const capturePattern = dna.tacticalPatterns.find(p => p.key === 'allowed-capture');
  const dnaSection = '<section class="panel chess-dna-panel"><div class="dna-header"><div><div class="eyebrow">PERSONAL IMPROVEMENT ENGINE</div><h2>Your Chess DNA</h2><p>Evidence from complete Stockfish scans only. This diagnoses recurring patterns; it does not infer thoughts or time pressure that the PGNs do not contain.</p></div><span class="dna-coverage">' + dna.coverage + '%<small>archive coverage</small></span></div>' +
    '<div class="dna-kpis"><div><b>' + fmt(dna.totalMoves) + '</b><small>Scored moves</small></div><div><b>' + fmt(dna.totalErrors) + '</b><small>Classified errors</small></div><div><b>' + dna.blundersPer100 + '</b><small>Blunders / 100 moves</small></div><div><b>' + dna.averageErrorCp + '</b><small>Avg. error loss · cp</small></div></div>' +
    '<div class="dna-grid"><div><div class="eyebrow">HIGHEST-PRIORITY FINDINGS</div><div class="dna-priorities">' + (dnaPriorityCards || '<p class="muted-small">More complete scans are needed before a reliable diagnosis can be made.</p>') + '</div></div><div class="dna-breakdown"><div class="eyebrow">ERROR RATE BY PHASE</div>' + (phaseEvidence || '<p class="muted-small">Not enough data.</p>') + '<div class="eyebrow dna-sub-eyebrow">ERRORS BY MOVE TYPE</div>' + (typeEvidence || '<p class="muted-small">Not enough data.</p>') + '</div></div>' +
    (capturePattern ? '<div class="dna-signal"><div><div class="eyebrow">CONCRETE TACTICAL SIGNAL</div><b>' + esc(capturePattern.title) + '</b><p>' + esc(capturePattern.explanation) + '</p></div><div class="dna-signal-count">' + capturePattern.occurrences + '<small>positions</small></div><div class="dna-signal-examples">' + dnaExamples(capturePattern) + '</div></div>' : '') +
    '<div class="dna-plan"><div><div class="eyebrow">YOUR TRAINING TARGET</div><h3>600 → 1500 rapid</h3><p>One focused hour daily. Use your own reviewed positions as the syllabus; rating is a long-term outcome, not a promised timeline.</p></div><div class="dna-time"><span><b>25 min</b> Game review</span><span><b>20 min</b> Tactics & calculation</span><span><b>10 min</b> One focused lesson</span><span><b>5 min</b> Recall yesterday’s errors</span></div></div>' +
    '<p class="footnote">Diagnosis is descriptive and evidence-linked. Phase and move-type concentrations identify where errors cluster, not why they happened. Immediate-capture signals are based on the engine’s best reply after your move.</p></section>';

  const errorCounts = dna.bySeverity;
  const definitions = {
    Blunder: { range: 'Over 300 cp lost', explain: 'A major evaluation swing. Open the position to see the best move and the continuation that was missed.', tone: 'red' },
    Mistake: { range: '150–300 cp lost', explain: 'A significant loss of evaluation. Check whether the move missed a tactic, allowed a threat or weakened a piece.', tone: 'orange' },
    Inaccuracy: { range: '80–150 cp lost', explain: 'A smaller but measurable concession. These often deserve review because repeated inaccuracies can accumulate.', tone: 'gold' }
  };
  const severityCards = ['Blunder', 'Mistake', 'Inaccuracy'].map(key => {
    const d = definitions[key], active = state.blunderFilter === key ? ' active' : '';
    return '<button class="error-stat-card ' + d.tone + active + '" data-error-filter="' + key + '"><span class="error-stat-top">' + key + '<span>↗</span></span><strong>' + fmt(errorCounts[key]) + '</strong><small>' + d.range + '</small><p>' + d.explain + '</p><em>Click to inspect positions</em></button>';
  }).join('');

  const patternForMove = new Map();
  for (const pattern of patterns) for (const example of pattern.examples) {
    const key = example.gameId + ':' + example.ply;
    if (!patternForMove.has(key)) patternForMove.set(key, []);
    patternForMove.get(key).push(pattern.label);
  }
  const patternCards = patterns.length ? patterns.map(pattern => {
    const samples = pattern.examples.slice(0, 3).map(example => {
      const index = gameIndex.get(example.gameId);
      if (index === undefined) return '';
      return '<button class="pattern-example" data-game="' + index + '" data-ply="' + Number(example.ply || 0) + '"><span>' +
        esc(example.opponent) + ' · ' + datePretty(example.date) + '</span><b>' + esc(example.played) +
        (example.bestSan ? ' <i>→ ' + esc(example.bestSan) + '</i>' : '') + '</b><small>' +
        example.classification + ' · ' + fmt(example.cpl) + ' cp · move ' + example.moveNumber + '</small></button>';
    }).join('');
    const byClass = ['Blunder', 'Mistake', 'Inaccuracy'].filter(k => pattern.byClass?.[k]).map(k =>
      '<span class="pattern-class-count">' + k + ' <b>' + fmt(pattern.byClass[k]) + '</b></span>'
    ).join('');
    return '<article class="pattern-card"><div class="pattern-card-head"><div><div class="eyebrow">' +
      pattern.confidence.toUpperCase() + ' DETECTION</div><h3>' + esc(pattern.label) +
      '</h3></div><span class="status-tag ' + (pattern.confidence === 'probable' ? 'ready' : 'pending') + '">' +
      pattern.confidence + '</span></div><div class="pattern-metrics"><div><b>' + fmt(pattern.occurrences) +
      '</b><small>Signals found</small></div><div><b>' + fmt(pattern.gamesAffected) +
      '</b><small>Games affected</small></div><div><b>' + fmt(pattern.averageCp) +
      '</b><small>Avg. cp loss</small></div></div><div class="pattern-class-breakdown">' + byClass +
      '</div><p class="pattern-detail">' + esc(pattern.examples[0]?.detail || 'Engine-backed candidate pattern.') +
      '</p><div class="pattern-examples-label">CLICK AN EXAMPLE TO OPEN THE POSITION</div>' +
      (samples || '<p class="muted-small">No saved example position for this signal.</p>') + '</article>';
  }).join('') : '<div class="empty-state">No supported tactical signatures found in the sampled engine errors. The error log below still includes every saved blunder, mistake and inaccuracy.</div>';

  const filter = state.blunderFilter || 'all';
  const visibleErrors = filter === 'all' ? errors : errors.filter(m => m.classification === filter);
  const filterButtons = [['all', 'All errors'], ['Blunder', 'Blunders'], ['Mistake', 'Mistakes'], ['Inaccuracy', 'Inaccuracies']].map(([key, label]) =>
    '<button class="error-filter-chip ' + (filter === key ? 'active' : '') + '" data-error-filter="' + key + '">' +
    label + ' <b>' + fmt(key === 'all' ? errors.length : errorCounts[key]) + '</b></button>'
  ).join('');
  const errorRows = visibleErrors.slice(0, state.blunderLimit || 50).map(move => {
    const game = state.games[move.gameIndex];
    const tags = patternForMove.get(move.gameId + ':' + move.ply) || [];
    return '<tr class="clickable-row" data-game="' + move.gameIndex + '" data-ply="' + move.ply + '"><td>' +
      datePretty(game?.date) + '<small class="table-subline">' + esc(game?.opponent || 'Unknown opponent') +
      '</small></td><td>' + move.moveNumber + (move.color === 'w' ? '.' : '…') +
      '</td><td><span class="classification ' + classTone(move.classification) + '">' + move.classification +
      '</span></td><td><b>' + esc(move.san) + '</b><small class="table-subline">Best: ' + esc(move.bestSan || 'not recorded') +
      '</small></td><td>' + esc(move.phase || '—') + '</td><td>' +
      (tags.length ? esc([...new Set(tags)].join(', ')) : '<span class="muted-small">No specific motif detected</span>') +
      '</td><td><strong class="cp-value">' + fmt(move.cpl) + '</strong></td></tr>';
  }).join('');

  const topExamples = errors.slice(0, 12).map(move => {
    const game = state.games[move.gameIndex];
    return '<tr class="clickable-row" data-game="' + move.gameIndex + '" data-ply="' + move.ply + '"><td>' +
      esc(game?.opponent || '—') + '</td><td>' + move.moveNumber + (move.color === 'w' ? '.' : '…') +
      '</td><td>' + move.classification + '</td><td>' + esc(move.san) + '</td><td>' +
      esc(move.bestSan || '—') + '</td><td>' + fmt(move.cpl) + '</td></tr>';
  }).join('');

  return '<div class="page-head"><div><div class="eyebrow">RECURRING ERROR PATTERNS</div><h1>Blunder DNA<span class="accent-period">.</span></h1><p class="subhead">Detailed engine findings across ' +
    a.games + ' analysed games. ' + (state.games.length - a.games) + ' games still need scanning.</p></div><div class="head-actions"><button class="outline-button" data-action="analyze-all">↻ Continue scan</button></div></div>' +
    dnaSection +
    '<div class="error-severity-grid">' + severityCards + '<div class="error-coverage-card"><div class="eyebrow">ENGINE COVERAGE</div><strong>' +
    a.games + '<small> / ' + state.games.length + '</small></strong><p>' + fmt(errors.length) +
    ' classified error moves across ' + fmt(a.moves) + ' scored moves.</p><span>Click a severity card to open its move-by-move evidence.</span></div></div>' +
    '<section class="panel dna-pattern-panel"><div class="panel-head"><div><div class="eyebrow">TACTICAL SIGNATURES</div><h2>What your errors look like</h2></div><span class="panel-note">' +
    patterns.length + ' signal categories · sampled positions</span></div><div class="pattern-grid">' + patternCards +
    '</div><p class="footnote">Pattern scanning samples up to 75 high-loss positions from each severity band to keep the browser responsive. Fork, capture, check and promotion signals compare legal moves; pin and skewer signals are geometry-based candidates; exposed-piece signals are heuristics, not proof of a forced material loss.</p></section>' +
    '<div class="dashboard-grid"><section class="panel"><div class="panel-head"><div><div class="eyebrow">ERRORS BY GAME PHASE</div><h2>When they happen</h2></div><span class="panel-note">All saved error moves</span></div>' +
    barList(byPhase) + '<p class="tiny-note">Phase uses the app’s practical opening, middlegame and endgame heuristic.</p></section><section class="panel"><div class="panel-head"><div><div class="eyebrow">ERROR MOVE TYPE</div><h2>What kind of move was played</h2></div><span class="panel-note">All saved error moves</span></div>' +
    barList(types) + '<p class="tiny-note">Move type describes the played move (quiet, capture or check); it is not a diagnosis of the underlying cause.</p></section></div>' +
    '<section class="panel error-log-panel"><div class="panel-head"><div><div class="eyebrow">MOVE-BY-MOVE EVIDENCE</div><h2>Your error log</h2></div><span class="panel-note">Click any row to open the exact position</span></div><div class="error-filter-row">' +
    filterButtons + '</div><div class="table-scroll"><table class="data-table"><thead><tr><th>GAME</th><th>MOVE</th><th>SEVERITY</th><th>PLAYED / BEST</th><th>PHASE</th><th>DETECTED SIGNAL</th><th>CP LOSS</th></tr></thead><tbody>' +
    (errorRows || '<tr><td colspan="7">No errors in this category yet.</td></tr>') + '</tbody></table></div><div class="table-pagination">Showing ' +
    Math.min(state.blunderLimit || 50, visibleErrors.length) + ' of ' + visibleErrors.length + ' matching moves, sorted by centipawn loss. The figures above include all saved classifications.</div>' +
    (visibleErrors.length > (state.blunderLimit || 50) ? '<button class="show-more-errors" data-error-more>Show next 50 moves ↓</button>' : '') + '</section>' +
    '<section class="panel"><div class="panel-head"><div><div class="eyebrow">HIGHEST-COST DECISIONS</div><h2>Moves worth reviewing first</h2></div><span class="panel-note">Largest recorded evaluation drops</span></div><div class="table-scroll"><table class="data-table"><thead><tr><th>OPPONENT</th><th>MOVE</th><th>SEVERITY</th><th>PLAYED</th><th>ENGINE PREFERRED</th><th>CP LOSS</th></tr></thead><tbody>' +
    (topExamples || '<tr><td colspan="6">No large engine swings found in the saved scan.</td></tr>') + '</tbody></table></div></section>' +
    '<div class="footnote">Severity thresholds are this project’s working bands, not universal chess standards: inaccuracy 80–150 cp, mistake 150–300 cp, blunder over 300 cp. Engine loss tells us how much the position changed; a detected motif suggests a possible cause. A missing motif does not make the move harmless.</div>';
}
function barList(obj) {
  const entries=Object.entries(obj), max=Math.max(1,...entries.map(([,v])=>v));
  return `<div class="bar-list">${entries.map(([k,v])=>`<div class="bar-list-row"><span>${k}</span><div><i style="width:${v/max*100}%"></i></div><b>${v}</b></div>`).join('')}</div>`;
}

function openingName(m) {
  const s=m.slice(0,8).join(' ');
  if(m[0]==='e4') {
    if(m[1]==='c5') return 'Sicilian Defence';
    if(m[1]==='e6') return 'French Defence';
    if(m[1]==='c6') return 'Caro-Kann Defence';
    if(m[1]==='d5') return 'Scandinavian Defence';
    if(m[1]==='e5'&&m[2]==='Nf3'&&m[3]==='Nc6'&&m[4]==='Bb5') return 'Ruy Lopez';
    if(m[1]==='e5'&&m[2]==='Nf3'&&m[3]==='Nc6'&&m[4]==='Bc4') return 'Italian Game';
    if(m[1]==='e5'&&m[2]==='Nf3'&&m[3]==='Nc6'&&m[4]==='d4') return 'Scotch Game';
    if(m[1]==='e5') return 'Open Game (1.e4 e5)';
    return 'King’s Pawn: other';
  }
  if(m[0]==='d4') {
    if(m[1]==='d5'&&m[2]==='c4') return 'Queen’s Gambit';
    if(m[1]==='Nf6'&&m[2]==='c4'&&m[3]==='g6') return 'King’s Indian / Grünfeld setup';
    if(m[1]==='Nf6'&&m[2]==='c4') return 'Indian Defence setup';
    if(m[1]==='d5') return 'Closed Game (1.d4 d5)';
    return 'Queen’s Pawn: other';
  }
  if(m[0]==='Nf3') return 'Réti / Zukertort setup';
  if(m[0]==='c4') return 'English Opening';
  return s ? 'Other / irregular' : 'Unclassified';
}
function renderOpenings() {
  const grouped=new Map();
  for(const g of state.games) { const n=openingName(g.moves); if(!grouped.has(n)) grouped.set(n,[]); grouped.get(n).push(g); }
  const rows=[...grouped.entries()].map(([name,gs])=>{const s=calcSummary(gs);return {name,gs,s,percent:s.winRate};}).sort((a,b)=>b.gs.length-a.gs.length);
  return `<div class="page-head"><div><div class="eyebrow">OPENING REPERTOIRE INTELLIGENCE</div><h1>Opening lab<span class="accent-period">.</span></h1><p class="subhead">A first-pass repertoire map inferred from your actual move sequences.</p></div></div>
    <div class="notice amber"><span>ⓘ</span><div><b>Opening tags are missing from the PGN export.</b><p>None of the 850 games has an ECO tag. These are move-sequence fingerprints, not full database-verified opening names or book-deviation judgments.</p></div></div>
    <div class="metric-grid three">${metricCard('OPENING FAMILIES',rows.length,'Inferred from early SAN moves','⌘','blue')}${metricCard('MOST PLAYED',rows[0]?.name||'—',`${rows[0]?.gs.length||0} games`,'♟','green')}${metricCard('BOOK DEVIATIONS','Unavailable','Requires an opening database','↳','muted')}</div>
    <section class="panel"><div class="panel-head"><div><div class="eyebrow">YOUR OPENING MIX</div><h2>Performance by opening family</h2></div><span class="panel-note">${state.games.length} games · inferred names</span></div><div class="table-scroll"><table class="data-table"><thead><tr><th>OPENING FAMILY</th><th>GAMES</th><th>WHITE</th><th>BLACK</th><th>W–L–D</th><th>WIN RATE</th><th></th></tr></thead><tbody>${rows.map(r=>`<tr><td class="opponent-cell">${esc(r.name)}</td><td>${r.gs.length}</td><td>${r.gs.filter(g=>g.playerColor==='white').length}</td><td>${r.gs.filter(g=>g.playerColor==='black').length}</td><td>${r.s.win}–${r.s.loss}–${r.s.draw}</td><td><div class="inline-meter"><i style="width:${r.percent}%"></i></div>${r.percent.toFixed(1)}%</td><td><button class="row-open" data-opening="${esc(r.name)}">View games ↗</button></td></tr>`).join('')}</tbody></table></div></section>
    <div class="footnote">To determine the first theoretical deviation, load a reference opening database (ECO/PGN opening book or Lichess Explorer). An uncommon move is not automatically an error.</div>`;
}

function renderPhases() {
  const a=aggregateAnalysis();
  if(!a.games) return analysisRequired('Game phase analysis','Stockfish must score the actual moves before phase-level accuracy and error rates can be calculated.');
  const bag={Opening:[],Middlegame:[],Endgame:[]};
  for(const r of state.analyses.values()) for(const m of r.moves||[]) bag[m.phase].push(m);
  return `<div class="page-head"><div><div class="eyebrow">OPENING · MIDDLEGAME · ENDGAME</div><h1>Game phases<span class="accent-period">.</span></h1><p class="subhead">Compare decision quality across the different demands of a chess game.</p></div></div><div class="dashboard-grid">${Object.entries(bag).map(([phase,moves])=>{const avg=moves.length?moves.reduce((s,m)=>s+m.cpl,0)/moves.length:0;const errors=moves.filter(m=>m.cpl>80).length;return `<section class="panel phase-card"><div class="eyebrow">${phase.toUpperCase()}</div><div class="phase-number">${moves.length?avg.toFixed(0)+' cp':'—'}</div><p>Average centipawn loss</p><div class="phase-rule"></div><div class="phase-detail"><span>Moves scanned</span><b>${moves.length}</b></div><div class="phase-detail"><span>Moves over 80 cp</span><b>${errors}</b></div></section>`;}).join('')}</div><div class="footnote">Phase grouping uses a practical heuristic: opening through move 10, then middlegame until total non-pawn material is 13 points or less, thereafter endgame. This is an approximation, not a formal phase classifier.</div>`;
}
function analysisRequired(title,desc) { return `<div class="page-head"><div><div class="eyebrow">ENGINE-BASED PERFORMANCE</div><h1>${title}<span class="accent-period">.</span></h1><p class="subhead">${desc}</p></div></div><section class="panel engine-empty"><div class="engine-orb large">✳</div><h2>Run the Stockfish scan first</h2><p>These results require engine evaluation of actual positions. No scores are fabricated from the PGN move text.</p><button class="primary-button" data-view="blunders">Open analysis setup →</button></section>`; }

function renderOpponents() {
  const map=new Map();
  for(const g of state.games) { if(!map.has(g.opponent)) map.set(g.opponent,[]); map.get(g.opponent).push(g); }
  const rows=[...map.entries()].map(([name,gs])=>({name,gs,s:calcSummary(gs),rating:gs.map(g=>g.opponentRating).filter(Number.isFinite)})).sort((a,b)=>b.gs.length-a.gs.length);
  const repeat=rows.filter(r=>r.gs.length>1);
  return `<div class="page-head"><div><div class="eyebrow">HEAD-TO-HEAD RECORDS</div><h1>Opponent lab<span class="accent-period">.</span></h1><p class="subhead">Who you’ve faced most often, and how those matchups have gone.</p></div></div><div class="metric-grid three">${metricCard('UNIQUE OPPONENTS',rows.length,'Names found in PGN headers','◎','blue')}${metricCard('REPEAT MATCHUPS',repeat.length,'Opponents faced more than once','↻','gold')}${metricCard('MOST FREQUENT',rows[0]?.name||'—',`${rows[0]?.gs.length||0} games`,'♟','green')}</div><section class="panel"><div class="panel-head"><div><div class="eyebrow">HEAD-TO-HEAD</div><h2>Opponent records</h2></div></div><div class="table-scroll"><table class="data-table"><thead><tr><th>OPPONENT</th><th>GAMES</th><th>THEIR AVG RATING</th><th>W–L–D</th><th>YOUR SCORE %</th></tr></thead><tbody>${rows.slice(0,100).map(r=>`<tr><td class="opponent-cell">${esc(r.name)}</td><td>${r.gs.length}</td><td>${r.rating.length?Math.round(r.rating.reduce((a,b)=>a+b,0)/r.rating.length):'—'}</td><td>${r.s.win}–${r.s.loss}–${r.s.draw}</td><td>${r.s.scoreRate.toFixed(1)}%</td></tr>`).join('')}</tbody></table></div><div class="table-pagination">Showing up to 100 opponents, sorted by number of games.</div></section>`;
}

function renderCoach() {
  const a=aggregateAnalysis(); const s=calcSummary();
  return `<div class="page-head"><div><div class="eyebrow">EVIDENCE-BASED CHESS COACH</div><h1>AI chess coach<span class="accent-period">.</span></h1><p class="subhead">Ask questions about your archive. Answers are grounded in your PGNs and saved engine scans.</p></div></div>
    <div class="coach-layout"><section class="panel coach-main"><div class="coach-greeting"><div class="coach-avatar">✳</div><div><b>Chess 360 Coach</b><small>Archive-aware · ${a.games} engine-analysed games</small></div><span class="live-pill"><i></i> READY</span></div><div class="coach-message"><b>Let's look at your chess objectively.</b><p>I can answer questions about your results, colour split, rating records, repeated opponents and—after a Stockfish scan—move quality and recurring engine swings.</p></div><div class="suggestion-grid"><button data-question="How do I perform as White compared with Black?">White vs Black performance <span>→</span></button><button data-question="What are my most frequent opponents?">My most frequent opponents <span>→</span></button><button data-question="What does my rating history show?">What does my rating history show? <span>→</span></button><button data-question="What are my biggest blunder patterns?">My biggest blunder patterns <span>→</span></button></div><div id="coach-answer" class="coach-answer"><div class="muted-small">Choose a prompt or ask your own question below.</div></div><form id="coach-form" class="coach-input"><input id="coach-question" placeholder="Ask something about your 850 games…"/><button type="submit">Ask <span>↗</span></button></form></section>
    <aside class="panel coach-context"><div class="eyebrow">COACH CONTEXT</div><h3>Your current dataset</h3><div class="context-row"><span>Games imported</span><b>${fmt(state.games.length)}</b></div><div class="context-row"><span>Engine analysed</span><b>${a.games}/${state.games.length}</b></div><div class="context-row"><span>Win rate</span><b>${s.winRate.toFixed(1)}%</b></div><div class="context-row"><span>Score rate</span><b>${s.scoreRate.toFixed(1)}%</b></div><div class="context-row"><span>Recorded rating avg.</span><b>${Math.round(s.avgRating||0)}</b></div><div class="notice subtle"><span>ⓘ</span><p>The coach will say when a question needs engine results or external opening-book data that has not been loaded.</p></div></aside></div>`;
}
function coachAnswer(q) {
  const query=q.toLowerCase(); const s=calcSummary(); const a=aggregateAnalysis();
  if(query.includes('white')||query.includes('black')||query.includes('colour')||query.includes('color')) {
    const w=calcSummary(state.games.filter(g=>g.playerColor==='white')), b=calcSummary(state.games.filter(g=>g.playerColor==='black'));
    return `You played <b>${w.total}</b> games as White (record ${w.win}–${w.loss}–${w.draw}; ${w.scoreRate.toFixed(1)}% score rate) and <b>${b.total}</b> as Black (record ${b.win}–${b.loss}–${b.draw}; ${b.scoreRate.toFixed(1)}% score rate). Your score-rate difference is ${(w.scoreRate-b.scoreRate).toFixed(1)} percentage points in favour of ${w.scoreRate>=b.scoreRate?'White':'Black'}. This is descriptive; it does not explain why the difference exists.`;
  }
  if(query.includes('opponent')||query.includes('who')) {
    const counts=new Map(); for(const g of state.games) counts.set(g.opponent,(counts.get(g.opponent)||0)+1);
    const top=[...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5);
    return `Your most frequent opponents are ${top.map(([n,c])=>`<b>${esc(n)}</b> (${c})`).join(', ')}. These are match frequencies only; rating-adjusted matchup strength needs more context.`;
  }
  if(query.includes('rating')||query.includes('improv')) {
    const sorted=getSortedGames().filter(g=>g.playerRating!=null); const first=sorted[0], last=sorted.at(-1); const last50=sorted.slice(-50); const avg50=last50.reduce((s,g)=>s+g.playerRating,0)/last50.length;
    return `The PGN headers record your rating from <b>${state.summary.minRating}</b> to <b>${state.summary.maxRating}</b>, with an archive average of <b>${s.avgRating.toFixed(1)}</b>. The earliest loaded record is ${datePretty(first.date)} at ${first.playerRating}; the latest is ${datePretty(last.date)} at ${last.playerRating}. Your most recent 50-game average recorded rating is ${avg50.toFixed(1)}. PGN ratings are snapshots from each game, not a verified continuous rating graph.`;
  }
  if(query.includes('blunder')||query.includes('mistake')||query.includes('weakness')||query.includes('tactic')) {
    return a.games ? `The saved scan currently covers <b>${a.games}</b> games and found <b>${a.blunders}</b> moves over the custom 300-centipawn blunder threshold and <b>${a.mistakes}</b> in the 150–300 cp mistake band. Open Blunder DNA for the largest engine swings. Specific tactical motifs such as forks and pins are not yet classified.` : `I can't reliably identify your blunder patterns from the PGN text alone. The archive has <b>${state.games.length}</b> games, but no engine evaluations yet. Run the Stockfish scan first; then I can summarize scored errors and show the source games and move numbers.`;
  }
  if(query.includes('opening')||query.includes('book')||query.includes('deviat')) return `Your PGN export has no ECO tags or embedded opening-book data. I can group early move sequences into broad opening families, but I cannot honestly name the exact theoretical deviation or judge whether a rare move is a mistake without an opening reference database.`;
  if(query.includes('accuracy')||query.includes('centipawn')||query.includes('engine')) return a.games ? `The engine scan currently contains ${a.moves.toLocaleString()} scored moves across ${a.games} games. See Blunder DNA and Game Review for custom centipawn-loss classifications.` : `Accuracy and centipawn loss are not included in the upload. Start a Stockfish scan to calculate them from the actual positions.`;
  return `Your archive contains <b>${fmt(s.total)} games</b>: ${s.win} wins, ${s.loss} losses, ${s.draw} draws and ${s.unknown} unfinished results. Ask me about results by colour, opponents, rating records, opening fingerprints or engine-scanned blunders. For deeper tactical or strategic conclusions, run the Stockfish scan first.`;
}

function renderTraining() {
  const a=aggregateAnalysis();
  if(!a.games) return `<div class="page-head"><div><div class="eyebrow">TRAIN FROM YOUR OWN DECISIONS</div><h1>Training center<span class="accent-period">.</span></h1><p class="subhead">Turn mistakes from your own games into deliberate practice.</p></div></div><section class="panel engine-empty"><div class="engine-orb large">♟</div><h2>Your personal puzzle set starts with your missed moves.</h2><p>Run Stockfish analysis to find positions where a stronger continuation was available. Those positions can then be turned into review exercises.</p><button class="primary-button" data-view="blunders">Set up Stockfish scan →</button></section>`;
  const puzzles=[]; for(const r of state.analyses.values()) for(const m of r.moves||[]) if(m.cpl>=150 && m.beforeFen && m.bestMove) puzzles.push({...m,gameId:r.gameId});
  puzzles.sort((a,b)=>b.cpl-a.cpl);
  return `<div class="page-head"><div><div class="eyebrow">YOUR MISTAKE-BASED CURRICULUM</div><h1>Training center<span class="accent-period">.</span></h1><p class="subhead">${puzzles.length} positions flagged for review from the saved scan.</p></div></div><section class="panel"><div class="panel-head"><div><div class="eyebrow">PUZZLES FROM YOUR GAMES</div><h2>Highest-priority positions</h2></div><span class="panel-note">Sorted by engine swing</span></div>${puzzles.length?`<div class="puzzle-list">${puzzles.slice(0,30).map((p,i)=>`<button class="puzzle-row" data-puzzle="${i}"><span class="puzzle-number">${String(i+1).padStart(2,'0')}</span><span><b>${esc(state.games[p.gameId-1]?.opponent||'Opponent')}</b><small>Game ${p.gameId} · move ${p.moveNumber} · ${p.phase}</small></span><strong>${p.cpl} cp</strong><span>↗</span></button>`).join('')}</div>`:'<div class="empty-state">No positions have crossed the 150 cp review threshold yet.</div>'}</section><div class="footnote">The current training queue is based on engine centipawn-loss thresholds. A full tactical motif generator and spaced-repetition scheduler are not implemented in this prototype.</div>`;
}

function renderProgress() {
  const sorted=getSortedGames().filter(g=>g.playerRating!=null);
  const blocks=[]; for(let i=0;i<sorted.length;i+=100){const slice=sorted.slice(i,i+100);const s=calcSummary(slice);blocks.push({start:i+1,end:i+slice.length,s,avg:s.avgRating});}
  return `<div class="page-head"><div><div class="eyebrow">LONGITUDINAL PERFORMANCE</div><h1>Progress tracker<span class="accent-period">.</span></h1><p class="subhead">Compare consecutive blocks of 100 rated games using your PGN rating snapshots and recorded results.</p></div></div><section class="panel"><div class="panel-head"><div><div class="eyebrow">100-GAME WINDOWS</div><h2>Rating and results over time</h2></div></div><div class="table-scroll"><table class="data-table"><thead><tr><th>GAMES</th><th>RATING AVG.</th><th>W–L–D</th><th>SCORE RATE</th><th>GAMES IN BLOCK</th></tr></thead><tbody>${blocks.map(b=>`<tr><td>${b.start}–${b.end}</td><td>${b.avg.toFixed(1)}</td><td>${b.s.win}–${b.s.loss}–${b.s.draw}</td><td>${b.s.scoreRate.toFixed(1)}%</td><td>${b.s.total}</td></tr>`).join('')}</tbody></table></div></section><div class="notice subtle"><span>ⓘ</span><div><b>Interpret rating records carefully.</b><p>These are player-rating values written into each PGN, not a separate rating-service history. Result performance also varies with opponent strength, colour and time pressure, which the PGN does not fully explain.</p></div></div>`;
}

function bindViewEvents() {
  $$('[data-view]').forEach(el=>el.addEventListener('click',()=>{state.view=el.dataset.view;render();}));
  $$('[data-error-filter]').forEach(el=>el.addEventListener('click',()=>{state.blunderFilter=el.dataset.errorFilter;state.blunderLimit=50;state.view='error-detail';render();}));
  $$('[data-error-more]').forEach(el=>el.addEventListener('click',()=>{state.blunderLimit=(state.blunderLimit||50)+50;render();}));
  $$('[data-action]').forEach(el=>el.addEventListener('click',()=>handleAction(el.dataset.action)));
  $$('[data-game]').forEach(el=>el.addEventListener('click',()=>{state.selectedGame=Number(el.dataset.game);state.ply=Number(el.dataset.ply||0);state.view='review';state.reviewExplore=false;state.exploreFen=null;render();}));
  $$('[data-ply]').forEach(el=>el.addEventListener('click',()=>{state.ply=Number(el.dataset.ply);state.reviewExplore=false;state.exploreFen=null;render();}));
  $$('[data-square]').forEach(el=>el.addEventListener('click',()=>handleSquare(el.dataset.square)));
  $$('[data-question]').forEach(el=>el.addEventListener('click',()=>answerCoach(el.dataset.question)));
  const search=$('#game-search'); if(search) search.addEventListener('input',e=>{state.search=e.target.value; const pos=e.target.selectionStart; const start=e.target.selectionStart; const end=e.target.selectionEnd; const list=$('.game-list-panel'); if(list){list.innerHTML=renderRecentTable(filterGames().slice().reverse().slice(0,250))+`<div class="table-pagination">Showing latest ${Math.min(250,filterGames().length)} matching games.</div>`; $$('[data-game]',list).forEach(el=>el.addEventListener('click',()=>{state.selectedGame=Number(el.dataset.game);state.ply=0;state.view='review';render();}));} const count=$('.filter-count'); if(count)count.textContent=`${filterGames().length} of ${state.games.length} games`; e.target.focus(); e.target.setSelectionRange(pos,start===end?end:end); });
  const rf=$('#result-filter'); if(rf)rf.addEventListener('change',e=>{state.resultFilter=e.target.value;render();});
  const cf=$('#color-filter'); if(cf)cf.addEventListener('change',e=>{state.colorFilter=e.target.value;render();});
  const up=$('#pgn-upload'); if(up)up.addEventListener('change',handleUpload);
  const explore=$('#explore-toggle'); if(explore)explore.addEventListener('change',()=>{state.reviewExplore=explore.checked;state.exploreFen=positionAt(state.games[state.selectedGame],state.ply).fen();state.selectedSquare=null;render();});
  const form=$('#coach-form'); if(form)form.addEventListener('submit',e=>{e.preventDefault();answerCoach($('#coach-question').value);});
  $$('[data-opening]').forEach(el=>el.addEventListener('click',()=>{state.openingFilter=el.dataset.opening;state.search='';state.view='games';state.resultFilter='all';state.colorFilter='all';render();}));
  $$('[data-puzzle]').forEach(el=>el.addEventListener('click',()=>{toast('Puzzle replay is being prepared from the selected position.');}));
}

async function handleAction(action) {
  if(action==='upload'){ $('#pgn-upload')?.click(); return; }
  if(action==='export'){downloadCSV();return;}
  if(action==='download-pgn'){downloadFile('/data/850-games.pgn','850-games.pgn');return;}
  if(action==='clear-opening'){state.openingFilter=null;render();return;}
  if(action==='open-chesscom'){openChessComGame(state.games[state.selectedGame]);return;}
  if(action==='analyze-current'){await analyzeCurrentGame();return;}
  if(action==='analyze-all'){await analyzeAllGames();return;}
  if(action==='first-ply'){state.ply=0;state.reviewExplore=false;state.exploreFen=null;render();return;}
  if(action==='prev-ply'){state.ply=Math.max(0,state.ply-1);state.reviewExplore=false;state.exploreFen=null;render();return;}
  if(action==='next-ply'){const hist=getGameHistory(state.games[state.selectedGame]);state.ply=Math.min(hist.length,state.ply+1);state.reviewExplore=false;state.exploreFen=null;render();return;}
  if(action==='last-ply'){state.ply=getGameHistory(state.games[state.selectedGame]).length;state.reviewExplore=false;state.exploreFen=null;render();return;}
}
function handleSquare(square) {
  if(!state.reviewExplore) return;
  const base=state.exploreFen || positionAt(state.games[state.selectedGame],state.ply).fen();
  const chess=new Chess(base);
  if(!state.selectedSquare){const piece=chess.get(square);if(piece&&piece.color===chess.turn()){state.selectedSquare=square;state.exploreFen=base;render();}return;}
  try {
    const moved=chess.move({from:state.selectedSquare,to:square,promotion:'q'});
    if(moved){state.exploreFen=chess.fen();state.selectedSquare=null;render();return;}
  } catch {}
  const p=chess.get(square);
  if(p&&p.color===chess.turn()){state.selectedSquare=square;render();} else {state.selectedSquare=null;render();}
}
function answerCoach(q) {
  if(!q.trim())return;
  const panel=$('#coach-answer'); if(panel)panel.innerHTML=`<div class="answer-label">COACH RESPONSE</div><p>${coachAnswer(q)}</p>`;
  const input=$('#coach-question'); if(input)input.value=q;
}
function downloadCSV() {
  const rows=[['id','date','player','opponent','colour','player_rating','opponent_rating','result','plies','time_control'],...state.games.map(g=>[g.id,g.date,state.summary.player,g.opponent,g.playerColor,g.playerRating,g.opponentRating,g.outcome,g.plies,g.timeControl])];
  const csv=rows.map(row=>row.map(v=>`"${String(v??'').replaceAll('"','""')}"`).join(',')).join('\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='chess-360-games.csv';a.click();URL.revokeObjectURL(a.href);
}
async function downloadFile(url,name){try{const r=await fetch(url);const b=await r.blob();const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=name;a.click();URL.revokeObjectURL(a.href);}catch{toast('Could not download the PGN file.');}}

async function handleUpload(event) {
  const files=[...event.target.files||[]]; if(!files.length)return;
  let added=0,failed=0;
  for(const file of files){
    try{
      const text=await file.text();
      const chunks=text.split(/(?=^\[Event\s)/m).filter(x=>x.trim().startsWith('['));
      for(const pgn of chunks){
        try{
          const chess=new Chess();chess.loadPgn(pgn,{strict:false});const h=chess.getHeaders();const moves=chess.history();
          if(!moves.length)continue;
          const white=h.White||'White',black=h.Black||'Black';
          const player=h.White===state.summary.player?'white':h.Black===state.summary.player?'black':null;
          if(!player && state.uploadedCount===0){/* external player's game; retain with detected perspective below */}
          const color=player||'white'; const result=h.Result||'*';
          const outcome=result==='1/2-1/2'?'draw':result==='*'?'unknown':((result==='1-0'&&color==='white')||(result==='0-1'&&color==='black'))?'win':'loss';
          const own=h[color==='white'?'WhiteElo':'BlackElo']; const opp=h[color==='white'?'BlackElo':'WhiteElo'];
          const id=state.games.length+1;
          state.games.push({id,headers:h,playerColor:color,outcome,playerRating:own&&/^\d+$/.test(own)?Number(own):null,opponentRating:opp&&/^\d+$/.test(opp)?Number(opp):null,opponent:color==='white'?black:white,date:(h.Date||'').replaceAll('.','-'),timeControl:h.TimeControl||'',plies:moves.length,moves,pgn});
          added++;
        }catch{failed++;}
      }
    }catch{failed++;}
  }
  state.uploadedCount+=added; state.summary=calcSummaryToHeader(state.games); state.view='games';render();toast(`${added} game${added===1?'':'s'} added${failed?`; ${failed} could not be parsed`:''}.`);
  event.target.value='';
}
function calcSummaryToHeader(games){
  const s=calcSummary(games); const dates=games.map(g=>g.date).filter(Boolean).sort(); const ratings=games.map(g=>g.playerRating).filter(Number.isFinite);
  return {...state.summary,player:state.summary.player,games:games.length,plies:games.reduce((n,g)=>n+g.plies,0),wins:s.win,losses:s.loss,draws:s.draw,unknown:s.unknown,whiteGames:s.white,blackGames:s.black,avgRating:s.avgRating,minRating:ratings.length?Math.min(...ratings):null,maxRating:ratings.length?Math.max(...ratings):null,dateStart:dates[0]||'',dateEnd:dates.at(-1)||''};
}

// IndexedDB keeps long engine scans local to this browser without filling localStorage.
let dbPromise;
function openDB(){
  if(dbPromise)return dbPromise;
  dbPromise=new Promise((resolve,reject)=>{
    const req=indexedDB.open('chess360-local','1');
    req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains('analyses'))db.createObjectStore('analyses',{keyPath:'gameId'});};
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });return dbPromise;
}
async function loadSavedAnalyses(){
  try{const db=await openDB();const all=await new Promise((resolve,reject)=>{const req=db.transaction('analyses').objectStore('analyses').getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});for(const item of all)state.analyses.set(item.gameId,item);}catch(err){console.warn('Could not load saved analyses',err);}
}
async function saveAnalysis(item){const db=await openDB();await new Promise((resolve,reject)=>{const tx=db.transaction('analyses','readwrite');tx.objectStore('analyses').put(item);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});state.analyses.set(item.gameId,item);}

async function ensureEngine(){
  if(state.engineReady)return;
  if(state.engineInitPromise)return state.engineInitPromise;
  state.engineInitPromise=new Promise((resolve,reject)=>{
    let timer=setTimeout(()=>reject(new Error('Stockfish did not initialize. Run npm install again so the browser engine files are copied into public/engine.')),20000);
    try{
      const worker=new Worker('/engine/stockfish-19-lite-single.js');state.engine=worker;
      worker.onmessage=(ev)=>{
        const line=String(ev.data||'').trim();
        if(line==='uciok'){worker.postMessage('setoption name Threads value 1');worker.postMessage('setoption name Hash value 64');worker.postMessage('isready');}
        if(line==='readyok'){clearTimeout(timer);state.engineReady=true;resolve();}
        if(state.engineCurrent){
          const score=line.match(/score\s+(cp|mate)\s+(-?\d+)/);
          if(score){const v=Number(score[2]);state.engineCurrent.score=score[1]==='cp'?v:(v>0?10000-Math.abs(v)*10:-10000+Math.abs(v)*10);state.engineCurrent.rawScore=score[1]==='cp'?`${v} cp`:`mate ${v}`;}
          const pv=line.match(/\spv\s+(.+)$/);if(pv)state.engineCurrent.pv=pv[1].trim().split(/\s+/).slice(0,8);
          const best=line.match(/^bestmove\s+(\S+)/);if(best){const current=state.engineCurrent;state.engineCurrent=null;current.resolve({bestMove:best[1],score:current.score??0,rawScore:current.rawScore||'not reported',pv:current.pv||[]});}
        }
      };
      worker.onerror=(err)=>{clearTimeout(timer);reject(new Error(err.message||'Stockfish worker failed to load.'));};
      worker.postMessage('uci');
    }catch(err){clearTimeout(timer);reject(err);}
  }).catch(err=>{state.engineInitPromise=null;throw err;});
  return state.engineInitPromise;
}
function evalFen(fen,depth){
  return new Promise((resolve,reject)=>{
    if(!state.engine){reject(new Error('Engine unavailable'));return;}
    const token=Symbol('engine-search');
    const timer=setTimeout(()=>{if(state.engineCurrent?.token===token){state.engineCurrent=null;reject(new Error('Engine search timed out.'));}},120000);
    state.engineCurrent={token,resolve:(r)=>{clearTimeout(timer);resolve(r);},score:null,rawScore:null,pv:[]};
    state.engine.postMessage('position fen '+fen);
    state.engine.postMessage('go depth '+depth);
  });
}
function getPhase(fen, ply) {
  if(ply<=20)return 'Opening';
  const placement=fen.split(' ')[0]; let points=0;
  const value={p:1,n:3,b:3,r:5,q:9};
  for(const p of placement)if(value[p.toLowerCase()])points+=value[p.toLowerCase()];
  return points<=13?'Endgame':'Middlegame';
}
function classifyCpl(cpl,bestPlayed){
  if(cpl<=10)return bestPlayed?'Best':'Excellent';
  if(cpl<=30)return 'Good';
  if(cpl<=80)return 'Inaccuracy';
  if(cpl<=150)return 'Inaccuracy';
  if(cpl<=300)return 'Mistake';
  return 'Blunder';
}
async function scanGame(game,depth,onProgress=()=>{}) {
  const chess=new Chess();chess.loadPgn(game.pgn,{strict:false});const verbose=chess.history({verbose:true});const replay=new Chess();const results=[];
  for(let i=0;i<verbose.length;i++){
    if(state.pauseRequested)break;
    const move=verbose[i];const beforeFen=replay.fen();
    const legal=replay.moves({verbose:true});
    const before=await evalFen(beforeFen,depth);
    const best=legal.find(m=>`${m.from}${m.to}${m.promotion||''}`===before.bestMove);
    const played=replay.move(move.san);const afterFen=replay.fen();
    const after=await evalFen(afterFen,depth);
    // UCI root scores are from that position's side-to-move perspective.
    // The post-move root is the opponent, so negate it to compare from the mover's view.
    const cpl=Math.max(0,Math.min(20000,Math.round(before.score+after.score)));
    const uci=`${move.from}${move.to}${move.promotion||''}`;
    const bestPlayed=uci===before.bestMove;
    const classification=classifyCpl(cpl,bestPlayed);
    const moveType=move.san.includes('+')||move.san.includes('#')?'Check':move.captured?'Capture':'Quiet';
    results.push({ply:i+1,moveNumber:Math.floor(i/2)+1,color:move.color,san:move.san,uci,bestMove:before.bestMove,bestSan:best?.san||'',cpl,classification,phase:getPhase(beforeFen,i+1),moveType,beforeFen,afterFen,pv:before.pv});
    if((i+1)%5===0||i===verbose.length-1){onProgress(i+1,verbose.length);await sleep(0);}
  }
  const done=results.length===verbose.length;
  const errors=results.filter(m=>m.classification==='Blunder'||m.classification==='Mistake'||m.classification==='Inaccuracy');
  const avgCpl=results.length?results.reduce((s,m)=>s+m.cpl,0)/results.length:0;
  return {gameId:game.id,depth,moves:results,complete:done,qualityScore:Math.max(0,100-avgCpl*0.12),averageCpl:avgCpl,errors:errors.length,analysedAt:new Date().toISOString()};
}
async function analyzeCurrentGame(){
  if(state.analysisRunning){toast('An analysis job is already running.');return;}
  const game=state.games[state.selectedGame];if(!game)return;
  state.analysisRunning=true;state.pauseRequested=false;render();
  try{
    toast('Starting local Stockfish analysis…');await ensureEngine();
    const depth=12;const item=await scanGame(game,depth,(done,total)=>{const t=$('.toast');if(t)t.textContent=`Analysing game ${game.id}: ${done}/${total} moves`;});
    await saveAnalysis(item);toast(`Game ${game.id} analysed and saved.`);
  }catch(err){toast(err.message);}
  state.analysisRunning=false;render();
}
async function analyzeAllGames(){
  if(state.analysisRunning){state.pauseRequested=true;toast('Pause requested — current search will finish first.');return;}
  const depth=Number($('#scan-depth')?.value||9);state.analysisDepth=depth;state.analysisRunning=true;state.pauseRequested=false;
  render();
  try{
    await ensureEngine();
    const todo=state.games.filter(g=>!state.analyses.get(g.id)?.complete || state.analyses.get(g.id)?.depth<depth);
    for(let i=0;i<todo.length;i++){
      if(state.pauseRequested)break;
      const game=todo[i];toast(`Scanning ${i+1}/${todo.length}: game ${game.id} · ${game.opponent}`);
      const item=await scanGame(game,depth,(done,total)=>{const t=$('.toast');if(t)t.textContent=`Game ${game.id} · ${done}/${total} half-moves · ${i+1}/${todo.length} games`;});
      await saveAnalysis(item);
      if(!item.complete||state.pauseRequested)break;
    }
    toast(state.pauseRequested?'Scan paused. Completed games are saved.':'Archive scan finished. All completed game analyses are saved.');
  }catch(err){toast(err.message);}
  state.analysisRunning=false;state.pauseRequested=false;render();
}

function toast(text){const el=$('#toast');if(!el)return;el.textContent=text;el.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('show'),5000);}

init();
