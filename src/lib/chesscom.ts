import type { Color } from './fen';
import { applyMove, START, turnOf } from './fen';
import { db } from './db';
import { cachedFetch, chessComQueue, queuedJson, UserNotFoundError } from './http';
import { catalogOpening } from './catalogList';
import { t } from './i18n';
import { parsePgn, type ParsedMove } from './pgn';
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
  site?: 'lichess';
}

const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

const HOUR = 3600_000;
/** Só desvios recentes dão prioridade no treino: o histórico todo passaria tudo à frente do limite diário. */
const PRIORITY_WINDOW = 30 * 24 * HOUR;
/** Meios-lances lidos de cada partida (a abertura): lances do adversário e desvios do repertório. */
const OPP_PLIES = 40;
const ARCHIVES = 'https://api.chess.com/pub/player/';

/** Arquivos de meses passados não mudam: cache permanente. O mês corrente: 1 minuto (a partida que acabaste de jogar aparece logo). */
export function archiveTtl(archiveUrl: string, now = new Date()): number {
  const m = archiveUrl.match(/\/(\d{4})\/(\d{2})$/);
  if (!m) return HOUR;
  const current = Number(m[1]) === now.getUTCFullYear() && Number(m[2]) === now.getUTCMonth() + 1;
  return current ? 60_000 : Infinity;
}

async function getJson<T>(url: string): Promise<T> {
  const j = await queuedJson<T>(chessComQueue, url);
  if (j === null) throw new UserNotFoundError(t('chesscom.userNotFound'), 'chesscom');
  return j;
}

/** Só os relógios (apuros de tempo) e os cabeçalhos que se usam: menos de metade do tamanho na cache. */
const slimPgn = (pgn: string) =>
  pgn
    .replace(/\{[^}]*\}/g, (c) => {
      const clk = /\[%clk [^\]]+\]/.exec(c);
      return clk ? `{${clk[0]}}` : '';
    })
    .split('\n')
    .filter((l) => !l.startsWith('[') || /^\[(ECO|ECOUrl|Opening|SetUp|FEN|TimeControl) /.test(l))
    .join('\n');

/** Segundos no relógio depois de cada meio-lance, pela ordem dos lances (a linha principal não tem variantes). */
export function clocksOf(pgn: string): number[] {
  return [...pgn.matchAll(/\[%clk (\d+):(\d+):(\d+(?:\.\d+)?)\]/g)].map((m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
}

/** "180+2" → 180; partidas por correspondência ("1/86400") não têm tempo inicial. */
const baseTimeOf = (tc?: string) => (tc && /^\d+(\+\d+)?$/.test(tc) ? Number(tc.split('+')[0]) : undefined);

const slimPlayer = (p: ApiPlayer): ApiPlayer => ({ username: p.username, result: p.result, rating: p.rating });
export const slim = (g: ApiGame): ApiGame => ({ url: g.url, pgn: g.pgn && slimPgn(g.pgn), end_time: g.end_time, rules: g.rules, eco: g.eco, time_class: g.time_class, white: slimPlayer(g.white), black: slimPlayer(g.black), site: g.site });

/** Formato dos meses em cache: v2 trouxe o rating, v3 os relógios (o diagnóstico precisa deles). */
const MONTH_V = 3;

/** Lista dos arquivos mensais (os mais antigos primeiro), só os do Chess.com. */
async function archives(u: string): Promise<string[]> {
  const list = await cachedFetch(`cc|archives|${u}`, HOUR, () => getJson<{ archives: string[] }>(`https://api.chess.com/pub/player/${u}/games/archives`));
  return list?.archives.filter((x) => x.startsWith(ARCHIVES)) ?? [];
}

/** Um mês de partidas. Meses guardados num formato antigo voltam a pedir-se uma vez (sem rede, serve o que está em cache). */
async function month(a: string): Promise<ApiGame[]> {
  const m = await cachedFetch(`cc|${a}`, archiveTtl(a), async () => ({ v: MONTH_V, games: (await getJson<{ games: ApiGame[] }>(a)).games.map(slim) }), { valid: (m) => m?.v === MONTH_V });
  return (m?.games ?? []).filter((g) => g.rules === 'chess' && g.pgn);
}

const userKey = (username: string) => encodeURIComponent(username.trim().toLowerCase());

/** Todas as partidas (arquivos mensais) — RF-20. API pública; pedidos em série e em cache (RNF-08). */
export async function fetchAllGames(username: string): Promise<ApiGame[]> {
  const out: ApiGame[] = [];
  for (const a of await archives(userKey(username))) out.push(...(await month(a)));
  return out;
}

/**
 * As `n` partidas mais recentes, dos meses mais recentes para trás (no máximo 3 meses): chegam para começar a procurar erros
 * sem esperar pelo histórico. Os meses ficam na cache, por isso `fetchAllGames` não os pede outra vez.
 */
export async function fetchRecentGames(username: string, n: number): Promise<ApiGame[]> {
  const out: ApiGame[] = [];
  const list = await archives(userKey(username));
  for (const a of list.slice(-3).reverse()) {
    out.push(...(await month(a)));
    if (out.length >= n) break;
  }
  return out.sort((a, b) => b.end_time - a.end_time).slice(0, n);
}

/** Um código ECO sozinho ("A00"): o Chess.com não nomeou a abertura. As partidas antigas ainda o têm gravado. */
export const isEcoCode = (opening: string) => /^[A-E]\d\d$/.test(opening);

/** O nome da abertura, se houver um que diga alguma coisa; senão ''. */
export const namedOpening = (opening: string | undefined) => (!opening || opening === '?' || isEcoCode(opening) ? '' : opening);

export function openingName(g: ApiGame, headers: Record<string, string>, sans: string[] = []): string {
  // Lichess: "Queen's Gambit Declined: Exchange Variation" → como o Chess.com, "Queens Gambit Declined Exchange Variation"
  if (headers.Opening && headers.Opening !== '?') return headers.Opening.replace(/[:,']/g, '');
  const eco = headers.ECOUrl ?? g.eco ?? '';
  const slug = eco.split('/openings/')[1];
  if (slug && slug !== 'Undefined') { // o Chess.com usa /openings/Undefined quando não reconhece a abertura
    // "Italian-Game-Two-Knights-Defense-4.Ng5" -> "Italian Game Two Knights Defense"; "Modern-Defense-with-1-d4...3.Bf4" -> "Modern Defense with 1 d4"
    return decodeURIComponent(slug).replace(/(-\d+\.|\.\.\.).*$/, '').replace(/-/g, ' ');
  }
  return catalogOpening(sans) || '?'; // o código ECO ("A00") não diz nada a quem joga
}

export interface ReadGame {
  rec: ChessComGameRecord; // sem desvio/lacuna: dependem do repertório
  main: ParsedMove[]; // linha principal da abertura
}

/** Lê uma partida tua (lances do adversário e desvios só nos primeiros `OPP_PLIES` meios-lances). null se não for tua ou começar noutra posição. */
export function readGame(g: ApiGame, username: string): ReadGame | null {
  const me = username.trim().toLowerCase();
  const color: Color | null = g.white.username.toLowerCase() === me ? 'white' : g.black.username.toLowerCase() === me ? 'black' : null;
  if (!color || !g.pgn) return null;
  const [pg] = parsePgn(g.pgn);
  if (!pg || pg.rootFen !== START) return null;
  const [mine, opp] = color === 'white' ? [g.white, g.black] : [g.black, g.white];
  const result: ChessComGameRecord['result'] = mine.result === 'win' ? 'win' : DRAWS.has(mine.result) ? 'draw' : 'loss';
  const all = pg.moves.filter((m) => m.main);
  const main = all.slice(0, OPP_PLIES);
  const oppMoves = main.filter((m) => turnOf(m.fen) !== color).map((m) => `${m.fen}|${m.uci}`);
  const clocks = clocksOf(g.pgn);
  return {
    rec: {
      url: g.url, endTime: g.end_time * 1000, color, result, opening: openingName(g, pg.headers, all.map((m) => m.san)), lastBookLine: '', oppMoves, rating: mine.rating, timeClass: g.time_class,
      oppRating: opp.rating, moves: all.map((m) => m.uci), clocks: clocks.length === all.length ? clocks : undefined, baseTime: baseTimeOf(pg.headers.TimeControl), site: g.site,
    },
    main,
  };
}

/** Lê todas as partidas, cedendo a vez ao ecrã de 200 em 200 (milhares de partidas congelavam a app). */
export async function readGames(api: ApiGame[], username: string, onProgress?: (n: number) => void): Promise<ReadGame[]> {
  const out: ReadGame[] = [];
  for (let i = 0; i < api.length; i++) {
    if (i % 200 === 199) { onProgress?.(i + 1); await new Promise((r) => setTimeout(r)); }
    const r = readGame(api[i], username);
    if (r) out.push(r);
  }
  return out;
}

/**
 * Compara uma partida com o repertório (RF-21, RF-23): primeiro lance próprio fora do repertório
 * (desvio) ou primeiro lance do adversário que o repertório não cobre (lacuna).
 */
export function compareGame({ rec, main }: ReadGame, graphs: Record<Color, RepGraph>): ChessComGameRecord {
  const out: ChessComGameRecord = { ...rec };
  const graph = graphs[rec.color];
  for (const m of main) {
    const edges = graph.edges(m.fen);
    if (!edges.length) break; // fim do repertório: nada a apontar
    const hit = edges.find((e) => e.uci === m.uci);
    if (hit) { out.lastBookLine = m.line; continue; }
    if (turnOf(m.fen) === rec.color) {
      out.deviation = { fen: m.fen, played: m.san, expected: edges.map((e) => e.san), line: lineBefore(m.line) };
    } else {
      out.gap = { fen: m.fen, played: m.san, line: m.line };
    }
    break;
  }
  return out;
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

/** Resumo das partidas para o treino, gravado na importação (ler todas as partidas a cada treino era lento). */
export interface GameStats {
  opp: Map<string, Map<string, number>>; // lances dos teus adversários: FEN → (UCI → n)
  habits: Map<string, string>; // FEN → lance (SAN) que costumas jogar no lugar do do repertório (o mais recente)
}
/** Em listas (JSON), para ir também no backup. */
interface StoredStats { opp: [string, [string, number][]][]; habits: [string, string][] }

export function gameStats(games: ChessComGameRecord[]): GameStats {
  const habits = new Map<string, string>();
  for (const g of [...games].sort((a, b) => a.endTime - b.endTime)) if (g.deviation) habits.set(g.deviation.fen, g.deviation.played);
  return { opp: opponentMoveCounts(games), habits };
}

/** Junta as partidas novas a um resumo já feito (os hábitos delas são os mais recentes). */
function addStats(s: GameStats, games: ChessComGameRecord[]): GameStats {
  const more = gameStats(games);
  for (const [fen, m] of more.opp) {
    const o = s.opp.get(fen);
    if (!o) s.opp.set(fen, m);
    else for (const [uci, n] of m) o.set(uci, (o.get(uci) ?? 0) + n);
  }
  for (const [fen, san] of more.habits) s.habits.set(fen, san);
  return s;
}

const storedStats = (s: GameStats): StoredStats => ({ opp: [...s.opp].map(([f, m]) => [f, [...m]]), habits: [...s.habits] });

export async function loadGameStats(): Promise<GameStats> {
  const d = await db();
  const s = (await d.get('kv', 'gameStats')) as StoredStats | undefined;
  if (s?.opp && s.habits) return { opp: new Map(s.opp.map(([f, m]) => [f, new Map(m)])), habits: new Map(s.habits) };
  // partidas importadas antes de haver este resumo (ainda trazem os lances do adversário)
  const stats = gameStats(await d.getAll('games'));
  await d.put('kv', storedStats(stats), 'gameStats');
  return stats;
}

/** Taxa de vitória por abertura (RF-24). As partidas sem nome de abertura ("?" ou só o código ECO) ficam de fora: um grupo "?" não diz nada. */
export function winRateByOpening(games: ChessComGameRecord[]) {
  const map = new Map<string, { opening: string; color: Color; n: number; w: number; d: number; l: number }>();
  for (const g of games) {
    const opening = namedOpening(g.opening);
    if (!opening) continue;
    const k = `${g.color}|${opening}`;
    const e = map.get(k) ?? { opening, color: g.color, n: 0, w: 0, d: 0, l: 0 };
    e.n++;
    if (g.result === 'win') e.w++;
    else if (g.result === 'draw') e.d++;
    else e.l++;
    map.set(k, e);
  }
  return [...map.values()].sort((a, b) => b.n - a.n);
}

/** Partidas já importadas com um repertório (em `kv`, só neste aparelho): com o mesmo, só se leem as novas. */
export interface Imported { sig: string; urls: string[] }

/** Assinatura do que decide a importação (contas, formato dos meses e das partidas do Lichess, lances do repertório): se mudar, relê-se tudo. */
export function importSig(graphs: Record<Color, RepGraph>, users: string[], lichessV: number): string {
  const parts = [`v${MONTH_V}`, `li${lichessV}`, ...users.map((u) => `@${u.toLowerCase()}`)];
  for (const g of Object.values(graphs)) for (const arr of g.byFen.values()) for (const e of arr) parts.push(`${g.color}|${e.fen}|${e.uci}|${e.san}`);
  // cyrb53: 53 bits chegam para dar por uma mudança
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  const str = parts.sort().join('\n');
  for (let i = 0; i < str.length; i++) {
    const x = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ x, 2654435761);
    h2 = Math.imul(h2 ^ x, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export async function getImported(): Promise<Imported | undefined> {
  return (await db()).get('kv', 'imported') as Promise<Imported | undefined>;
}

export interface ChessComImportSummary {
  fetched: number;
  fresh: number;
  deviations: number;
  gaps: number;
}

/**
 * Analisa partidas (RF-20..23) e grava o resultado numa só transação:
 * desvios recentes → prioridade nos cartões da posição (RF-22); lacunas → lista a preencher (RF-23).
 * Um desvio ou lacuna já contado numa importação anterior não volta a contar.
 * `append`: `read` são só as partidas novas e juntam-se ao resumo já gravado (em vez de o refazer).
 */
export async function importChessComGames(read: ReadGame[], graphs: Record<Color, RepGraph>, now = Date.now(), imported?: Imported, append = false): Promise<ChessComImportSummary> {
  const d = await db();
  // partidas novas podem já cá estar, vindas de outro aparelho
  const prevList = append ? (await Promise.all(read.map((r) => d.get('games', r.rec.url)))).filter((g) => !!g) : await d.getAll('games');
  const prevGames = new Map(prevList.map((g) => [g.url, g]));
  const base = append ? await loadGameStats() : null;
  const gaps = new Map((await d.getAll('gaps')).map((g) => [g.key, g]));
  const sum: ChessComImportSummary = { fetched: read.length, fresh: 0, deviations: 0, gaps: 0 };
  const records: ChessComGameRecord[] = [];
  const changed: ChessComGameRecord[] = [];
  const changedGaps = new Set<string>();
  const bumps = new Map<string, number>(); // cartão → prioridade a somar
  // Só conta o que esta análise encontra de novo: partidas importadas antes do repertório
  // (ou antes de o repertório mudar) passam a contar quando se reimporta.
  const same = (a?: { fen: string; played: string }, b?: { fen: string; played: string }) => a?.fen === b?.fen && a?.played === b?.played;
  for (const r of read) {
    const rec = compareGame(r, graphs);
    records.push(rec);
    const prev = prevGames.get(rec.url);
    const { oppMoves: _, ...rest } = rec; // os lances do adversário ficam só no resumo
    const stored = { ...rest, analysed: prev?.analysed }; // o diagnóstico já feito não se perde
    if (!prev) sum.fresh++;
    if (JSON.stringify(prev) !== JSON.stringify(stored)) changed.push(stored);
    if (rec.deviation && !same(rec.deviation, prev?.deviation)) {
      sum.deviations++;
      if (now - rec.endTime < PRIORITY_WINDOW) for (const e of graphs[rec.color].myEdges(rec.deviation.fen)) {
        const k = cardKey(e.fen, e.uci);
        bumps.set(k, (bumps.get(k) ?? 0) + 1);
      }
    }
    if (rec.gap && !same(rec.gap, prev?.gap)) {
      const m = applyMove(rec.gap.fen, rec.gap.played);
      if (!m) continue;
      sum.gaps++;
      const k = cardKey(rec.gap.fen, m.uci);
      gaps.set(k, { key: k, fen: rec.gap.fen, uci: m.uci, san: m.san, color: rec.color, line: rec.gap.line, count: (gaps.get(k)?.count ?? 0) + 1, lastSeen: rec.endTime, gameUrl: rec.url });
      changedGaps.add(k);
    }
  }
  const tx = d.transaction(['games', 'gaps', 'cards', 'kv'], 'readwrite');
  const ops: Promise<unknown>[] = [
    // o diagnóstico pode ter acabado entretanto: fica o `analysed` que está gravado agora
    ...changed.map(async (g) => tx.objectStore('games').put({ ...g, analysed: (await tx.objectStore('games').get(g.url))?.analysed })),
    ...[...changedGaps].map((k) => tx.objectStore('gaps').put(gaps.get(k)!)),
    tx.objectStore('kv').put(storedStats(base ? addStats(base, records) : gameStats(records)), 'gameStats'),
  ];
  if (imported) ops.push(tx.objectStore('kv').put(imported, 'imported'));
  for (const [k, n] of bumps) {
    const c = await tx.objectStore('cards').get(k);
    if (c) ops.push(tx.objectStore('cards').put({ ...c, priority: c.priority + n }));
  }
  await Promise.all(ops);
  await tx.done;
  return sum;
}
