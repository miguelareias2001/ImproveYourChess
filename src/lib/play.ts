import { BOOK_PLIES, bookPolicy, openingBook } from './book';
import { posFromFen, turnOf, type Color } from './fen';
import { t } from './i18n';
import { bucketsForChessCom, explorer } from './lichess';
import { maia } from './maiaClient';
import type { ChessComGameRecord, ExplorerData, Settings } from './types';

/** Probabilidade de cada lance. */
export type Policy = { uci: string; p: number }[];

/** Rating do Chess.com → Lichess (o Maia e o Explorer usam a escala do Lichess). */
const LICHESS_OFFSET = 250;
/** Um rating de uma partida na escala do Chess.com (a das partidas do Lichess desce `LICHESS_OFFSET`). */
export const chessComScale = (g: Pick<ChessComGameRecord, 'site'>, r: number) => (g.site === 'lichess' ? r - LICHESS_OFFSET : r);
const EXPLORER_PLIES = 20; // na abertura conta o que se joga mesmo (base de dados do Lichess)
const MIN_GAMES = 50;

/** Lances do Explorer como probabilidades; vazio com menos de `MIN_GAMES` partidas (amostra pequena demais). */
export function explorerPolicy(ex: ExplorerData): Policy {
  const total = ex.moves.reduce((a, m) => a + m.white + m.draws + m.black, 0);
  return total < MIN_GAMES ? [] : ex.moves.map((m) => ({ uci: m.uci, p: (m.white + m.draws + m.black) / total }));
}

/**
 * O que um humano de `rating` (Chess.com) jogaria contra `oppRating`. Até ao meio-lance 20 o Explorer do Lichess
 * (se houver rede e Lichess ligado); sem ele, nos meios-lances 0..9 o livro offline (o Maia-2 não foi treinado aí);
 * depois, ou com a posição fora do livro, o Maia (`ifCached`: só se o modelo já estiver descarregado).
 */
export async function humanPolicy(fen: string, ply: number, rating: number, oppRating: number, s: Settings, ifCached = false): Promise<Policy> {
  const ex = ply <= EXPLORER_PLIES ? await explorer(fen, { ...s, ratings: bucketsForChessCom(rating) }, { timeoutMs: 8000 }).catch(() => null) : null;
  const fromExplorer = ex ? explorerPolicy(ex) : [];
  if (fromExplorer.length) return fromExplorer;
  const fromBook = ply < BOOK_PLIES ? bookPolicy(await openingBook(), fen, rating + LICHESS_OFFSET) : [];
  return fromBook.length ? fromBook : (await maia(fen, rating + LICHESS_OFFSET, oppRating + LICHESS_OFFSET, ifCached)).policy;
}

/** Sorteia um lance pela probabilidade (temperatura 1): joga como um humano, não sempre o lance mais provável. */
export function pickMove(policy: Policy, rnd: number): string {
  let x = rnd * policy.reduce((a, m) => a + m.p, 0);
  for (const m of policy) {
    x -= m.p;
    if (x < 0) return m.uci;
  }
  return policy[policy.length - 1].uci;
}

export type Ending = 'win' | 'loss' | 'stalemate' | 'material';

/** A partida acabou nesta posição? Visto por quem joga com `me`. */
export function ending(fen: string, me: Color): Ending | null {
  const pos = posFromFen(fen);
  if (pos.isCheckmate()) return turnOf(fen) === me ? 'loss' : 'win';
  if (pos.isStalemate()) return 'stalemate';
  if (pos.isInsufficientMaterial()) return 'material';
  return null;
}

/** Frase para o fim da partida. */
export const endingText = (e: Ending) => t(`playLib.ending.${e}` as const);

/** O teu rating atual: o da partida mais recente com rating (o ritmo que jogas mais recentemente). */
export function currentRating(games: ChessComGameRecord[]): number | undefined {
  let best: ChessComGameRecord | undefined;
  for (const g of games) if (g.rating !== undefined && (!best || g.endTime > best.endTime)) best = g;
  return best && chessComScale(best, best.rating!);
}
