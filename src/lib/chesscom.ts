import type { Color } from './fen';
import { START, turnOf } from './fen';
import { parsePgn } from './pgn';
import { lineBefore, type RepGraph } from './repertoire';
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

async function getJson<T>(url: string): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url);
  } catch {
    throw new Error('Sem ligação ao Chess.com.');
  }
  if (r.status === 404) throw new Error('Chess.com: utilizador não encontrado.');
  if (!r.ok) throw new Error(`Chess.com: HTTP ${r.status}`);
  return r.json() as Promise<T>;
}

/** Partidas dos últimos `months` arquivos mensais (RF-20). API pública, sem autenticação. */
export async function fetchRecentGames(username: string, months: number): Promise<ApiGame[]> {
  const u = encodeURIComponent(username.trim().toLowerCase());
  const { archives } = await getJson<{ archives: string[] }>(`https://api.chess.com/pub/player/${u}/games/archives`);
  const recent = archives.slice(-Math.max(1, months));
  const out: ApiGame[] = [];
  for (const a of recent) {
    const { games } = await getJson<{ games: ApiGame[] }>(a);
    out.push(...games);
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
  const rec: ChessComGameRecord = { url: g.url, endTime: g.end_time * 1000, color, result, opening: openingName(g, pg.headers), lastBookLine: '' };
  const graph = graphs[color];
  for (const m of pg.moves) {
    if (!m.main) continue;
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
