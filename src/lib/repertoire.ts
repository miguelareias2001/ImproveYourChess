import type { Color } from './fen';
import { START, turnOf } from './fen';
import { t } from './i18n';
import type { ParsedGame } from './pgn';
import type { RepMove } from './types';

export const moveKey = (repId: string, fen: string, uci: string) => `${repId}|${fen}|${uci}`;
export const cardKey = (fen: string, uci: string) => `${fen}|${uci}`;

/** Converte jogos PGN em arestas únicas (transposições partilham o nó FEN) — RF-03. */
export function gamesToMoves(games: ParsedGame[], repId: string, color: Color): RepMove[] {
  const byKey = new Map<string, RepMove>();
  for (const g of games) {
    for (const pm of g.moves) {
      const key = moveKey(repId, pm.fen, pm.uci);
      const prev = byKey.get(key);
      if (prev) {
        if (pm.comment && !prev.comment.includes(pm.comment)) prev.comment = [prev.comment, pm.comment].filter(Boolean).join(' | ');
        if (pm.weight !== undefined) prev.weight = Math.max(prev.weight ?? 0, pm.weight);
        for (const n of pm.nags) if (!prev.nags.includes(n)) prev.nags.push(n);
        prev.main = prev.main || pm.main;
        if (pm.ply < prev.ply) { prev.ply = pm.ply; prev.line = pm.line; }
        continue;
      }
      byKey.set(key, {
        key,
        repId,
        fen: pm.fen,
        uci: pm.uci,
        san: pm.san,
        toFen: pm.toFen,
        comment: pm.comment,
        nags: [...pm.nags],
        weight: pm.weight,
        main: pm.main,
        ply: pm.ply,
        line: pm.line,
        mine: turnOf(pm.fen) === color,
      });
    }
  }
  return [...byKey.values()];
}

/** Linha até à posição anterior ao último lance ("1. e4 e5 2. Nf3" -> "1. e4 e5"). */
export function lineBefore(line: string): string {
  return line.replace(/\s*(\d+\.(\.\.)?\s+)?\S+$/, '');
}

export interface Conflict {
  fen: string;
  line: string;
  moves: { san: string; uci: string; repIds: string[] }[];
}

/** Posições com mais de uma resposta própria distinta (RF-04). */
export function findConflicts(moves: RepMove[]): Conflict[] {
  const byFen = new Map<string, RepMove[]>();
  for (const m of moves) {
    if (!m.mine) continue;
    const arr = byFen.get(m.fen);
    if (arr) arr.push(m);
    else byFen.set(m.fen, [m]);
  }
  const out: Conflict[] = [];
  for (const [fen, arr] of byFen) {
    const byUci = new Map<string, { san: string; uci: string; repIds: string[] }>();
    for (const m of arr) {
      const e = byUci.get(m.uci);
      if (e) { if (!e.repIds.includes(m.repId)) e.repIds.push(m.repId); }
      else byUci.set(m.uci, { san: m.san, uci: m.uci, repIds: [m.repId] });
    }
    if (byUci.size > 1) {
      const shortest = arr.reduce((a, b) => (b.ply < a.ply ? b : a));
      const line = lineBefore(shortest.line);
      out.push({ fen, line, moves: [...byUci.values()] });
    }
  }
  return out.sort((a, b) => a.line.length - b.line.length);
}

/** Aresta agregada (vários repertórios da mesma cor podem ter o mesmo lance). */
export interface Edge {
  fen: string;
  uci: string;
  san: string;
  toFen: string;
  comment: string;
  nags: number[];
  weight: number; // peso PGN efetivo
  mine: boolean;
  repIds: string[];
  ply: number;
  line: string;
  level: number; // nível de teoria mais baixo dos lances juntados
}

/** Grafo de um lado (cor), indexado por FEN normalizada. */
export class RepGraph {
  readonly byFen = new Map<string, Edge[]>();
  readonly roots = new Set<string>();
  private rev?: Map<string, string[]>;

  constructor(readonly color: Color, moves: RepMove[], roots: string[] = [START]) {
    for (const r of roots) this.roots.add(r);
    for (const m of moves) {
      let arr = this.byFen.get(m.fen);
      if (!arr) { arr = []; this.byFen.set(m.fen, arr); }
      const e = arr.find((x) => x.uci === m.uci);
      const w = m.weight ?? (m.main ? 3 : 1);
      if (e) {
        if (!e.repIds.includes(m.repId)) e.repIds.push(m.repId);
        if (m.comment && !e.comment.includes(m.comment)) e.comment = [e.comment, m.comment].filter(Boolean).join(' | ');
        e.weight = Math.max(e.weight, w);
        for (const n of m.nags) if (!e.nags.includes(n)) e.nags.push(n);
        if (m.ply < e.ply) { e.ply = m.ply; e.line = m.line; }
        e.level = Math.min(e.level, m.level ?? 0);
      } else {
        arr.push({ fen: m.fen, uci: m.uci, san: m.san, toFen: m.toFen, comment: m.comment, nags: [...m.nags], weight: w, mine: m.mine, repIds: [m.repId], ply: m.ply, line: m.line, level: m.level ?? 0 });
      }
    }
  }

  edges(fen: string): Edge[] {
    return this.byFen.get(fen) ?? [];
  }

  myEdges(fen: string): Edge[] {
    return this.edges(fen).filter((e) => e.mine);
  }

  opponentEdges(fen: string): Edge[] {
    return this.edges(fen).filter((e) => !e.mine);
  }

  /** Posições com um lance que leva a `fen` (índice inverso, feito uma só vez). */
  parents(fen: string): string[] {
    if (!this.rev) {
      this.rev = new Map();
      for (const [from, edges] of this.byFen) for (const e of edges) {
        const a = this.rev.get(e.toFen);
        if (a) a.push(from);
        else this.rev.set(e.toFen, [from]);
      }
    }
    return this.rev.get(fen) ?? [];
  }

  /** Número de posições distintas (nós) no grafo. */
  get size(): number {
    const s = new Set<string>(this.roots);
    for (const [fen, arr] of this.byFen) { s.add(fen); for (const e of arr) s.add(e.toFen); }
    return s.size;
  }

  /** Caminho mais curto (BFS) desde uma raiz até `target`. Devolve arestas ou null. */
  pathTo(target: string, from?: string): Edge[] | null {
    const starts = from ? [from] : [...this.roots];
    const prev = new Map<string, Edge | null>();
    const queue: string[] = [];
    for (const s of starts) { prev.set(s, null); queue.push(s); }
    let head = 0;
    while (head < queue.length) {
      const fen = queue[head++];
      if (fen === target) {
        const path: Edge[] = [];
        let cur = prev.get(fen);
        while (cur) { path.unshift(cur); cur = prev.get(cur.fen) ?? null; }
        return path;
      }
      for (const e of this.edges(fen)) {
        if (!prev.has(e.toFen)) { prev.set(e.toFen, e); queue.push(e.toFen); }
      }
    }
    return null;
  }

  /** Todas as posições alcançáveis a partir de `from` (inclusive). */
  reachable(from: string): Set<string> {
    const seen = new Set<string>([from]);
    const stack = [from];
    while (stack.length) {
      const fen = stack.pop()!;
      for (const e of this.edges(fen)) if (!seen.has(e.toFen)) { seen.add(e.toFen); stack.push(e.toFen); }
    }
    return seen;
  }
}

const NAG_SYMBOL: Record<number, string> = { 1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!' };

function escapeComment(c: string) {
  return c.replace(/[{}]/g, '');
}

/**
 * Exporta um repertório (arestas de um repId) em PGN com variantes (RF-44).
 * Transposições: a subárvore é escrita só na primeira ocorrência.
 */
export function exportPgn(moves: RepMove[], headers: Record<string, string>, rootFen: string): string {
  const byFen = new Map<string, RepMove[]>();
  for (const m of moves) {
    const arr = byFen.get(m.fen);
    if (arr) arr.push(m);
    else byFen.set(m.fen, [m]);
  }
  for (const arr of byFen.values()) arr.sort((a, b) => Number(b.main) - Number(a.main) || (b.weight ?? 0) - (a.weight ?? 0) || a.ply - b.ply);
  const expanded = new Set<string>();
  const startPly = rootFen.split(' ')[1] === 'b' ? 1 : 0; // meio-lances antes da raiz

  const fmtMove = (m: RepMove, ply: number, forceNum: boolean) => {
    const abs = startPly + ply;
    const num = Math.ceil(abs / 2);
    const white = abs % 2 === 1;
    let s = white ? `${num}. ${m.san}` : forceNum ? `${num}... ${m.san}` : m.san;
    for (const n of m.nags) s += NAG_SYMBOL[n] ?? ` $${n}`;
    const extra = m.weight !== undefined ? ` [%w ${m.weight}]` : '';
    if (m.comment || extra) s += ` {${escapeComment(m.comment)}${extra}}`;
    return s;
  };

  const writeLine = (fen: string, ply: number, forceNum: boolean): string => {
    if (expanded.has(fen)) return '';
    expanded.add(fen);
    const arr = byFen.get(fen);
    if (!arr || !arr.length) return '';
    const [main, ...alts] = arr;
    const parts: string[] = [fmtMove(main, ply + 1, forceNum)];
    for (const alt of alts) {
      const sub = writeLine(alt.toFen, ply + 1, true);
      parts.push(`(${[fmtMove(alt, ply + 1, true), sub].filter(Boolean).join(' ')})`);
    }
    const cont = writeLine(main.toFen, ply + 1, alts.length > 0 || !!main.comment);
    if (cont) parts.push(cont);
    return parts.join(' ');
  };

  const hdr = { Event: t('repertoire.event'), Site: 'ImproveYourChess', Result: '*', ...headers } as Record<string, string>;
  if (rootFen !== START) { hdr.SetUp = '1'; hdr.FEN = `${rootFen} 0 1`; }
  const head = Object.entries(hdr).map(([k, v]) => `[${k} "${v.replace(/"/g, '\\"')}"]`).join('\n');
  const body = writeLine(rootFen, 0, false);
  return `${head}\n\n${body} *\n`;
}
