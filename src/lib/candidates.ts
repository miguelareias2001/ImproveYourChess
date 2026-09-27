import { applyMove, turnOf } from './fen';
import type { CloudEval, ExplorerData } from './types';

export interface Candidate {
  uci: string;
  san: string;
  games: number;
  share: number; // fração das partidas nesta posição
  winRate: number; // pontuação do lado que joga: (vitórias + ½ empates) / partidas
  white: number;
  draws: number;
  black: number;
  evalCp?: number; // avaliação do ponto de vista de quem joga (cp); mate convertido
  mate?: number;
  lossCp?: number; // perda face ao melhor lance conhecido
  practical?: boolean; // RF-41
  punish?: boolean; // RF-43: erro comum do adversário
}

const MATE_CP = 10000;

/** Converte um pv da cloud (ponto de vista das brancas) para cp do lado que joga. */
export function pvScore(pv: { cp?: number; mate?: number }, sideWhite: boolean): { cp: number; mate?: number } {
  const sign = sideWhite ? 1 : -1;
  if (pv.mate !== undefined) {
    const m = pv.mate * sign;
    return { cp: (m > 0 ? MATE_CP - m : -MATE_CP - m), mate: m };
  }
  return { cp: (pv.cp ?? 0) * sign };
}

/**
 * Junta Explorer + cloud eval (RF-40). `childEvals` são evals das posições depois de cada lance
 * (para lances fora do multiPv), do ponto de vista das brancas.
 */
export function mergeCandidates(fen: string, ex: ExplorerData | null | undefined, ev: CloudEval | null | undefined, childEvals: Map<string, CloudEval | null | undefined> = new Map()): Candidate[] {
  const white = turnOf(fen) === 'white';
  const byUci = new Map<string, Candidate>();
  const total = ex ? ex.moves.reduce((a, m) => a + m.white + m.draws + m.black, 0) : 0;
  for (const m of ex?.moves ?? []) {
    const games = m.white + m.draws + m.black;
    const wins = white ? m.white : m.black;
    byUci.set(m.uci, {
      uci: m.uci,
      san: m.san,
      games,
      share: total ? games / total : 0,
      winRate: games ? (wins + m.draws / 2) / games : 0,
      white: m.white,
      draws: m.draws,
      black: m.black,
    });
  }
  for (const pv of ev?.pvs ?? []) {
    const uci = pv.moves.split(' ')[0];
    if (!uci) continue;
    let c = byUci.get(uci);
    if (!c) {
      const san = applyMove(fen, uci)?.san ?? uci;
      c = { uci, san, games: 0, share: 0, winRate: 0, white: 0, draws: 0, black: 0 };
      byUci.set(uci, c);
    }
    const s = pvScore(pv, white);
    if (c.evalCp === undefined) { c.evalCp = s.cp; c.mate = s.mate; }
  }
  for (const [uci, cev] of childEvals) {
    const c = byUci.get(uci);
    if (!c || c.evalCp !== undefined || !cev?.pvs.length) continue;
    const s = pvScore(cev.pvs[0], white); // pv da posição filha, visto pelo lado que jogou
    c.evalCp = s.cp;
    c.mate = s.mate;
  }
  const evals = [...byUci.values()].filter((c) => c.evalCp !== undefined).map((c) => c.evalCp!);
  const best = evals.length ? Math.max(...evals) : undefined;
  if (best !== undefined) for (const c of byUci.values()) if (c.evalCp !== undefined) c.lossCp = best - c.evalCp;
  return [...byUci.values()].sort((a, b) => b.games - a.games || (b.evalCp ?? -1e9) - (a.evalCp ?? -1e9));
}

/**
 * Lance "prático" (RF-41): entre os lances a ≤ maxLossCp do melhor e com ≥ minGames partidas,
 * o de maior pontuação para quem joga.
 */
export function pickPractical(cands: Candidate[], maxLossCp: number, minGames: number): Candidate | undefined {
  const ok = cands.filter((c) => c.lossCp !== undefined && c.lossCp <= maxLossCp && c.games >= minGames);
  if (!ok.length) return undefined;
  const best = ok.reduce((a, b) => (b.winRate > a.winRate ? b : a));
  best.practical = true;
  return best;
}

/**
 * Erros comuns do adversário (RF-43): lances jogados em ≥ minShare das partidas
 * que perdem ≥ minLossCp face ao melhor lance.
 */
export function markPunishable(cands: Candidate[], minLossCp: number, minShare: number): Candidate[] {
  const out: Candidate[] = [];
  for (const c of cands) {
    if (c.lossCp !== undefined && c.lossCp >= minLossCp && c.share >= minShare) { c.punish = true; out.push(c); }
  }
  return out;
}

export function fmtEval(c: Pick<Candidate, 'evalCp' | 'mate'>): string {
  if (c.mate !== undefined) return `#${c.mate}`;
  if (c.evalCp === undefined) return '—';
  const v = c.evalCp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(2);
}
