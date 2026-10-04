import { createEmptyCard, fsrs, generatorParameters, Rating, State, type FSRS } from 'ts-fsrs';
import type { RepGraph } from './repertoire';
import { cardKey } from './repertoire';
import type { Mistake, SrsCard } from './types';

export { State };

let cached: { r: number; f: FSRS } | null = null;
export function scheduler(retention: number): FSRS {
  if (!cached || cached.r !== retention) cached = { r: retention, f: fsrs(generatorParameters({ request_retention: retention, enable_fuzz: true })) };
  return cached.f;
}

export function newSrsCard(fen: string, uci: string, now = new Date()): SrsCard {
  return { key: cardKey(fen, uci), fen, uci, card: createEmptyCard(now), errors: 0, priority: 0 };
}

export const isNew = (c: { card: SrsCard['card'] }) => c.card.state === State.New;
/** Para treinar já: novo ou vencido. */
export const isReady = (c: { card: SrsCard['card'] }, now: Date) => isNew(c) || new Date(c.card.due) <= now;

/**
 * Regista uma resposta. Cartão novo apresentado com a solução conta como "Good"
 * (fica nos passos de aprendizagem e volta na mesma sessão). Erro = Again (RF-12).
 */
export function gradeCard(c: SrsCard, correct: boolean, retention: number, now = new Date()): SrsCard {
  const f = scheduler(retention);
  const wasNew = isNew(c);
  const { card } = f.next(c.card, now, correct ? Rating.Good : Rating.Again);
  return {
    ...c,
    card,
    errors: c.errors + (correct || wasNew ? 0 : 1),
    priority: correct ? 0 : c.priority,
    introducedAt: c.introducedAt ?? (wasNew ? now.getTime() : undefined),
  };
}

/** Cartões ativos: lances próprios existentes no grafo (e dentro do âmbito). */
export function activeCardKeys(graph: RepGraph, scopeRoot?: string): Set<string> {
  const fens = scopeRoot ? graph.reachable(scopeRoot) : null;
  const keys = new Set<string>();
  for (const [fen, edges] of graph.byFen) {
    if (fens && !fens.has(fen)) continue;
    for (const e of edges) if (e.mine) keys.add(cardKey(fen, e.uci));
  }
  return keys;
}

export interface QueueInfo {
  due: SrsCard[]; // em atraso (inclui aprendizagem), prioridade primeiro
  fresh: SrsCard[]; // novos permitidos hoje
  newAvailable: number; // total de novos por introduzir
  learnedCount: number;
  nextDue?: Date; // próximo cartão a vencer (se nada está em atraso)
}

/** Fila diária (RF-14): em atraso + novos até ao limite. Prioridades do Chess.com primeiro (RF-22). */
export function buildQueue(cards: SrsCard[], now: Date, newLimitLeft: number, depthOf: (c: SrsCard) => number, learnAheadMs = 0): QueueInfo {
  const due: SrsCard[] = [];
  const news: SrsCard[] = [];
  let learned = 0;
  let nextDue: Date | undefined;
  for (const c of cards) {
    if (isNew(c)) { news.push(c); continue; }
    if (c.card.state === State.Review) learned++;
    const d = new Date(c.card.due);
    if (d <= now || c.priority > 0) due.push(c);
    else if (!nextDue || d < nextDue) nextDue = d;
  }
  due.sort((a, b) => b.priority - a.priority || +new Date(a.card.due) - +new Date(b.card.due));
  news.sort((a, b) => b.priority - a.priority || depthOf(a) - depthOf(b));
  // Novos com prioridade (desvios reais) não contam para o limite diário.
  const prio = news.filter((c) => c.priority > 0);
  const rest = news.filter((c) => c.priority <= 0).slice(0, Math.max(0, newLimitLeft));
  // Nada em atraso: antecipa cartões em (re)aprendizagem que vencem em breve (como o "learn ahead" do Anki).
  if (!due.length && !prio.length && !rest.length && learnAheadMs > 0) {
    const limit = now.getTime() + learnAheadMs;
    for (const c of cards) {
      if ((c.card.state === State.Learning || c.card.state === State.Relearning) && +new Date(c.card.due) <= limit) due.push(c);
    }
    due.sort((a, b) => +new Date(a.card.due) - +new Date(b.card.due));
    nextDue = cards.filter((c) => !isNew(c) && !due.includes(c)).reduce<Date | undefined>((m, c) => { const d = new Date(c.card.due); return !m || d < m ? d : m; }, undefined);
  }
  return { due, fresh: [...prio, ...rest], newAvailable: news.length, learnedCount: learned, nextDue };
}

/** Alterna os grupos (`groupOf`) mantendo a ordem dentro de cada um: A1 B1 C1 A2 B2… */
export function interleave<T>(items: T[], groupOf: (t: T) => string): T[] {
  const groups = new Map<string, T[]>();
  for (const t of items) groups.set(groupOf(t), [...(groups.get(groupOf(t)) ?? []), t]);
  const out: T[] = [];
  for (let i = 0; out.length < items.length; i++) for (const g of groups.values()) if (g[i]) out.push(g[i]);
  return out;
}

/** Quanto vale treinar um erro: o que custou, menos se o lance certo for raro para o teu nível (difícil de aprender agora). */
export const worth = (m: Mistake) => m.loss * (m.hard ? 0.3 : 1);

/** Exercícios das tuas partidas para hoje: os que venceram e até `newLimit` novos (os que custaram mais primeiro), com os tipos de erro alternados. */
export function mistakeQueue(mistakes: Mistake[], now: Date, newLimit: number): Mistake[] {
  const due = mistakes.filter((m) => !isNew(m) && new Date(m.card.due) <= now).sort((a, b) => +new Date(a.card.due) - +new Date(b.card.due));
  const fresh = mistakes.filter(isNew).sort((a, b) => worth(b) - worth(a)).slice(0, Math.max(0, newLimit));
  return interleave([...due, ...fresh], (m) => m.category);
}
