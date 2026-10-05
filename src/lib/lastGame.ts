import { DIAGNOSIS_V } from './diagnose';
import { patternOf, patternTrend, topPatterns, trendDir, type PatternFilter, type Trend } from './patterns';
import type { ChessComGameRecord, Mistake } from './types';

/** Até quantos dias depois de jogada a última partida aparece no Hoje. */
export const LAST_GAME_DAYS = 3;
/** Tendência em blocos de 10 partidas: "N vezes nas últimas 10 (antes: M)". */
export const TREND_GAMES = 10;

export interface LastGame {
  game: ChessComGameRecord;
  analysed: boolean;
  todo: Mistake[]; // erros desta partida ainda por refazer, pela ordem em que os fizeste
  main?: Mistake; // o que mais custou (os de relógio só se não houver outro)
  progress?: { p: PatternFilter; tr: Trend }; // estás a errar menos neste padrão?
}

const analysedOk = (g: ChessComGameRecord) => (g.analysed ?? 0) >= DIAGNOSIS_V;

/**
 * A tua partida mais recente (dos últimos 3 dias), logo a seguir a jogá-la: os erros para refazer e,
 * para te mostrar que vale a pena, a tendência do padrão do pior erro nas últimas 10 partidas contra as 10 anteriores.
 * Partida limpa: a tendência do padrão em que mais melhoraste. null quando não há partida recente ou já a refizeste.
 */
export function lastGame(games: ChessComGameRecord[], mistakes: Mistake[], now = Date.now()): LastGame | null {
  const game = games.filter((g) => g.moves).reduce<ChessComGameRecord | undefined>((a, g) => (!a || g.endTime > a.endTime ? g : a), undefined);
  if (!game || now - game.endTime > LAST_GAME_DAYS * 86_400_000) return null;
  const analysed = analysedOk(game);
  const mine = mistakes.filter((m) => m.gameUrl === game.url);
  const todo = mine.filter((m) => m.card.reps === 0).sort((a, b) => a.ply - b.ply);
  if (mine.length && !todo.length) return null;
  const main = [...mine].sort((a, b) => +(a.category === 'time') - +(b.category === 'time') || b.loss - a.loss)[0];
  const done = games.filter(analysedOk);
  const trend = (p: PatternFilter) => patternTrend(mistakes, done, p, TREND_GAMES);
  let progress: LastGame['progress'];
  if (main) {
    const p = patternOf(main);
    const tr = trend(p);
    if (tr) progress = { p, tr };
  } else if (analysed) {
    for (const p of topPatterns(mistakes.filter((m) => m.category !== 'time'))) {
      const tr = trend(p);
      if (tr && trendDir(tr) > 0 && (!progress || tr.before - tr.after > progress.tr.before - progress.tr.after)) progress = { p, tr };
    }
  }
  return { game, analysed, todo, main, progress };
}
