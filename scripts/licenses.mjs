// Gera public/licenses.txt: avisos de licença de tudo o que a app distribui (bibliotecas, motores, modelo, peças).
import { readFileSync, writeFileSync } from 'node:fs';

const MIT = (who) => `Copyright (c) ${who}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

const file = (path) => readFileSync(path, 'utf8').trim();
const pkg = (name) => file(`node_modules/${name}/LICENSE`);

const sections = [
  ['Stockfish 19 (stockfish.js) — GPL-3.0',
    'Run unmodified as a separate program (public/engine/stockfish-19-lite-single.*).\n' +
    'Source code: https://github.com/nmrugg/stockfish.js (v19.0.0) and https://github.com/official-stockfish/Stockfish\n\n' +
    file('node_modules/stockfish/Copying.txt')],
  ['Maia-2 (rapid model weights, converted to ONNX) — MIT', `https://github.com/CSSLab/maia2\n\n${MIT('2024 CSSLab')}`],
  ['Opening book (public/opening-book.txt) — CC0-1.0', 'Built from the Lichess open database (https://database.lichess.org/), released under CC0.'],
  ['Puzzles (public/puzzles.txt) — CC0-1.0', 'Selected from the Lichess puzzle database (https://database.lichess.org/#puzzles), released under CC0.'],
  ['Chess pieces ("cburnett" set) — BSD-3-Clause', file('src/assets/pieces/LICENSE')],
  ['chess.js — BSD-2-Clause', pkg('chess.js')],
  ['onnxruntime-web — MIT', MIT('Microsoft Corporation')],
  ['preact — MIT', pkg('preact')],
  ['ts-fsrs — MIT', pkg('ts-fsrs')],
  ['idb — ISC', pkg('idb')],
  ['uqr — MIT', pkg('uqr')],
  ['workbox-window — MIT', pkg('workbox-window')],
];

writeFileSync('public/licenses.txt',
  'Improve Your Chess — third-party licences\n\n' +
  sections.map(([title, text]) => `${'='.repeat(78)}\n${title}\n${'='.repeat(78)}\n\n${text}\n`).join('\n'));
