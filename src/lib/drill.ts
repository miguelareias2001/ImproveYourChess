import type { Edge, RepGraph } from './repertoire';

/**
 * Motor de uma "linha" de drill (RF-10, RF-13).
 * A linha parte da raiz, segue o caminho até à posição-alvo e depois continua a explorar
 * enquanto houver cartões na fila mais abaixo. Lances do adversário são escolhidos com peso.
 */
export type Step =
  | { type: 'end' }
  | { type: 'auto'; edge: Edge } // lance jogado automaticamente (próprio, não em fila)
  | { type: 'quiz'; expected: Edge[] } // o utilizador tem de jogar
  | { type: 'opponent'; options: Edge[] }; // a app escolhe um lance do adversário

export interface LineCtx {
  path: Edge[]; // arestas ainda por percorrer até ao alvo
  queued: Set<string>; // FENs (vez do próprio) com cartão em fila
  canReach: Set<string>; // FENs a partir das quais se chega a uma FEN em fila
}

export function makeLine(graph: RepGraph, targetFen: string, queued: Set<string>, scopeRoot?: string): LineCtx | null {
  const path = graph.pathTo(targetFen, scopeRoot);
  if (!path) return null;
  return { path, queued, canReach: canReachSet(graph, queued) };
}

/** Conjunto de posições que alcançam alguma posição de `targets` (BFS inverso). */
export function canReachSet(graph: RepGraph, targets: Set<string>): Set<string> {
  const rev = new Map<string, string[]>();
  for (const [fen, edges] of graph.byFen) for (const e of edges) {
    const a = rev.get(e.toFen);
    if (a) a.push(fen);
    else rev.set(e.toFen, [fen]);
  }
  const seen = new Set<string>(targets);
  const stack = [...targets];
  while (stack.length) {
    const f = stack.pop()!;
    for (const p of rev.get(f) ?? []) if (!seen.has(p)) { seen.add(p); stack.push(p); }
  }
  return seen;
}

export function nextStep(graph: RepGraph, fen: string, ctx: LineCtx): Step {
  const onPath = ctx.path.length > 0 && ctx.path[0].fen === fen ? ctx.path[0] : null;
  if (ctx.path.length && !onPath) ctx.path = []; // saiu do caminho (p.ex. conflito com 2 respostas)
  const edges = graph.edges(fen);
  if (!edges.length) return { type: 'end' };
  const mine = edges[0].mine;
  if (mine) {
    if (ctx.queued.has(fen)) return { type: 'quiz', expected: edges };
    if (onPath) return { type: 'auto', edge: onPath };
    // exploração: só continua se houver fila mais abaixo
    const next = edges.find((e) => ctx.canReach.has(e.toFen));
    return next ? { type: 'auto', edge: next } : { type: 'end' };
  }
  if (onPath) return { type: 'opponent', options: [onPath] };
  const options = edges.filter((e) => ctx.canReach.has(e.toFen));
  return options.length ? { type: 'opponent', options } : { type: 'end' };
}

/** Avança o contexto depois de jogado `edge` na posição `fen`. */
export function advance(ctx: LineCtx, fen: string, edge: Edge) {
  if (ctx.path.length && ctx.path[0].fen === fen) {
    if (ctx.path[0].uci === edge.uci) ctx.path.shift();
    else ctx.path = [];
  }
}

/** Escolha aleatória ponderada (RF-13). */
export function weightedPick<T>(items: T[], weight: (t: T) => number, rnd = Math.random): T {
  const ws = items.map((i) => Math.max(0, weight(i)));
  const total = ws.reduce((a, b) => a + b, 0);
  if (total <= 0) return items[Math.floor(rnd() * items.length)];
  let r = rnd() * total;
  for (let i = 0; i < items.length; i++) {
    r -= ws[i];
    if (r < 0) return items[i];
  }
  return items[items.length - 1];
}
