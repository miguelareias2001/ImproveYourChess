import { analyseGame, acceptedShare, DIAGNOSIS_V, HARD_SHARE, type Evaluate, type IsHard } from './diagnose';
import { db, getSettings } from './db';
import { stockfish } from './engine';
import { diagnosisLimit, isPro, startTrial } from './licence';
import type { EngineLine } from './uci';
import { chessComScale, humanPolicy } from './play';
import { createEmptyCard } from 'ts-fsrs';
import type { ChessComGameRecord, Settings } from './types';

let busy = false;

/** O lance certo é raro para o teu nível? Abertura: quota no Explorer. Depois: probabilidade no Maia. */
function hardFor(g: ChessComGameRecord, s: Settings): IsHard {
  return async (fen, accepted, ply) => {
    if (!g.rating) return undefined;
    try {
      return acceptedShare(await humanPolicy(fen, ply, chessComScale(g, g.rating), chessComScale(g, g.oppRating ?? g.rating), s, true), accepted) < HARD_SHARE;
    } catch {
      return undefined;
    }
  };
}

/**
 * Procura os erros nas partidas ainda não analisadas (as mais recentes primeiro, no máximo `limit`).
 * `onProgress` recebe as partidas feitas, o total e os erros novos encontrados até aí.
 * O Stockfish corre noutro fio, por isso o ecrã não congela. Cada partida grava-se à parte:
 * se a app fechar a meio, continua onde ficou. null se já houver uma análise em curso.
 * Enquanto `paused()` (a treinar ou a jogar), espera: o motor e o processador ficam para ti.
 * No plano grátis (ver `licence.ts`) analisa só até haver 20 partidas analisadas.
 */
export async function analyseGames(onProgress: (done: number, total: number, found: number) => void, limit = 100, paused = () => false): Promise<{ games: number; found: number } | null> {
  if (busy) return null;
  busy = true;
  try {
    const d = await db();
    const games = (await d.getAll('games')).filter((g) => g.moves);
    const done = games.filter((g) => (g.analysed ?? 0) >= DIAGNOSIS_V).length;
    const todo = games
      .filter((g) => (g.analysed ?? 0) < DIAGNOSIS_V)
      .sort((a, b) => b.endTime - a.endTime)
      .slice(0, diagnosisLimit(limit, done, await isPro()));
    if (todo.length) await startTrial(); // a experiência do Pro conta a partir da primeira análise
    const s = await getSettings();
    const sf = stockfish();
    // as partidas repetem posições (aberturas): cada uma avalia-se uma vez por análise
    const evals = new Map<string, Promise<EngineLine[]>>();
    const evaluate: Evaluate = async (fen, nodes, multiPv) => {
      while (paused()) await new Promise((r) => setTimeout(r, 1000));
      const k = `${nodes}|${multiPv ?? 1}|${fen}`;
      if (!evals.has(k)) evals.set(k, sf.analyse(fen, { nodes, multiPv }).catch((e) => { evals.delete(k); throw e; }));
      return evals.get(k)!;
    };
    let found = 0;
    for (const [i, g] of todo.entries()) {
      onProgress(i, todo.length, found);
      const mistakes = await analyseGame(g, evaluate, hardFor(g, s));
      const tx = d.transaction(['games', 'mistake'], 'readwrite');
      for (const m of mistakes) {
        const prev = await tx.objectStore('mistake').get(m.key);
        if (!prev) found++;
        await tx.objectStore('mistake').put({ ...m, card: prev?.card ?? createEmptyCard(), errors: prev?.errors ?? 0 });
      }
      const cur = await tx.objectStore('games').get(g.url); // a sincronização pode tê-la reescrito entretanto
      if (cur) await tx.objectStore('games').put({ ...cur, analysed: DIAGNOSIS_V });
      await tx.done;
    }
    return { games: todo.length, found };
  } finally {
    busy = false;
  }
}
