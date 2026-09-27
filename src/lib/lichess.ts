import { db } from './db';
import { fullFen } from './fen';
import type { CacheEntry, CloudEval, ExplorerData, Settings } from './types';

const CACHE_TTL = 30 * 24 * 3600 * 1000; // 30 dias

async function cached<T>(key: string, fetcher: () => Promise<T | null>, opts: { offlineOnly?: boolean } = {}): Promise<T | null | undefined> {
  const d = await db();
  const hit = (await d.get('cache', key)) as CacheEntry<T> | undefined;
  if (hit && (Date.now() - hit.ts < CACHE_TTL || opts.offlineOnly || !navigator.onLine)) return hit.data;
  if (opts.offlineOnly || !navigator.onLine) return hit?.data;
  try {
    const data = await fetcher();
    await d.put('cache', { key, ts: Date.now(), data });
    return data;
  } catch (e) {
    if (hit) return hit.data;
    throw e;
  }
}

function headers(s: Settings): HeadersInit {
  return s.lichessToken ? { Authorization: `Bearer ${s.lichessToken}` } : {};
}

async function getJson<T>(url: string, s: Settings, timeoutMs = 8000): Promise<T | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    let r: Response;
    try {
      r = await fetch(url, { headers: headers(s), signal: ctl.signal });
    } catch {
      throw new Error('Sem ligação ao Lichess (rede em baixo, bloqueada ou sem resposta).');
    }
    if (r.status === 404) return null;
    if (r.status === 429) throw new Error('Lichess: demasiados pedidos (429). Espera um minuto.');
    if (r.status === 401) throw new Error('Lichess: pedido não autorizado (401). Define um token pessoal nas Definições.');
    if (!r.ok) throw new Error(`Lichess: HTTP ${r.status}`);
    return (await r.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

/** Avaliação na cloud do Lichess (RF-40). null se a posição não estiver na cloud. */
export function cloudEval(fen: string, s: Settings, multiPv = 5): Promise<CloudEval | null | undefined> {
  const url = `https://lichess.org/api/cloud-eval?fen=${encodeURIComponent(fullFen(fen))}&multiPv=${multiPv}`;
  return cached(`eval|${multiPv}|${fen}`, async () => {
    const j = await getJson<{ depth: number; pvs: { moves: string; cp?: number; mate?: number }[] }>(url, s);
    return j ? { depth: j.depth, pvs: j.pvs } : null;
  });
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
  return cached(explorerKey(fen, s), async () => {
    const j = await getJson<ExplorerData & { moves: (ExplorerData['moves'][number] & Record<string, unknown>)[] }>(url, s, opts.timeoutMs);
    if (!j) return null;
    return {
      white: j.white,
      draws: j.draws,
      black: j.black,
      moves: j.moves.map((m) => ({ uci: m.uci, san: m.san, white: m.white, draws: m.draws, black: m.black })),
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
