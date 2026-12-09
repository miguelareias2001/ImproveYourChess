import { pvScore } from './candidates';
import { fetchAllGames, fetchRecentGames, getImported, importChessComGames, importSig, opponentMoveCounts, readGames, type ApiGame, type ChessComImportSummary, type ReadGame } from './chesscom';
import { applyMove, START, turnOf, type Color } from './fen';
import { lichessQueue, RateLimitedError } from './http';
import { t } from './i18n';
import { cloudEval, explorer, fetchLichessGames, LICHESS_GAMES_V } from './lichess';
import { lineLabel } from './pgn';
import { moveKey, RepGraph } from './repertoire';
import { db } from './db';
import { deleteRepertoire, loadGraph, saveRepertoire } from './store';
import type { ChessComGameRecord, RepMove, Repertoire, Settings, Variant } from './types';

/**
 * Repertórios automáticos a partir das tuas partidas (Chess.com e Lichess).
 * Lances teus: o melhor da cloud eval do Lichess (sem eval: o mais jogado no Explorer).
 * Lances do adversário: os que os teus adversários jogaram; onde a árvore já saiu das tuas partidas, o Explorer.
 * Um repertório por abertura (posição após 2 meios-lances); variantes = nomes do Explorer dentro dela.
 */

const MAX_PLY = 20;

/** Uma posição só entra se for esperada em ≥ `min` partidas; as aberturas (2 primeiros meios-lances) em ≥ `group`. */
export function thresholds(total: number) {
  const min = Math.max(3, Math.ceil(total * 0.01));
  return { min, group: Math.max(min, Math.ceil(total * 0.05)) };
}

export interface PositionInfo {
  best?: string; // UCI do melhor lance (cloud eval)
  scores?: Map<string, number>; // cp do ponto de vista de quem joga, para os lances do multiPv
  moves: { uci: string; games: number }[]; // Explorer
  name?: string; // nome da abertura (Explorer)
}
export type Lookup = (fen: string, myTurn: boolean) => Promise<PositionInfo>;

export interface AutoTree {
  moves: RepMove[]; // sem repId
  names: Map<string, string>;
  weights: Map<string, number>; // partidas esperadas por posição
}

export interface TreeOptions {
  maxPly?: number;
  min?: number; // partidas esperadas mínimas por posição
  group?: number; // idem nos 2 primeiros meios-lances
  prefix?: string[]; // SAN forçados a partir da raiz (os dois lados)
  prefs?: string[]; // SAN preferidos nos teus lances, se forem legais e bons
  known?: Map<string, string>; // FEN → UCI: os teus lances já no repertório (ao aprofundar, mantêm-se)
  from?: { fen: string; ply: number; line: string }; // raiz (por omissão a posição inicial)
}

/** Lance preferido aceite se estiver a ≤ 60 cp do melhor; sem avaliação dele, se for jogado em ≥ 10% das partidas. */
function preferred(fen: string, info: PositionInfo, prefs: string[]): string | undefined {
  const games = info.moves.reduce((a, m) => a + m.games, 0);
  const best = info.scores && Math.max(...info.scores.values());
  for (const san of prefs) {
    const m = applyMove(fen, san);
    if (!m) continue;
    const cp = info.scores?.get(m.uci);
    if (cp !== undefined && best !== undefined) { if (best - cp <= 60) return m.uci; continue; }
    const share = games ? (info.moves.find((x) => x.uci === m.uci)?.games ?? 0) / games : 0;
    if (share >= 0.1 || (!games && !info.scores?.size)) return m.uci;
  }
  return undefined;
}

export async function buildTree(color: Color, oppCounts: Map<string, Map<string, number>>, total: number, lookup: Lookup, onNode?: (n: number) => void, opts: TreeOptions = {}): Promise<AutoTree> {
  const t = thresholds(total);
  const min = opts.min ?? t.min;
  const group = opts.group ?? t.group;
  const maxPly = opts.maxPly ?? MAX_PLY;
  const prefix = opts.prefix ?? [];
  const tree: AutoTree = { moves: [], names: new Map(), weights: new Map() };
  const seen = new Set<string>();

  const child = async (fen: string, uci: string, weight: number, ply: number, line: string, main: boolean) => {
    const m = applyMove(fen, uci);
    if (!m) return;
    const mine = turnOf(fen) === color;
    const l = lineLabel(line, 0, ply + 1, m.san);
    tree.moves.push({ key: '', repId: '', fen, uci: m.uci, san: m.san, toFen: m.toFen, comment: '', nags: [], weight: mine ? undefined : Math.max(1, Math.round(weight)), main, ply: ply + 1, line: l, mine });
    await expand(m.toFen, ply + 1, weight, l);
  };

  const expand = async (fen: string, ply: number, weight: number, line: string): Promise<void> => {
    if (ply >= maxPly || seen.has(fen)) return;
    seen.add(fen);
    tree.weights.set(fen, weight);
    if (ply < prefix.length) {
      const m = applyMove(fen, prefix[ply]);
      if (m) await child(fen, m.uci, weight, ply, line, true);
      return;
    }
    const mine = turnOf(fen) === color;
    const info = await lookup(fen, mine);
    onNode?.(seen.size);
    if (info.name) tree.names.set(fen, info.name);
    if (mine) {
      const uci = opts.known?.get(fen) ?? preferred(fen, info, opts.prefs ?? []) ?? info.best ?? [...info.moves].sort((a, b) => b.games - a.games)[0]?.uci;
      if (uci) await child(fen, uci, weight, ply, line, true);
      return;
    }
    const own = [...(oppCounts.get(fen) ?? [])].map(([uci, games]) => ({ uci, games }));
    const ownTotal = own.reduce((a, m) => a + m.games, 0);
    const dist = (ownTotal >= min ? own : info.moves).sort((a, b) => b.games - a.games);
    const sum = dist.reduce((a, m) => a + m.games, 0);
    const limit = ply < 2 ? group : min;
    let first = true;
    for (const m of dist) {
      const w = (weight * m.games) / sum;
      if (w < limit) continue;
      await child(fen, m.uci, w, ply, line, first);
      first = false;
    }
  };

  const from = opts.from ?? { fen: START, ply: 0, line: '' };
  await expand(from.fen, from.ply, total, from.line);
  return tree;
}

export interface AutoGroup {
  id: string;
  name: string;
  weight: number;
  moves: RepMove[];
  variants: Variant[];
}

/** Variantes com nome (Explorer) abaixo de `root`, por ordem de profundidade (BFS); nomes repetidos só a primeira vez. */
export function namedVariants(graph: RepGraph, root: string, names: Map<string, string>, family?: string): Variant[] {
  const variants: Variant[] = [];
  const full = names.get(root);
  const usedNames = new Set(full ? [full] : []);
  const seen = new Set([root]);
  const queue = [root];
  for (let i = 0; i < queue.length; i++) {
    for (const e of graph.edges(queue[i])) {
      if (seen.has(e.toFen)) continue;
      seen.add(e.toFen);
      queue.push(e.toFen);
      const n = names.get(e.toFen);
      if (!n || usedNames.has(n)) continue;
      usedNames.add(n);
      variants.push({ fen: e.toFen, name: family && n.startsWith(`${family}: `) ? n.slice(family.length + 2) : n, line: e.line });
    }
  }
  return variants;
}

/** Divide a árvore em aberturas (posição após 2 meios-lances) com as suas variantes. */
export function groupTree(color: Color, tree: AutoTree): AutoGroup[] {
  const graph = new RepGraph(color, tree.moves);
  const used = new Set<string>();
  const out: AutoGroup[] = [];
  const roots = tree.moves.filter((m) => m.ply === 2).sort((a, b) => (tree.weights.get(b.toFen) ?? 0) - (tree.weights.get(a.toFen) ?? 0));
  for (const r of roots) {
    const id = `auto-${color}-${r.line}`;
    const inside = graph.reachable(r.toFen);
    const path = new Set((graph.pathTo(r.toFen) ?? []).map((e) => `${e.fen}|${e.uci}`));
    const moves = tree.moves
      .filter((m) => inside.has(m.fen) || path.has(`${m.fen}|${m.uci}`))
      .map((m) => ({ ...m, repId: id, key: moveKey(id, m.fen, m.uci) }));
    const full = tree.names.get(r.toFen);
    const family = full?.split(':')[0];
    let name = family ?? r.line;
    if (used.has(name)) name = `${name} (${r.line})`;
    used.add(name);
    const variants = namedVariants(graph, r.toFen, tree.names, family);
    out.push({ id, name, weight: tree.weights.get(r.toFen) ?? 0, moves, variants });
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Repete após a pausa do Lichess (429) em vez de desistir a meio da árvore. */
async function patient<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof RateLimitedError) || i >= 3) throw e;
      await sleep(lichessQueue.pausedFor + 500);
    }
  }
}

export function lichessLookup(s: Settings): Lookup {
  return async (fen, myTurn) => {
    const ex = await patient(() => explorer(fen, s));
    const ev = myTurn ? await patient(() => cloudEval(fen, s)) : null;
    const white = turnOf(fen) === 'white';
    return {
      best: ev?.pvs[0]?.moves.split(' ')[0] || undefined,
      scores: ev ? new Map(ev.pvs.map((p) => [p.moves.split(' ')[0], pvScore(p, white).cp])) : undefined,
      moves: (ex?.moves ?? []).map((m) => ({ uci: m.uci, games: m.white + m.draws + m.black })),
      name: ex?.opening?.name,
    };
  };
}

/** Monta e grava os repertórios automáticos das duas cores. Mantém o histórico dos cartões. */
export async function buildAutoRepertoires(records: ChessComGameRecord[], lookup: Lookup, onNode?: (n: number) => void): Promise<number> {
  const d = await db();
  let count = 0;
  let nodes = 0;
  for (const color of ['white', 'black'] as Color[]) {
    const recs = records.filter((r) => r.color === color);
    if (!recs.length) continue;
    const base = nodes;
    const tree = await buildTree(color, opponentMoveCounts(recs), recs.length, lookup, (n) => onNode?.((nodes = base + n)));
    const groups = groupTree(color, tree);
    const now = Date.now();
    for (const g of groups) {
      const prev = await d.get('repertoires', g.id);
      const rep: Repertoire = { id: g.id, name: g.name, color, source: 'auto', rootFen: START, createdAt: prev?.createdAt ?? now, updatedAt: now, variants: g.variants };
      await saveRepertoire(rep, g.moves);
    }
    const ids = new Set(groups.map((g) => g.id));
    for (const r of await d.getAll('repertoires')) if (r.source === 'auto' && r.color === color && !ids.has(r.id)) await deleteRepertoire(r.id);
    count += groups.length;
  }
  return count;
}

export interface SyncSummary extends ChessComImportSummary {
  repertoires: number;
}

/**
 * Para importar à mão: com o Lichess ligado monta também os repertórios; sem ele (null) só importa as partidas,
 * que bastam para a procura de erros e os exercícios.
 */
export const importLookup = (s: Settings): Lookup | null => (s.lichessToken ? lichessLookup(s) : null);

/** Há conta de onde importar partidas? */
export const hasAccount = (s: Settings) => !!(s.chesscomUsername.trim() || s.lichessUsername.trim());

/** Partidas da 1.ª fase da primeira importação: as mais recentes, para a procura de erros começar logo. */
export const RECENT_GAMES = 30;

/**
 * Importa todas as partidas (Chess.com e Lichess), monta os repertórios e depois analisa desvios/lacunas contra eles.
 * Sem `lookup` (sincronização automática) não remonta os repertórios: só analisa as partidas contra os atuais.
 * Primeira importação (ainda sem partidas) com `onRecent`: antes do histórico (minutos numa conta grande, mais a
 * montagem dos repertórios), grava as `RECENT_GAMES` mais recentes de cada conta e chama `onRecent` (a procura de
 * erros começa nelas); o resto continua a seguir. Não grava a assinatura da importação: a completa relê tudo e grava-a.
 */
export async function syncGames(s: Settings, lookup: Lookup | null, onProgress: (msg: string) => void, onRecent?: () => void): Promise<SyncSummary> {
  const loadGraphs = async () => ({ white: await loadGraph('white'), black: await loadGraph('black') });
  if (onRecent && !(await (await db()).count('games'))) {
    const read: ReadGame[] = [];
    for (const [user, get] of [
      [s.chesscomUsername.trim(), (u: string) => fetchRecentGames(u, RECENT_GAMES)],
      [s.lichessUsername.trim(), (u: string) => fetchLichessGames(u, s, RECENT_GAMES)],
    ] as const) {
      if (!user) continue;
      onProgress(t('autorep.downloadingRecent'));
      read.push(...(await readGames(await get(user), user)));
    }
    if (read.length) {
      await importChessComGames(read, await loadGraphs(), Date.now(), undefined, true);
      onRecent();
    }
  }
  const accounts: [string, ApiGame[]][] = [];
  for (const [user, get] of [
    [s.chesscomUsername.trim(), fetchAllGames],
    [s.lichessUsername.trim(), (u: string) => fetchLichessGames(u, s)],
  ] as const) {
    if (!user) continue;
    onProgress(t('autorep.downloading'));
    accounts.push([user, await get(user)]);
  }
  const users = accounts.map(([u]) => u);
  let graphs = await loadGraphs();
  // sincronização automática com o mesmo repertório: ler milhares de partidas a cada 15 minutos era o mais lento
  const prev = lookup ? undefined : await getImported();
  const known = prev?.sig === importSig(graphs, users, LICHESS_GAMES_V) ? new Set(prev.urls) : null;
  const read: ReadGame[] = [];
  const urls = known ? [...known] : [];
  for (const [user, api] of accounts) {
    const todo = known ? api.filter((g) => !known.has(g.url)) : api;
    urls.push(...todo.map((g) => g.url));
    read.push(...(await readGames(todo, user, (n) => onProgress(t('autorep.reading', { done: n, total: todo.length })))));
  }
  if (known && urls.length === known.size) return { fetched: 0, fresh: 0, deviations: 0, gaps: 0, repertoires: 0 };
  const records = read.map((r) => r.rec);
  onProgress(t('autorep.analysing', { games: records.length }));
  const repertoires = lookup ? await buildAutoRepertoires(records, lookup, (n) => onProgress(t('autorep.analysingN', { games: records.length, nodes: n }))) : 0;
  if (lookup) graphs = await loadGraphs();
  return { ...(await importChessComGames(read, graphs, Date.now(), { sig: importSig(graphs, users, LICHESS_GAMES_V), urls }, !!known)), repertoires };
}
