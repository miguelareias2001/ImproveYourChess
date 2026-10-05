import { chessComScale } from './play';
import type { ChessComGameRecord, Mistake } from './types';

const DAY = 86_400_000;
/** Até quantos dias depois de perderes podes pedir a vingança. */
export const REVENGE_DAYS = 14;
/** "Tu de há 3 meses": a partida mais perto de há 90 dias, mas pelo menos com 60. */
const PAST_DAYS = 90;
const PAST_MIN_DAYS = 60;

export interface Revenge {
  game: ChessComGameRecord;
  m: Mistake; // o pior erro: a partida recomeça aí
  rating: number; // do adversário (escala do Chess.com)
}

/** A derrota mais recente (dos últimos 14 dias, ainda por vingar) com um erro que não foi de relógio. */
export function revenge(games: ChessComGameRecord[], mistakes: Mistake[], avenged: Set<string>, now = Date.now()): Revenge | null {
  const lost = games
    .filter((g) => g.result === 'loss' && g.oppRating !== undefined && now - g.endTime <= REVENGE_DAYS * DAY && !avenged.has(g.url))
    .sort((a, b) => b.endTime - a.endTime);
  for (const game of lost) {
    const m = mistakes.filter((x) => x.gameUrl === game.url && x.category !== 'time').sort((a, b) => b.loss - a.loss)[0];
    if (m) return { game, m, rating: chessComScale(game, game.oppRating!) };
  }
  return null;
}

export interface PastSelf { rating: number; months: number }

/** O teu rating de há uns 3 meses (para jogares contra o Maia a esse nível); null sem partidas tão antigas. */
export function pastSelf(games: ChessComGameRecord[], now = Date.now()): PastSelf | null {
  const target = now - PAST_DAYS * DAY;
  const g = games
    .filter((x) => x.rating !== undefined && x.endTime <= now - PAST_MIN_DAYS * DAY)
    .reduce<ChessComGameRecord | undefined>((a, x) => (!a || Math.abs(x.endTime - target) < Math.abs(a.endTime - target) ? x : a), undefined);
  return g ? { rating: chessComScale(g, g.rating!), months: Math.max(2, Math.round((now - g.endTime) / (30 * DAY))) } : null;
}
