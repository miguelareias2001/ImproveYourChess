import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { db } from '../lib/db';
import { turnOf, type Color } from '../lib/fen';
import type { Edge, RepGraph } from '../lib/repertoire';
import { activeCardKeys, buildQueue, State } from '../lib/srs';
import { allCards, loadGraph, newIntroducedToday, startOfToday } from '../lib/store';
import type { SrsCard } from '../lib/types';

interface Row { color: Color; due: number; fresh: number; newTotal: number; learning: number; learned: number; positions: number }

export function StatsView() {
  const { settings, go, dataVersion } = useApp();
  const [rows, setRows] = useState<Row[]>([]);
  const [worst, setWorst] = useState<{ card: SrsCard; edge?: Edge }[]>([]);
  const [today, setToday] = useState({ reviews: 0, correct: 0 });

  useEffect(() => {
    (async () => {
      const cards = await allCards();
      const nt = await newIntroducedToday();
      const graphs: Record<Color, RepGraph> = { white: await loadGraph('white'), black: await loadGraph('black') };
      const out: Row[] = [];
      const active = new Set<string>();
      for (const c of ['white', 'black'] as Color[]) {
        const act = activeCardKeys(graphs[c]);
        act.forEach((k) => active.add(k));
        const mine = cards.filter((k) => act.has(k.key));
        const q = buildQueue(mine, new Date(), settings.newPerDay - nt, () => 0);
        out.push({
          color: c,
          due: q.due.length,
          fresh: q.fresh.length,
          newTotal: q.newAvailable,
          learning: mine.filter((k) => k.card.state === State.Learning || k.card.state === State.Relearning).length,
          learned: q.learnedCount,
          positions: graphs[c].size,
        });
      }
      setRows(out);
      // RF-31: posições com mais erros
      const w = cards
        .filter((c) => active.has(c.key) && (c.errors > 0 || c.card.lapses > 0))
        .sort((a, b) => b.errors - a.errors || b.card.lapses - a.card.lapses)
        .slice(0, 25)
        .map((card) => ({ card, edge: graphs[turnOf(card.fen)].edges(card.fen).find((e) => e.uci === card.uci) }));
      setWorst(w);
      const logs = await (await db()).getAllFromIndex('reviews', 'byTs', IDBKeyRange.lowerBound(startOfToday()));
      setToday({ reviews: logs.length, correct: logs.filter((l) => l.correct && !l.wasNew).length });
    })();
  }, [dataVersion, settings.newPerDay]);

  return (
    <div class="page">
      <h1>Estatísticas</h1>
      <table class="cands">
        <thead><tr><th></th><th>Em atraso</th><th>Novos hoje</th><th>Por aprender</th><th>A aprender</th><th>Aprendidos</th><th>Posições</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.color}>
              <td>{r.color === 'white' ? '⚪' : '⚫'}</td>
              <td>{r.due}</td><td>{r.fresh}</td><td>{r.newTotal}</td><td>{r.learning}</td><td>{r.learned}</td><td>{r.positions}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p class="muted">Hoje: {today.reviews} respostas, {today.correct} revisões certas.</p>

      <div class="card">
        <h2>Posições com mais erros</h2>
        {!worst.length && <p class="muted">Ainda sem erros registados.</p>}
        <ul class="list">
          {worst.map(({ card, edge }) => (
            <li key={card.key}>
              <b>{card.errors}×</b> <code>{edge?.line ?? card.fen}</code>
              <div class="small">
                <button class="link" onClick={() => go({ tab: 'build', builder: { fen: card.fen } })}>ver</button> ·{' '}
                <button class="link" onClick={() => go({ tab: 'drill', drill: { color: turnOf(card.fen), rootFen: card.fen, label: edge?.line } })}>treinar</button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
