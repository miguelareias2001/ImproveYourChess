import { buildTree, namedVariants, type Lookup, type TreeOptions } from './autorep';
import { db } from './db';
import { applyMove, START, type Color } from './fen';
import { moveKey, RepGraph } from './repertoire';
import { addMove, getRepMoves, removeMoveSubtree, saveRepertoire } from './store';
import type { Repertoire } from './types';

/**
 * Catálogo de aberturas populares. Cada uma monta-se como os repertórios automáticos:
 * `prefix` forçado, depois os teus lances = `prefs` (se legais e bons) ou o melhor da cloud eval,
 * e as respostas do adversário = as mais jogadas no Explorer do Lichess.
 */
export interface CatalogEntry {
  id: string;
  name: string;
  color: Color;
  prefix: string[];
  prefs?: string[];
  show?: string[]; // lances para o tabuleiro de apresentação (por omissão, o `prefix`)
  blurb: string;
}

export const CATALOG: CatalogEntry[] = [
  { id: 'italian', name: 'Italiana', color: 'white', prefix: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], blurb: '1.e4 e5 2.Cf3 Cc6 3.Bc4 — desenvolvimento rápido e ataque a f7.' },
  { id: 'ruy-lopez', name: 'Espanhola (Ruy Lopez)', color: 'white', prefix: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], blurb: '1.e4 e5 2.Cf3 Cc6 3.Bb5 — a abertura clássica dos grandes mestres.' },
  { id: 'scotch', name: 'Escocesa', color: 'white', prefix: ['e4', 'e5', 'Nf3', 'Nc6', 'd4'], blurb: '1.e4 e5 2.Cf3 Cc6 3.d4 — abre o centro logo.' },
  { id: 'vienna', name: 'Vienense', color: 'white', prefix: ['e4', 'e5', 'Nc3'], blurb: '1.e4 e5 2.Cc3 — flexível, com ideias de f4.' },
  { id: 'alapin', name: 'Anti-Siciliana Alapin', color: 'white', prefix: ['e4', 'c5', 'c3'], blurb: '1.e4 c5 2.c3 — contra a Siciliana sem teoria pesada.' },
  { id: 'london', name: 'Sistema de Londres', color: 'white', prefix: ['d4'], prefs: ['Bf4', 'e3', 'Nf3', 'c3', 'Nbd2', 'Bd3'], show: ['d4', 'd5', 'Bf4'], blurb: '1.d4 e 2.Bf4 — o mesmo esquema contra quase tudo.' },
  { id: 'queens-gambit', name: 'Gambito de Dama', color: 'white', prefix: ['d4', 'd5', 'c4'], blurb: '1.d4 d5 2.c4 — pressão no centro, sólida e estratégica.' },
  { id: 'catalan', name: 'Catalã', color: 'white', prefix: ['d4', 'Nf6', 'c4', 'e6', 'g3'], blurb: '1.d4 Cf6 2.c4 e6 3.g3 — bispo em g2 a pressionar a diagonal longa.' },
  { id: 'english', name: 'Inglesa', color: 'white', prefix: ['c4'], blurb: '1.c4 — controla d5 pelo flanco.' },
  { id: 'sicilian', name: 'Siciliana', color: 'black', prefix: ['e4'], prefs: ['c5'], show: ['e4', 'c5'], blurb: '1.e4 c5 — a resposta mais combativa a 1.e4.' },
  { id: 'najdorf', name: 'Siciliana Najdorf', color: 'black', prefix: ['e4'], prefs: ['c5', 'd6', 'cxd4', 'Nf6', 'a6'], show: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'], blurb: '1.e4 c5 2.Cf3 d6 3.d4 cxd4 4.Cxd4 Cf6 5.Cc3 a6.' },
  { id: 'caro-kann', name: 'Caro-Kann', color: 'black', prefix: ['e4'], prefs: ['c6', 'd5'], show: ['e4', 'c6', 'd4', 'd5'], blurb: '1.e4 c6 2.d4 d5 — sólida e fiável.' },
  { id: 'french', name: 'Francesa', color: 'black', prefix: ['e4'], prefs: ['e6', 'd5'], show: ['e4', 'e6', 'd4', 'd5'], blurb: '1.e4 e6 2.d4 d5 — estrutura fechada, contra-ataque no centro.' },
  { id: 'scandinavian', name: 'Escandinava', color: 'black', prefix: ['e4', 'd5'], blurb: '1.e4 d5 — tira a teoria ao adversário desde o primeiro lance.' },
  { id: 'open-game', name: 'Jogo Aberto (1...e5)', color: 'black', prefix: ['e4', 'e5'], blurb: '1.e4 e5 — clássico, contra Italiana, Espanhola e companhia.' },
  { id: 'qgd', name: 'Gambito de Dama Recusado', color: 'black', prefix: ['d4', 'd5', 'c4', 'e6'], blurb: '1.d4 d5 2.c4 e6 — a defesa mais sólida ao Gambito de Dama.' },
  { id: 'slav', name: 'Eslava', color: 'black', prefix: ['d4', 'd5', 'c4', 'c6'], blurb: '1.d4 d5 2.c4 c6 — sólida, com o bispo de c8 livre.' },
  { id: 'kings-indian', name: 'Índia do Rei', color: 'black', prefix: ['d4'], prefs: ['Nf6', 'g6', 'Bg7', 'd6', 'O-O'], show: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7'], blurb: '1.d4 Cf6 2.c4 g6 — deixa as brancas o centro e ataca-o depois.' },
  { id: 'nimzo', name: 'Nimzo-Índia', color: 'black', prefix: ['d4'], prefs: ['Nf6', 'e6', 'Bb4', 'd5'], show: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'], blurb: '1.d4 Cf6 2.c4 e6 3.Cc3 Bb4 — luta pelo controlo de e4.' },
  { id: 'dutch', name: 'Holandesa', color: 'black', prefix: ['d4'], prefs: ['f5'], show: ['d4', 'f5'], blurb: '1.d4 f5 — desequilibrada, com jogo no flanco de rei.' },
];

/** Parâmetros da árvore de uma abertura do catálogo no nível `level`: cada nível vai 6 meios-lances mais fundo e aceita respostas com metade da frequência. */
export function catalogTreeOptions(entry: CatalogEntry, level: number, known?: Map<string, string>): TreeOptions {
  const min = Math.max(5, 40 / 2 ** level);
  return { prefix: entry.prefix, prefs: entry.prefs, known, min, group: min, maxPly: entry.prefix.length + 12 + 6 * level };
}

export const catalogRepId = (e: CatalogEntry) => `cat-${e.id}`;
export const catalogPreview = (e: CatalogEntry) => (e.show ?? e.prefix).reduce((f, san) => applyMove(f, san)?.toFen ?? f, START);

/** Monta e grava uma abertura do catálogo. Mantém o histórico dos cartões se já existir. */
export async function buildCatalogRepertoire(entry: CatalogEntry, lookup: Lookup, onNode?: (n: number) => void): Promise<Repertoire> {
  const total = 1000;
  const tree = await buildTree(entry.color, new Map(), total, lookup, onNode, catalogTreeOptions(entry, 0));
  const id = catalogRepId(entry);
  const moves = tree.moves.map((m) => ({ ...m, repId: id, key: moveKey(id, m.fen, m.uci) }));
  const graph = new RepGraph(entry.color, moves);
  const end = entry.prefix.reduce((f, san) => applyMove(f, san)?.toFen ?? f, START);
  const family = tree.names.get(end)?.split(':')[0];
  const prev = await (await db()).get('repertoires', id);
  const now = Date.now();
  const rep: Repertoire = { id, name: entry.name, color: entry.color, source: 'catalog', rootFen: START, createdAt: prev?.createdAt ?? now, updatedAt: now, variants: namedVariants(graph, end, tree.names, family) };
  await saveRepertoire(rep, moves);
  return rep;
}

/**
 * "Adotar o meu lance": troca o teu lance numa posição em cada repertório que o tinha.
 * Repertórios automáticos/do catálogo voltam a crescer a partir do lance novo (com `lookup`).
 */
export async function adoptMove(repIds: string[], fen: string, oldUci: string, newUci: string, lookup?: Lookup) {
  const d = await db();
  const m = applyMove(fen, newUci);
  if (!m) return;
  for (const id of repIds) {
    const rep = await d.get('repertoires', id);
    const old = (await getRepMoves(id)).find((x) => x.fen === fen && x.uci === oldUci);
    if (!rep || !old) continue;
    await removeMoveSubtree(id, fen, oldUci);
    const newLine = old.line.slice(0, old.line.length - old.san.length) + m.san;
    await addMove(rep, { fen, uci: m.uci, san: m.san, toFen: m.toFen, comment: '', nags: [], main: old.main, ply: old.ply, line: newLine });
    if (!lookup || (rep.source !== 'auto' && rep.source !== 'catalog')) continue;
    const tree = await buildTree(rep.color, new Map(), 1000, lookup, undefined, { min: 40, group: 40, maxPly: old.ply + 10, from: { fen: m.toFen, ply: old.ply, line: newLine } });
    const cur = await getRepMoves(id);
    const have = new Set(cur.map((x) => x.key));
    const extra = tree.moves.map((x) => ({ ...x, repId: id, key: moveKey(id, x.fen, x.uci) })).filter((x) => !have.has(x.key));
    await saveRepertoire({ ...rep, updatedAt: Date.now() }, [...cur, ...extra]);
  }
}
