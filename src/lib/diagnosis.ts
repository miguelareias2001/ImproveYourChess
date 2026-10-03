import { analyseGame, acceptedShare, DIAGNOSIS_V, HARD_SHARE, type IsHard } from './diagnose';
import { db, getSettings } from './db';
import { stockfish } from './engine';
import { bucketsForChessCom, explorer } from './lichess';
import { maia } from './maiaClient';
import { createEmptyCard } from 'ts-fsrs';
import type { ChessComGameRecord, Settings } from './types';

/** Rating do Chess.com → Lichess (o Maia e o Explorer usam a escala do Lichess). */
const LICHESS_OFFSET = 250;
const EXPLORER_PLIES = 20; // na abertura conta o que se joga mesmo (base de dados do Lichess)
const MIN_GAMES = 50;

let busy = false;

/** O lance certo é raro para o teu nível? Abertura: quota no Explorer. Depois: probabilidade no Maia. */
function hardFor(g: ChessComGameRecord, s: Settings): IsHard {
  return async (fen, accepted, ply) => {
    if (!g.rating) return undefined;
    // sem rede ou sem Lichess ligado, o Explorer falha: fica o Maia
    const ex = ply <= EXPLORER_PLIES ? await explorer(fen, { ...s, ratings: bucketsForChessCom(g.rating) }, { timeoutMs: 8000 }).catch(() => null) : null;
    const total = ex?.moves.reduce((a, m) => a + m.white + m.draws + m.black, 0) ?? 0;
    if (ex && total >= MIN_GAMES) return acceptedShare(ex.moves.map((m) => ({ uci: m.uci, p: (m.white + m.draws + m.black) / total })), accepted) < HARD_SHARE;
    try {
      const r = await maia(fen, g.rating + LICHESS_OFFSET, (g.oppRating ?? g.rating) + LICHESS_OFFSET);
      return acceptedShare(r.policy, accepted) < HARD_SHARE;
    } catch {
      return undefined;
    }
  };
}

/**
 * Procura os erros nas partidas ainda não analisadas (as mais recentes primeiro, no máximo `limit`).
 * O Stockfish corre noutro fio, por isso o ecrã não congela. Cada partida grava-se à parte:
 * se a app fechar a meio, continua onde ficou. null se já houver uma análise em curso.
 */
export async function analyseGames(onProgress: (done: number, total: number) => void, limit = 100): Promise<{ games: number; found: number } | null> {
  if (busy) return null;
  busy = true;
  try {
    const d = await db();
    const todo = (await d.getAll('games'))
      .filter((g) => g.moves && (g.analysed ?? 0) < DIAGNOSIS_V)
      .sort((a, b) => b.endTime - a.endTime)
      .slice(0, limit);
    const s = await getSettings();
    const sf = stockfish();
    let found = 0;
    for (const [i, g] of todo.entries()) {
      onProgress(i, todo.length);
      const mistakes = await analyseGame(g, (fen, nodes, multiPv) => sf.analyse(fen, { nodes, multiPv }), hardFor(g, s));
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
