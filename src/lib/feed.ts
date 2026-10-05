import { pickPuzzle, type Pack, type Puzzle, type Skill } from './puzzles';
import { weakestFirst, type SkillRating } from './skills';
import { interleave, isReady } from './srs';
import type { Mistake, PuzzleRecord } from './types';

/** Posições por ronda do feed. */
export const FEED_SIZE = 10;
const LAST_GAME_MAX = 3;
const MISTAKES_MAX = 4;
const REVIEWS_MAX = 2;
const LINES_MAX = 3;
const NEW_PUZZLES_MIN = 3;
/** Os problemas novos ficam um pouco abaixo do teu nível: acertar a maioria mantém o ritmo. */
const BELOW = 100;

export type FeedItem =
  | { kind: 'mistake'; m: Mistake; last?: boolean } // last: da tua última partida
  | { kind: 'puzzle'; p: Puzzle; skill: Skill; review?: boolean }
  | { kind: 'line' }; // a próxima linha das aberturas que venceu (a fila FSRS escolhe-a na altura)

export interface FeedInput {
  lastGame: Mistake[]; // erros da última partida por refazer
  mistakes: Mistake[]; // exercícios das partidas para hoje (fila FSRS)
  puzzles: PuzzleRecord[];
  dueLines: number;
  sheet: Map<Skill, SkillRating>;
  pack: Pack | null; // null: os problemas não carregaram
  exclude?: Set<string>; // já na ronda anterior de hoje
  now?: Date;
  rnd?: () => number;
}

/**
 * Uma ronda do feed, sem decisões tuas: primeiro a tua última partida; depois os exercícios das partidas, os problemas
 * que falhaste e as linhas das aberturas que venceram; o resto são problemas novos das competências mais fracas.
 * Tudo menos a última partida vem alternado por tipo.
 */
export function buildFeed(x: FeedInput): FeedItem[] {
  const now = x.now ?? new Date();
  const rnd = x.rnd ?? Math.random;
  const skip = x.exclude ?? new Set<string>();
  const top: FeedItem[] = x.lastGame.filter((m) => !skip.has(m.key)).slice(0, LAST_GAME_MAX).map((m) => ({ kind: 'mistake', m, last: true }));
  const taken = new Set(x.lastGame.map((m) => m.key));
  const rest: FeedItem[] = x.mistakes.filter((m) => !taken.has(m.key) && !skip.has(m.key)).slice(0, MISTAKES_MAX).map((m) => ({ kind: 'mistake', m }));
  if (x.pack) {
    const byId = new Map([...x.pack.values()].flat().map((p) => [p.id, p]));
    const due = x.puzzles.filter((r) => r.card && isReady({ card: r.card }, now) && byId.has(r.id) && !skip.has(r.id)).sort((a, b) => +new Date(a.card!.due) - +new Date(b.card!.due));
    for (const r of due.slice(0, REVIEWS_MAX)) rest.push({ kind: 'puzzle', p: byId.get(r.id)!, skill: r.skill, review: true });
  }
  for (let i = 0; i < Math.min(LINES_MAX, x.dueLines); i++) rest.push({ kind: 'line' });
  if (x.pack) {
    const seen = new Set([...x.puzzles.map((r) => r.id), ...skip]);
    const order = weakestFirst(x.sheet);
    const want = Math.max(NEW_PUZZLES_MIN, FEED_SIZE - top.length - rest.length);
    let time = false;
    for (let i = 0, n = 0; n < want && i < want * order.length; i++) {
      const skill = order[i % order.length];
      if (skill === 'time' && time) continue;
      const p = pickPuzzle(x.pack, skill === 'time' ? 'tactic' : skill, x.sheet.get(skill)!.rating - BELOW, seen, rnd);
      if (!p) continue;
      seen.add(p.id);
      time ||= skill === 'time';
      rest.push({ kind: 'puzzle', p, skill });
      n++;
    }
  }
  return [...top, ...interleave(rest, (i) => i.kind)];
}

/** Chave de um item (para não o repetir na ronda seguinte do mesmo dia). */
export const itemKey = (i: FeedItem) => (i.kind === 'mistake' ? i.m.key : i.kind === 'puzzle' ? i.p.id : '');
