import { analyzeGame, fetchAllGames, importChessComGames, opponentMoveCounts, type ChessComImportSummary } from './chesscom';
import { applyMove, START, turnOf, type Color } from './fen';
import { lichessQueue, RateLimitedError } from './http';
import { cloudEval, explorer } from './lichess';
import { lineLabel } from './pgn';
import { moveKey, RepGraph } from './repertoire';
import { db } from './db';
import { deleteRepertoire, loadGraph, saveRepertoire } from './store';
import type { ChessComGameRecord, RepMove, Repertoire, Settings, Variant } from './types';

/**
 * Repertórios automáticos a partir das partidas do Chess.com.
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
  moves: { uci: string; games: number }[]; // Explorer
  name?: string; // nome da abertura (Explorer)
}
export type Lookup = (fen: string, myTurn: boolean) => Promise<PositionInfo>;

export interface AutoTree {
  moves: RepMove[]; // sem repId
  names: Map<string, string>;
  weights: Map<string, number>; // partidas esperadas por posição
}

export async function buildTree(color: Color, oppCounts: Map<string, Map<string, number>>, total: number, lookup: Lookup, onNode?: (n: number) => void): Promise<AutoTree> {
  const { min, group } = thresholds(total);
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
    if (ply >= MAX_PLY || seen.has(fen)) return;
    seen.add(fen);
    tree.weights.set(fen, weight);
    const mine = turnOf(fen) === color;
    const info = await lookup(fen, mine);
    onNode?.(seen.size);
    if (info.name) tree.names.set(fen, info.name);
    if (mine) {
      const uci = info.best ?? [...info.moves].sort((a, b) => b.games - a.games)[0]?.uci;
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

  await expand(START, 0, total, '');
  return tree;
}

export interface AutoGroup {
  id: string;
  name: string;
  weight: number;
  moves: RepMove[];
  variants: Variant[];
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
    // variantes: nomes novos por ordem de profundidade (BFS)
    const variants: Variant[] = [];
    const names = new Set(full ? [full] : []);
    const seen = new Set([r.toFen]);
    const queue = [r.toFen];
    for (let i = 0; i < queue.length; i++) {
      for (const e of graph.edges(queue[i])) {
        if (seen.has(e.toFen)) continue;
        seen.add(e.toFen);
        queue.push(e.toFen);
        const n = tree.names.get(e.toFen);
        if (!n || names.has(n)) continue;
        names.add(n);
        variants.push({ fen: e.toFen, name: family && n.startsWith(`${family}: `) ? n.slice(family.length + 2) : n, line: e.line });
      }
    }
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
    return {
      best: ev?.pvs[0]?.moves.split(' ')[0] || undefined,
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

/** Importa todas as partidas, monta os repertórios e depois analisa desvios/lacunas contra eles. */
export async function syncChessCom(username: string, lookup: Lookup, onProgress: (msg: string) => void): Promise<SyncSummary> {
  onProgress('A descarregar partidas…');
  const api = await fetchAllGames(username);
  const empty = { white: new RepGraph('white', []), black: new RepGraph('black', []) };
  const records = api.map((g) => analyzeGame(g, username, empty)).filter((r): r is ChessComGameRecord => !!r);
  onProgress(`${records.length} partidas. A analisar posições…`);
  const repertoires = await buildAutoRepertoires(records, lookup, (n) => onProgress(`${records.length} partidas. A analisar posições… ${n}`));
  const graphs = { white: await loadGraph('white'), black: await loadGraph('black') };
  return { ...(await importChessComGames(username, api, graphs)), repertoires };
}
