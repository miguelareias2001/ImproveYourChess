import type { Color } from './fen';
import { applyMove, START, turnOf } from './fen';
import { db } from './db';
import { cachedFetch, chessComQueue, queuedJson } from './http';
import { parsePgn } from './pgn';
import { cardKey, lineBefore, type RepGraph } from './repertoire';
import type { ChessComGameRecord } from './types';

interface ApiPlayer { username: string; result: string; rating?: number }
export interface ApiGame {
  url: string;
  pgn?: string;
  end_time: number;
  rules: string;
  white: ApiPlayer;
  black: ApiPlayer;
  eco?: string;
  time_class?: string;
}

const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

const HOUR = 3600_000;
/** Só desvios recentes dão prioridade no treino: o histórico todo passaria tudo à frente do limite diário. */
const PRIORITY_WINDOW = 30 * 24 * HOUR;
/** Meios-lances da abertura cujos lances do adversário ficam registados. */
const OPP_PLIES = 40;

/** Arquivos de meses passados não mudam: cache permanente. O mês corrente: 10 minutos. */
export function archiveTtl(archiveUrl: string, now = new Date()): number {
  const m = archiveUrl.match(/\/(\d{4})\/(\d{2})$/);
  if (!m) return HOUR;
  const current = Number(m[1]) === now.getUTCFullYear() && Number(m[2]) === now.getUTCMonth() + 1;
  return current ? 10 * 60_000 : Infinity;
}

async function getJson<T>(url: string): Promise<T> {
  const j = await queuedJson<T>(chessComQueue, url);
  if (j === null) throw new Error('Chess.com: utilizador não encontrado.');
  return j;
}

const slim = (g: ApiGame): ApiGame => ({ url: g.url, pgn: g.pgn, end_time: g.end_time, rules: g.rules, eco: g.eco, time_class: g.time_class, white: { username: g.white.username, result: g.white.result }, black: { username: g.black.username, result: g.black.result } });

/** Todas as partidas (arquivos mensais) — RF-20. API pública; pedidos em série e em cache (RNF-08). */
export async function fetchAllGames(username: string): Promise<ApiGame[]> {
  const u = encodeURIComponent(username.trim().toLowerCase());
  const list = await cachedFetch(`cc|archives|${u}`, HOUR, () => getJson<{ archives: string[] }>(`https://api.chess.com/pub/player/${u}/games/archives`));
  const out: ApiGame[] = [];
  for (const a of list?.archives ?? []) {
    const month = await cachedFetch(`cc|${a}`, archiveTtl(a), async () => ({ games: (await getJson<{ games: ApiGame[] }>(a)).games.map(slim) }));
    out.push(...(month?.games ?? []));
  }
  return out.filter((g) => g.rules === 'chess' && g.pgn);
}

function openingName(g: ApiGame, headers: Record<string, string>): string {
  const eco = headers.ECOUrl ?? g.eco ?? '';
  const slug = eco.split('/openings/')[1];
  if (slug) {
    // "Italian-Game-Two-Knights-Defense-4.Ng5" -> "Italian Game Two Knights Defense"
    return decodeURIComponent(slug).replace(/-\d.*$/, '').replace(/-/g, ' ');
  }
  return headers.ECO ?? '?';
}

/**
 * Compara uma partida com o repertório (RF-21, RF-23): primeiro lance próprio fora do repertório
 * (desvio) ou primeiro lance do adversário que o repertório não cobre (lacuna).
 */
export function analyzeGame(g: ApiGame, username: string, graphs: Record<Color, RepGraph>): ChessComGameRecord | null {
  const me = username.trim().toLowerCase();
  const color: Color | null = g.white.username.toLowerCase() === me ? 'white' : g.black.username.toLowerCase() === me ? 'black' : null;
  if (!color || !g.pgn) return null;
  const [pg] = parsePgn(g.pgn);
  if (!pg || pg.rootFen !== START) return null;
  const mine = color === 'white' ? g.white : g.black;
  const result: ChessComGameRecord['result'] = mine.result === 'win' ? 'win' : DRAWS.has(mine.result) ? 'draw' : 'loss';
  const main = pg.moves.filter((m) => m.main);
  const oppMoves = main.slice(0, OPP_PLIES).filter((m) => turnOf(m.fen) !== color).map((m) => `${m.fen}|${m.uci}`);
  const rec: ChessComGameRecord = { url: g.url, endTime: g.end_time * 1000, color, result, opening: openingName(g, pg.headers), lastBookLine: '', oppMoves };
  const graph = graphs[color];
  for (const m of main) {
    const edges = graph.edges(m.fen);
    if (!edges.length) break; // fim do repertório: nada a apontar
    const hit = edges.find((e) => e.uci === m.uci);
    if (hit) { rec.lastBookLine = m.line; continue; }
    if (turnOf(m.fen) === color) {
      rec.deviation = { fen: m.fen, played: m.san, expected: edges.map((e) => e.san), line: lineBefore(m.line) };
    } else {
      rec.gap = { fen: m.fen, played: m.san, line: m.line };
    }
    break;
  }
  return rec;
}

/** Quantas vezes os teus adversários jogaram cada lance, por posição: FEN → (UCI → n). */
export function opponentMoveCounts(games: ChessComGameRecord[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const g of games) for (const k of g.oppMoves ?? []) {
    const i = k.lastIndexOf('|');
    const fen = k.slice(0, i);
    const uci = k.slice(i + 1);
    let m = out.get(fen);
    if (!m) out.set(fen, (m = new Map()));
    m.set(uci, (m.get(uci) ?? 0) + 1);
  }
  return out;
}

/** Taxa de vitória por abertura (RF-24). */
export function winRateByOpening(games: ChessComGameRecord[]) {
  const map = new Map<string, { opening: string; color: Color; n: number; w: number; d: number; l: number }>();
  for (const g of games) {
    const k = `${g.color}|${g.opening}`;
    const e = map.get(k) ?? { opening: g.opening, color: g.color, n: 0, w: 0, d: 0, l: 0 };
    e.n++;
    if (g.result === 'win') e.w++;
    else if (g.result === 'draw') e.d++;
    else e.l++;
    map.set(k, e);
  }
  return [...map.values()].sort((a, b) => b.n - a.n);
}

export interface ChessComImportSummary {
  fetched: number;
  fresh: number;
  deviations: number;
  gaps: number;
}

/**
 * Analisa partidas (RF-20..23) e grava o resultado:
 * desvios recentes → prioridade nos cartões da posição (RF-22); lacunas → lista a preencher (RF-23).
 * Um desvio ou lacuna já contado numa importação anterior não volta a contar.
 */
export async function importChessComGames(username: string, api: ApiGame[], graphs: Record<Color, RepGraph>, now = Date.now()): Promise<ChessComImportSummary> {
  const d = await db();
  const sum: ChessComImportSummary = { fetched: api.length, fresh: 0, deviations: 0, gaps: 0 };
  for (const g of api) {
    const rec = analyzeGame(g, username, graphs);
    if (!rec) continue;
    const prev = await d.get('games', rec.url);
    await d.put('games', rec);
    if (!prev) sum.fresh++;
    // Só conta o que esta análise encontra de novo: partidas importadas antes do repertório
    // (ou antes de o repertório mudar) passam a contar quando se reimporta.
    const same = (a?: { fen: string; played: string }, b?: { fen: string; played: string }) => a?.fen === b?.fen && a?.played === b?.played;
    if (rec.deviation && !same(rec.deviation, prev?.deviation)) {
      sum.deviations++;
      if (now - rec.endTime < PRIORITY_WINDOW) for (const e of graphs[rec.color].myEdges(rec.deviation.fen)) {
        const c = await d.get('cards', cardKey(e.fen, e.uci));
        if (c) await d.put('cards', { ...c, priority: c.priority + 1 });
      }
    }
    if (rec.gap && !same(rec.gap, prev?.gap)) {
      const m = applyMove(rec.gap.fen, rec.gap.played);
      if (!m) continue;
      sum.gaps++;
      const k = cardKey(rec.gap.fen, m.uci);
      const prev = await d.get('gaps', k);
      await d.put('gaps', { key: k, fen: rec.gap.fen, uci: m.uci, san: m.san, color: rec.color, line: rec.gap.line, count: (prev?.count ?? 0) + 1, lastSeen: rec.endTime, gameUrl: rec.url });
    }
  }
  return sum;
}
