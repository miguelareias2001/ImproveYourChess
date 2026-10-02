import { turnOf, type Color } from './fen';
import type { Edge, RepGraph } from './repertoire';
import { activeCardKeys, buildQueue, State } from './srs';
import type { ReviewLogEntry, SrsCard } from './types';

export interface ColorSummary {
  due: number;
  fresh: number; // novos disponíveis hoje
  newAvailable: number; // novos por introduzir (total)
  learning: number;
  learned: number;
  positions: number;
}

/** Contadores por cor (RF-30). Puro: recebe grafos e cartões. */
export function summarize(graphs: Record<Color, RepGraph>, cards: SrsCard[], newLeft: number, now = new Date()): Record<Color, ColorSummary> {
  const out = {} as Record<Color, ColorSummary>;
  for (const c of ['white', 'black'] as Color[]) {
    const act = activeCardKeys(graphs[c]);
    const mine = cards.filter((k) => act.has(k.key));
    const q = buildQueue(mine, now, newLeft, () => 0);
    out[c] = {
      due: q.due.length,
      fresh: q.fresh.length,
      newAvailable: q.newAvailable,
      learning: mine.filter((k) => k.card.state === State.Learning || k.card.state === State.Relearning).length,
      learned: q.learnedCount,
      positions: graphs[c].size,
    };
  }
  return out;
}

/** Posições com mais erros (RF-31). */
export function worstPositions(graphs: Record<Color, RepGraph>, cards: SrsCard[], limit = 25): { card: SrsCard; edge?: Edge }[] {
  const active = new Set([...activeCardKeys(graphs.white), ...activeCardKeys(graphs.black)]);
  return cards
    .filter((c) => active.has(c.key) && (c.errors > 0 || c.card.lapses > 0))
    .sort((a, b) => b.errors - a.errors || b.card.lapses - a.card.lapses)
    .slice(0, limit)
    .map((card) => ({ card, edge: graphs[turnOf(card.fen)].edges(card.fen).find((e) => e.uci === card.uci) }));
}

export function todayTotals(logs: ReviewLogEntry[]) {
  return { reviews: logs.length, correct: logs.filter((l) => l.correct && !l.wasNew).length };
}

const dayKey = (ts: number) => new Date(ts).toDateString();

/** Sequência de dias com treino (a de hoje conta se ainda não treinaste hoje mas treinaste ontem) e os últimos 7 dias. */
export function streak(logs: ReviewLogEntry[], now = new Date()): { days: number; today: boolean; week: boolean[] } {
  const days = new Set(logs.map((l) => dayKey(l.ts)));
  const d = new Date(now);
  const week: boolean[] = [];
  for (let i = 6; i >= 0; i--) week.push(days.has(dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i).getTime())));
  const today = days.has(dayKey(d.getTime()));
  if (!today) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(dayKey(d.getTime()))) { n++; d.setDate(d.getDate() - 1); }
  return { days: n, today, week };
}
