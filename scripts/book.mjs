// Livro de aberturas offline (meios-lances 0..9, onde o Maia-2 não foi treinado), a partir da base de dados aberta do
// Lichess (CC0). Lê um PGN do stdin e grava public/opening-book.txt; ver "Livro de aberturas" no README.
// Uso: curl -s <mês>.pgn.zst | zstd -dc | node scripts/book.mjs [partidas=4000000]
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Chess } from 'chess.js';

const PLIES = 10;
const BANDS = [1400, 1800]; // rating do Lichess de quem joga: <1400, 1400–1799, ≥1800 (igual em src/lib/book.ts)
const MIN_GAMES = 150; // por posição e escalão; com 50 (como o Explorer em src/lib/play.ts) o livro triplicava (~1 MB gzip) e cobria só +6% dos lances
const MIN_SHARE = 0.02;
const RARE = 3;
const want = Number(process.argv[2] ?? 4_000_000);

const band = (elo) => BANDS.filter((b) => elo >= b).length;
/**
 * Por sequência de lances (SAN; '' é a posição inicial): [partidas que a jogaram, por escalão de quem fez o último lance;
 * partidas que seguiram dela, por escalão de quem jogou a seguir].
 */
const paths = new Map([['', [0, 0, 0, 0, 0, 0]]]);
let games = 0;
let h = {};

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (line.startsWith('[')) {
    const m = /^\[(\w+) "(.*)"\]$/.exec(line);
    if (m) h[m[1]] = m[2];
    return;
  }
  if (!line.startsWith('1.')) return;
  const ok = /^Rated (Blitz|Rapid) /.test(h.Event ?? '') && h.WhiteTitle !== 'BOT' && h.BlackTitle !== 'BOT' && +h.WhiteElo > 0 && +h.BlackElo > 0;
  if (ok) {
    const bands = [band(+h.WhiteElo), band(+h.BlackElo)];
    const sans = line
      .replace(/\{[^}]*\}/g, ' ')
      .split(/\s+/)
      .filter((t) => t && !/^\d+\.+$/.test(t) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t))
      .slice(0, PLIES)
      .map((t) => t.replace(/[?!]+$/, ''));
    let path = '';
    sans.forEach((san, i) => {
      const b = bands[i % 2];
      paths.get(path)[3 + b]++;
      path += (i ? ' ' : '') + san;
      let c = paths.get(path);
      if (!c) paths.set(path, (c = [0, 0, 0, 0, 0, 0]));
      c[b]++;
    });
    if (++games % 500_000 === 0) console.error(`${games} partidas, ${paths.size} sequências`);
    if (games >= want) rl.close();
  }
  h = {};
});

rl.on('close', () => {
  process.stdin.destroy();
  // Junta as sequências por posição (transposições coincidem): EPD como normalizeFen em src/lib/fen.ts.
  // Sequências com menos de RARE partidas ficam de fora (são quase todas e o chess.js é lento); só lhes perdemos os
  // lances, que ficariam abaixo de MIN_SHARE: o total de cada posição conta todas as partidas que seguiram dela.
  const children = new Map();
  for (const [path, c] of paths) {
    if (!path || c[0] + c[1] + c[2] < RARE) continue;
    const cut = path.lastIndexOf(' ');
    const parent = cut < 0 ? '' : path.slice(0, cut);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push([path.slice(cut + 1), c]);
  }
  const counts = new Map(); // epd → por escalão: { total, moves: Map(uci → partidas) }
  const walk = (pos, parent) => {
    const epd = pos.fen().split(' ').slice(0, 4).join(' ');
    if (!counts.has(epd)) counts.set(epd, [0, 1, 2].map(() => ({ total: 0, moves: new Map() })));
    const byBand = counts.get(epd);
    byBand.forEach((x, b) => (x.total += paths.get(parent)[3 + b]));
    for (const [san, c] of children.get(parent) ?? []) {
      const m = pos.move(san);
      byBand.forEach(({ moves }, b) => c[b] && moves.set(m.lan, (moves.get(m.lan) ?? 0) + c[b]));
      walk(pos, parent ? `${parent} ${san}` : san);
      pos.undo();
    }
  };
  walk(new Chess(), '');

  // Uma linha por posição: epd e, por escalão, "uci percentagem" dos lances com ≥ MIN_SHARE (vazio: menos de MIN_GAMES partidas).
  const lines = [];
  for (const [epd, byBand] of counts) {
    const cols = byBand.map(({ total, moves }) => {
      if (total < MIN_GAMES) return '';
      return [...moves]
        .filter(([, n]) => n >= MIN_SHARE * total)
        .sort((a, b) => b[1] - a[1])
        .map(([uci, n]) => `${uci} ${Math.round((100 * n) / total)}`)
        .join(' ');
    });
    if (cols.some(Boolean)) lines.push([epd, ...cols].join('\t'));
  }
  writeFileSync(new URL('../public/opening-book.txt', import.meta.url), lines.sort().join('\n') + '\n');
  console.error(`${games} partidas, ${counts.size} posições, ${lines.length} no livro`);
});
