import { turnOf, type Color } from './fen';
import type { Edge, RepGraph } from './repertoire';
import { activeCardKeys, buildQueue, State } from './srs';
import { allCards, loadGraph, newIntroducedToday } from './store';
import type { ReviewLogEntry, SrsCard } from './types';

export interface ColorSummary {
  due: number;
  fresh: number; // novos disponíveis hoje
  newAvailable: number; // novos por introduzir (total)
  learning: number;
  learned: number;
  positions: number;
}
export type DrillSummary = Record<Color, ColorSummary>;

/** Contadores por cor (RF-30). Puro: recebe grafos e cartões. */
export function summarize(graphs: Record<Color, RepGraph>, cards: SrsCard[], newLeft: number, now = new Date()): DrillSummary {
  const out = {} as DrillSummary;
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

export async function loadSummary(newPerDay: number): Promise<DrillSummary> {
  const [white, black, cards, nt] = await Promise.all([loadGraph('white'), loadGraph('black'), allCards(), newIntroducedToday()]);
  return summarize({ white, black }, cards, newPerDay - nt);
}

/** Domínio de um ramo: cartões já em revisão (aprendidos) sobre os cartões ativos abaixo de `rootFen`. */
export function branchProgress(graph: RepGraph, cards: Map<string, SrsCard>, rootFen?: string): { learned: number; total: number } {
  const keys = activeCardKeys(graph, rootFen);
  let learned = 0;
  for (const k of keys) if (cards.get(k)?.card.state === State.Review) learned++;
  return { learned, total: keys.size };
}
