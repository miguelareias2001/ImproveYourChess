import { useEffect, useState } from 'preact/hooks';
import { TopBar, useApp } from '../app';
import { db } from '../lib/db';
import { turnOf, type Color } from '../lib/fen';
import type { Edge } from '../lib/repertoire';
import { summarize, todayTotals, worstPositions, type ColorSummary } from '../lib/stats';
import { allCards, loadGraph, newIntroducedToday, startOfToday } from '../lib/store';
import type { SrsCard } from '../lib/types';

export function StatsView() {
  const { settings, go, dataVersion } = useApp();
  const [rows, setRows] = useState<(ColorSummary & { color: Color })[]>([]);
  const [worst, setWorst] = useState<{ card: SrsCard; edge?: Edge }[]>([]);
  const [today, setToday] = useState({ reviews: 0, correct: 0 });

  useEffect(() => {
    (async () => {
      const [white, black, cards, nt] = await Promise.all([loadGraph('white'), loadGraph('black'), allCards(), newIntroducedToday()]);
      const graphs = { white, black };
      const sum = summarize(graphs, cards, settings.newPerDay - nt);
      setRows((['white', 'black'] as Color[]).map((color) => ({ color, ...sum[color] })));
      setWorst(worstPositions(graphs, cards));
      setToday(todayTotals(await (await db()).getAllFromIndex('reviews', 'byTs', IDBKeyRange.lowerBound(startOfToday()))));
    })();
  }, [dataVersion, settings.newPerDay]);

  return (
    <div class="page">
      <TopBar title="Estatísticas detalhadas" />
      <table class="cands">
        <thead><tr><th></th><th>Em atraso</th><th>Novos hoje</th><th>Por aprender</th><th>A aprender</th><th>Aprendidos</th><th>Posições</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.color}>
              <td>{r.color === 'white' ? '⚪' : '⚫'}</td>
              <td>{r.due}</td><td>{r.fresh}</td><td>{r.newAvailable}</td><td>{r.learning}</td><td>{r.learned}</td><td>{r.positions}</td>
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
                <button class="link" onClick={() => go({ name: 'builder', fen: card.fen })}>ver</button> ·{' '}
                <button class="link" onClick={() => go({ name: 'train', plan: { kind: 'review', color: turnOf(card.fen), rootFen: card.fen, label: edge?.line } })}>treinar</button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
