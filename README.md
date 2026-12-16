# Chess 360 — Personal Performance Intelligence

A locally runnable chess analytics prototype preloaded with the supplied `850 GAMES.pgn` archive. The interface is built around the actual PGN collection, with game browsing, move replay, archive statistics, inferred opening families, colour and opponent breakdowns, and an optional in-browser Stockfish analysis pipeline.

## Run locally

Requirements: Node.js 18+ and npm.

```bash
npm install
npm run dev
```

Open the local address printed by Vite (normally `http://localhost:5173`). The post-install script copies the Stockfish 19 lite, single-threaded browser engine and its matching WASM file into `public/engine`.

For a production build:

```bash
npm run build
npm run preview
```

## What is already connected

- The uploaded archive is bundled under `public/data/` and loads automatically.
- 850 game records are indexed, including 46,392 half-moves.
- Results, player colour, opponent, recorded ratings, dates, time control and move counts come from the supplied PGN.
- Games can be searched and filtered; the move-review board replays legal positions using `chess.js`.
- CSV export and PGN download are available.
- Opening-family labels use early move-sequence fingerprints only.
- The Stockfish worker can score positions locally in the browser, compare best-move and played-move evaluations, and save completed game scans in IndexedDB.
- The scan is resumable by completed game. A selected game can also be analysed at a deeper preset.

## Important analytical boundaries

This is a working first version, not a claim that every requested research feature is complete.

1. **Engine scan required:** the uploaded PGNs do not contain evaluations. Blunder, mistake, inaccuracy, centipawn-loss and move-quality results remain blank until Stockfish runs. The engine score comparison uses two searches per move (before and after the played move). Analysing the whole archive is computationally intensive; run it in manageable sessions and keep the tab open.
2. **Custom move labels:** Chess 360 uses its own configurable centipawn-loss thresholds. They are not Chess.com's proprietary accuracy formula or official move labels.
3. **No ECO tags in this export:** none of the 850 source PGNs has an ECO tag. The Opening Lab therefore shows broad inferred opening families, not certified ECO assignments.
4. **No opening book is bundled:** exact first book deviation and theoretical novelty analysis requires a selected reference database. A rare move is not necessarily a mistake.
5. **No per-move clock data:** the PGN records a 600-second time control but does not include move-by-move clock timestamps, so time-spent and time-trouble analyses cannot be calculated from this file.
6. **Motif detection is not complete:** engine swings are not automatically classified as forks, pins, skewers, back-rank tactics or strategic concepts. The Blunder DNA page explicitly reports engine swings and broad move/phase signatures rather than guessing tactical motifs.
7. **Coach scope:** the current coach is a lightweight archive-aware Q&A layer for supported statistical questions. It is not a connected LLM service and does not invent explanations for unanalysed positions.
8. **Local storage:** engine results are saved in the browser's IndexedDB. Clearing site data removes those saved scans. The original bundled PGN remains in the project folder.

## Importing more PGNs

Use **Import PGN** in the top bar. The current importer is intended for additional games from the same player's archive. It adds parseable games to the current browser session. For a permanent archive update, replace `public/data/850-games.pgn` and regenerate `public/data/games.json` using the same schema, or extend the importer to persist source PGNs in IndexedDB.

## Project layout

```text
chess360/
├── index.html
├── package.json
├── scripts/copy-engine.cjs
├── public/
│   ├── data/850-games.pgn
│   ├── data/games.json
│   └── engine/                 # populated by npm install
└── src/
    ├── main.js
    └── style.css
```

## Engine and library notes

- `chess.js` is used for PGN loading, legal move replay, FEN and board state.
- Stockfish.js is used as a local UCI Web Worker. The included npm package distributes the Stockfish engine under GPL-3.0; review its license and source obligations before redistributing a deployed build. The project copies the matching `Copying.txt` into `public/engine` when available.
- The interface uses Google Fonts when internet access is available; system font fallbacks remain in place.
