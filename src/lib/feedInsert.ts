import type { FeedItem } from './feed';
import type { Mistake } from './types';

/** Exercícios das tuas partidas que entram logo, a meio do teste de nível ou de uma ronda já começada. */
export const MINE_NOW = 3;

/** Os exercícios por mostrar já: os da última partida primeiro, depois os da fila de hoje, sem repetir nem os já vistos. */
export function mineNow(lastGame: Mistake[], today: Mistake[], skip: Set<string>, max = MINE_NOW): Mistake[] {
  const out: Mistake[] = [];
  for (const m of [...lastGame, ...today]) if (out.length < max && !skip.has(m.key) && !out.some((x) => x.key === m.key)) out.push(m);
  return out;
}

/**
 * Uma ronda já começada sem nenhum exercício das tuas partidas (a análise ainda não os tinha): entram a seguir à posição
 * em que vais, sem recomeçar a ronda. null se não há nada a mudar (já tem, acabou ou nada de novo).
 */
export function insertMine(items: FeedItem[], i: number, mine: Mistake[]): FeedItem[] | null {
  if (!mine.length || i >= items.length || items.some((x) => x.kind === 'mistake')) return null;
  return [...items.slice(0, i + 1), ...mine.map((m): FeedItem => ({ kind: 'mistake', m })), ...items.slice(i + 1)];
}
