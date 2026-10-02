import { cachedFetch, lichessQueue, pruneCache, queuedJson } from './http';
import { fullFen } from './fen';
import type { CloudEval, ExplorerData, Settings } from './types';

const CACHE_TTL = 30 * 24 * 3600 * 1000; // 30 dias: estatísticas de aberturas mudam devagar

function authHeaders(s: Settings): RequestInit {
  return s.lichessToken ? { headers: { Authorization: `Bearer ${s.lichessToken}` } } : {};
}

/** Avaliação na cloud do Lichess (RF-40). null se a posição não estiver na cloud. */
export function cloudEval(fen: string, s: Settings, multiPv = 5): Promise<CloudEval | null | undefined> {
  const url = `https://lichess.org/api/cloud-eval?fen=${encodeURIComponent(fullFen(fen))}&multiPv=${multiPv}`;
  return cachedFetch(`eval|${multiPv}|${fen}`, CACHE_TTL, async () => {
    const j = await queuedJson<{ depth: number; pvs: { moves: string; cp?: number; mate?: number }[] }>(lichessQueue, url, authHeaders(s));
    return j ? { depth: j.depth, pvs: j.pvs } : null;
  });
}

/** Posições não consultadas há 3 meses saem da cache (sem rede, as recentes continuam a servir). */
export async function pruneLichessCache() {
  for (const prefix of ['eval|', 'explorer|']) await pruneCache(prefix, 3 * CACHE_TTL);
}

export function explorerKey(fen: string, s: Settings) {
  return `explorer|${[...s.ratings].sort().join(',')}|${[...s.speeds].sort().join(',')}|${fen}`;
}

/** Opening Explorer (base de dados do Lichess) com faixa de rating configurável (RF-40, RF-46). */
export function explorer(fen: string, s: Settings, opts: { offlineOnly?: boolean; timeoutMs?: number } = {}): Promise<ExplorerData | null | undefined> {
  const params = new URLSearchParams({
    variant: 'standard',
    fen: fullFen(fen),
    ratings: s.ratings.join(','),
    speeds: s.speeds.join(','),
    moves: '20',
    topGames: '0',
    recentGames: '0',
  });
  const url = `https://explorer.lichess.ovh/lichess?${params}`;
  return cachedFetch(explorerKey(fen, s), CACHE_TTL, async () => {
    const j = await queuedJson<ExplorerData & { moves: (ExplorerData['moves'][number] & Record<string, unknown>)[] }>(lichessQueue, url, authHeaders(s), opts.timeoutMs);
    if (!j) return null;
    return {
      white: j.white,
      draws: j.draws,
      black: j.black,
      moves: j.moves.map((m) => ({ uci: m.uci, san: m.san, white: m.white, draws: m.draws, black: m.black })),
      opening: j.opening ?? null,
    };
  }, opts);
}

/** Buckets de rating aceites pelo Explorer do Lichess. */
export const RATING_BUCKETS = [0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500];
export const SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];

/** Sugere buckets para um rating do Chess.com (≈ +250 no Lichess) — RF-46. */
export function bucketsForChessCom(chessComRating: number): number[] {
  const li = chessComRating + 250;
  const idx = RATING_BUCKETS.findIndex((b, i) => li >= b && (i === RATING_BUCKETS.length - 1 || li < RATING_BUCKETS[i + 1]));
  const out = [RATING_BUCKETS[idx]];
  if (idx + 1 < RATING_BUCKETS.length) out.push(RATING_BUCKETS[idx + 1]);
  if (idx - 1 >= 0 && li - RATING_BUCKETS[idx] < 100) out.unshift(RATING_BUCKETS[idx - 1]);
  return out;
}
