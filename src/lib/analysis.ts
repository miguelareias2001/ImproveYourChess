import { markPunishable, mergeCandidates, pickPractical, type Candidate } from './candidates';
import { applyMove } from './fen';
import { cloudEval, explorer } from './lichess';
import type { CloudEval, Settings } from './types';

/**
 * Análise de candidatos para uma posição (RF-40, RF-41, RF-43).
 * 1) Explorer + cloud eval (multiPv 5) → resultado parcial imediato;
 * 2) para lances relevantes sem eval, pede a eval da posição seguinte (até `maxChild`, em série).
 */
export async function analyzePosition(
  fen: string,
  s: Settings,
  myTurn: boolean,
  opts: { onPartial?: (c: Candidate[]) => void; cancelled?: () => boolean; maxChild?: number } = {},
): Promise<Candidate[] | null> {
  const [ex, ev] = await Promise.all([explorer(fen, s), cloudEval(fen, s)]);
  if (opts.cancelled?.()) return null;
  const partial = mergeCandidates(fen, ex, ev);
  opts.onPartial?.(partial);
  const child = new Map<string, CloudEval | null | undefined>();
  const need = partial
    .filter((c) => c.evalCp === undefined && c.games > 0 && (myTurn ? c.games >= s.practicalMinGames : c.share >= s.punishMinShare))
    .slice(0, opts.maxChild ?? 6);
  for (const c of need) {
    if (opts.cancelled?.()) return null;
    const to = applyMove(fen, c.uci);
    if (!to) continue;
    try {
      child.set(c.uci, await cloudEval(to.toFen, s, 1));
    } catch {
      break; // sem rede ou limite atingido: fica o resultado parcial
    }
  }
  const merged = mergeCandidates(fen, ex, ev, child);
  if (myTurn) pickPractical(merged, s.practicalMaxLossCp, s.practicalMinGames);
  else markPunishable(merged, s.punishMinLossCp, s.punishMinShare);
  return merged;
}

/** NAGs de erro no PGN (? = $2, ?? = $4, ?! = $6). */
export const isBlunderNag = (nags: number[]) => nags.some((n) => n === 2 || n === 4);
export const isDubiousNag = (nags: number[]) => nags.includes(6);
