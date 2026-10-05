// Problemas offline (public/puzzles.txt) da base de problemas do Lichess (CC0), separados por competência da ficha e por
// rating. Lê o CSV do stdin; ver "Problemas" no README.
// Uso: curl -s https://database.lichess.org/lichess_db_puzzle.csv.zst | zstd -dc | node scripts/puzzles.mjs
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const MIN_RATING = 400;
const MAX_RATING = 2900;
const BUCKET = 100;
const PER_BUCKET = 50; // por competência e escalão de 100 pontos: ~6000 problemas, ~650 KB (~250 KB gzip)
const MIN_POPULARITY = 85;
const MIN_PLAYS = 1000;
const MAX_DEVIATION = 80;

/** A competência de um problema (igual em src/lib/puzzles.ts): a primeira que os temas indicam. */
function skillOf(themes) {
  if (themes.has('endgame')) return 'endgame';
  if (themes.has('opening')) return 'opening';
  if (themes.has('hangingPiece') || themes.has('trappedPiece') || themes.has('defensiveMove')) return 'safety';
  if (themes.has('long') || themes.has('veryLong')) return 'calc';
  return 'tactic';
}

/** O motivo que se mostra depois de resolver (traduzido em src/lib/i18n.ts, `puzzle.motif.*`). */
const MOTIFS = ['mateIn1', 'mateIn2', 'mateIn3', 'backRankMate', 'smotheredMate', 'fork', 'pin', 'skewer', 'discoveredAttack', 'doubleCheck',
  'deflection', 'attraction', 'interference', 'clearance', 'xRayAttack', 'sacrifice', 'trappedPiece', 'hangingPiece', 'defensiveMove',
  'promotion', 'underPromotion', 'zugzwang', 'quietMove', 'intermezzo', 'capturingDefender', 'exposedKing', 'kingsideAttack', 'advancedPawn'];

const kept = new Map(); // `${skill}|${escalão}` → linhas
let read = 0;

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!read++) return; // cabeçalho
  const [id, fen, moves, rating, deviation, popularity, plays, themesText] = line.split(',');
  const r = +rating;
  if (r < MIN_RATING || r >= MAX_RATING || +deviation > MAX_DEVIATION || +popularity < MIN_POPULARITY || +plays < MIN_PLAYS) return;
  const themes = new Set(themesText.split(' '));
  const skill = skillOf(themes);
  const k = `${skill}|${Math.floor(r / BUCKET)}`;
  const list = kept.get(k) ?? [];
  if (list.length >= PER_BUCKET) return;
  list.push([id, fen, moves, r, skill, MOTIFS.find((m) => themes.has(m)) ?? ''].join('\t'));
  kept.set(k, list);
});
rl.on('close', () => {
  const lines = [...kept.values()].flat();
  writeFileSync('public/puzzles.txt', lines.join('\n') + '\n');
  const by = {};
  for (const l of lines) { const s = l.split('\t')[4]; by[s] = (by[s] ?? 0) + 1; }
  console.log(`${read - 1} lidos, ${lines.length} guardados`, by);
});
