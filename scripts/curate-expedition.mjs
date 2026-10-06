import { readFileSync, writeFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { expeditionEngine } from './expedition-engine.mjs';
const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const material = (c, color) => c.board().flat().filter(Boolean).reduce((n, p) => n + VALUES[p.type] * (p.color === color ? 1 : -1), 0);
const engine = await expeditionEngine();
const out = [];
const counts = { bait: 0, rescue: 0 };
const targets = { bait: 27, rescue: 28 };
try {
  const candidates = readFileSync('public/puzzles.txt', 'utf8').split('\n').map((s) => s.split('\t')).filter((p) => p[4] === 'safety' && +p[3] <= 1650 && ['hangingPiece', 'trappedPiece', 'defensiveMove'].includes(p[5])).sort((a, b) => +a[3] - +b[3]);
  for (const [id, fen, moves, rating] of candidates) {
    if (id === '0NgNm') continue; // Compensation makes the short material horizon unstable across searches.
    const c = new Chess(fen), color = c.turn(), before = material(c, color);
    const best = await engine.analyse(fen);
    if (Math.abs(best.cp) > 220 || best.mate) continue;
    const good = new Chess(fen);
    for (const uci of best.pv.slice(0, 6)) good.move(uci);
    if (material(good, color) - before < -1 || material(good, color) - before > 1) continue;
    const proposal = moves.split(' ')[0];
    const m = c.move(proposal);
    const kind = m.captured ? 'bait' : 'rescue';
    if (counts[kind] >= targets[kind]) continue;
    const reply = await engine.analyse(c.fen());
    if (reply.mate || best.cp + reply.cp < 180) continue;
    const line = [proposal, ...reply.pv.slice(0, 3)];
    const trial = new Chess(fen);
    let victim, capture;
    for (const uci of line) {
      const x = trial.move(uci);
      if (x.color !== color && x.captured && VALUES[x.captured] >= 3 && !victim) { victim = x.to; capture = x.lan; }
    }
    const loss = before - material(trial, color);
    if (!victim || loss < 2 || loss > 9 || !capture) continue;
    // A neutral task must have no immediate winning combination; all included good lines preserve material.
    const next = new Chess(fen); next.move(best.pv[0]);
    const continuation = await engine.analyse(next.fen());
    next.move(continuation.pv[0]);
    if (next.isGameOver()) continue;
    out.push({ id: 'nemesis-' + id, puzzleId: id, fen, rating: +rating, kind, proposal, refutation: line, victim, loss, best, continuationFen: next.fen(), source: 'https://lichess.org/training/' + id });
    counts[kind]++;
    console.log(out.length, id, kind, rating, best.cp, loss, victim);
    if (counts.bait >= targets.bait && counts.rescue >= targets.rescue) break;
  }
  for (const [id, fen] of [['quiet-kingside', '6k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1'], ['quiet-queenside', '1k6/ppp5/8/8/8/8/PPP5/1K6 b - - 0 1']]) {
    const best = await engine.analyse(fen);
    const c = new Chess(fen); c.move(best.pv[0]); const reply = await engine.analyse(c.fen()); c.move(reply.pv[0]);
    out.push({ id, fen, rating: 800, kind: 'quiet', proposal: '', refutation: [], victim: '', loss: 0, best, continuationFen: c.fen(), source: 'Authored symmetric pawn ending; no legal capture in the starting position' });
  }
  writeFileSync('src/data/expedition.json', JSON.stringify({ version: 1, engine: 'Stockfish 19 lite single, 200000 nodes', source: 'Lichess puzzle database CC0; positions before the recorded mistake', positions: out }, null, 2) + '\n');
  console.log('Curated', counts);
} finally { engine.close(); }
