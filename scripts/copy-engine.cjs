const fs = require('node:fs');
const path = require('node:path');

const packageRoot = path.dirname(require.resolve('stockfish'));
const bin = path.join(packageRoot, 'bin');
const versioned = 'stockfish-19-lite-single';
const files = [`${versioned}.js`, `${versioned}.wasm`];
const destination = path.resolve(__dirname, '..', 'public', 'engine');
fs.mkdirSync(destination, { recursive: true });

for (const file of files) {
  const source = path.join(bin, file);
  if (!fs.existsSync(source)) {
    console.warn(`[Chess 360] Stockfish asset not found: ${source}`);
    console.warn('The dashboard will still run, but local engine analysis will be unavailable until the Stockfish package assets are present.');
    process.exitCode = 0;
    continue;
  }
  fs.copyFileSync(source, path.join(destination, file));
}
const licenseCandidates = [path.join(packageRoot, 'Copying.txt'), path.join(packageRoot, 'COPYING')];
for (const license of licenseCandidates) {
  if (fs.existsSync(license)) {
    fs.copyFileSync(license, path.join(destination, 'STOCKFISH-COPYING.txt'));
    break;
  }
}
console.log('[Chess 360] Copied Stockfish lite single-threaded browser engine.');
