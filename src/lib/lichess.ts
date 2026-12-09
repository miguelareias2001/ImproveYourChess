import { slim, type ApiGame } from './chesscom';
import { db } from './db';
import { cachedFetch, isOnline, lichessQueue, pruneCache, queuedJson, UserNotFoundError } from './http';
import { fullFen } from './fen';
import { t } from './i18n';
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

/**
 * Opening Explorer (base de dados do Lichess) com faixa de rating configurável (RF-40, RF-46).
 * Exige login: sem token só serve o que já está em cache (pedi-lo dava sempre 401).
 */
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
  }, { ...opts, offlineOnly: opts.offlineOnly || !s.lichessToken });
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

interface LichessPlayer { user?: { name: string }; rating?: number }
interface LichessGame {
  id: string;
  variant: string;
  speed: string;
  status: string;
  lastMoveAt: number;
  winner?: 'white' | 'black';
  players: { white: LichessPlayer; black: LichessPlayer };
  pgn?: string;
}

/** Ritmos do Lichess com o nome do Chess.com (as estatísticas agrupam por ritmo). */
const SPEED: Record<string, string> = { ultraBullet: 'bullet', correspondence: 'daily' };
const UNFINISHED = new Set(['created', 'started', 'aborted', 'noStart', 'unknownFinish']);

/** Uma partida do Lichess no formato do Chess.com (o resto da importação não precisa de saber de onde vem). */
export function fromLichess(g: LichessGame): ApiGame | null {
  if (g.variant !== 'standard' || UNFINISHED.has(g.status) || !g.pgn) return null;
  // vitória/derrota como o Chess.com; sem vencedor é empate ("agreed")
  const player = (c: 'white' | 'black') => ({
    username: g.players[c].user?.name ?? '',
    result: !g.winner ? 'agreed' : g.winner === c ? 'win' : 'lose',
    rating: g.players[c].rating,
  });
  return slim({
    url: `https://lichess.org/${g.id}`, pgn: g.pgn, end_time: Math.floor(g.lastMoveAt / 1000), rules: 'chess',
    time_class: SPEED[g.speed] ?? g.speed, white: player('white'), black: player('black'), site: 'lichess',
  });
}

const DAY = 24 * 3600 * 1000;
/** Formato das partidas em cache (muda → descarrega tudo outra vez e relê as partidas importadas). v2: com o nome da abertura. */
export const LICHESS_GAMES_V = 2;

/**
 * Todas as partidas do Lichess de `username`. Guardadas em cache; depois só se pedem as dos últimos dias
 * (`since`, com 7 dias de margem para partidas por correspondência). Sem rede, serve as da cache.
 * `recent`: só as `recent` mais recentes, para começar a procurar erros já; não entram na cache (senão o `since`
 * da importação completa saltava o histórico). Com partidas em cache, servem essas.
 */
export async function fetchLichessGames(username: string, s: Settings, recent?: number): Promise<ApiGame[]> {
  const u = encodeURIComponent(username.trim().toLowerCase());
  const key = `li|games|${u}`;
  const d = await db();
  const hit = (await d.get('cache', key))?.data as { v: number; games: ApiGame[] } | undefined;
  const old = hit?.v === LICHESS_GAMES_V ? hit.games : [];
  if (!isOnline() || (recent && old.length)) return old;
  const since = old.length ? old.reduce((m, g) => Math.max(m, g.end_time), 0) * 1000 - 7 * DAY : 0;
  // O Lichess envia ~20 partidas/s (60 com login): só as 1000 mais recentes, para a 1.ª importação não levar minutos.
  // opening: sem ele o PGN não traz [Opening] e todas as partidas do Lichess ficavam com a abertura "?"
  const params = new URLSearchParams({ since: String(since), max: String(recent ?? 1000), pgnInJson: 'true', clocks: 'true', evals: 'false', literate: 'false', opening: 'true' });
  const init = { headers: { Accept: 'application/x-ndjson', ...(authHeaders(s).headers as Record<string, string> | undefined) } };
  const text = await queuedJson(lichessQueue, `https://lichess.org/api/games/user/${u}?${params}`, init, 30_000, (r) => r.text());
  if (text === null) throw new UserNotFoundError(t('lichess.userNotFound'), 'lichess');
  const fresh = text.split('\n').filter(Boolean).map((l) => fromLichess(JSON.parse(l) as LichessGame)).filter((g): g is ApiGame => !!g);
  if (recent) return fresh;
  const byUrl = new Map(old.map((g) => [g.url, g]));
  for (const g of fresh) byUrl.set(g.url, g);
  const games = [...byUrl.values()];
  await d.put('cache', { key, ts: Date.now(), data: { v: LICHESS_GAMES_V, games } });
  return games;
}
