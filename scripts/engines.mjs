// Copia o Stockfish de node_modules para public/engine/, servidos pelo próprio site.
import { copyFileSync, mkdirSync } from 'node:fs';

const files = [
  ['stockfish/bin/stockfish-19-lite-single.js', 'stockfish-19-lite-single.js'],
  ['stockfish/bin/stockfish-19-lite-single.wasm', 'stockfish-19-lite-single.wasm'],
];
mkdirSync('public/engine', { recursive: true });
for (const [from, to] of files) copyFileSync(`node_modules/${from}`, `public/engine/${to}`);
