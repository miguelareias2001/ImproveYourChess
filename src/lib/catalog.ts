import { buildTree, namedVariants, type Lookup, type TreeOptions } from './autorep';
import { db } from './db';
import { applyMove, START } from './fen';
import { t, type Key } from './i18n';
import { moveKey, RepGraph } from './repertoire';
import { addMove, getRepMoves, removeMoveSubtree, saveRepertoire } from './store';
import type { Repertoire } from './types';
import type { CatalogEntry } from './catalogList';

export { CATALOG, type CatalogEntry } from './catalogList';

/** Parâmetros da árvore de uma abertura do catálogo no nível `level`: cada nível vai 6 meios-lances mais fundo e aceita respostas com metade da frequência. */
export function catalogTreeOptions(entry: CatalogEntry, level: number, known?: Map<string, string>): TreeOptions {
  const min = Math.max(5, 40 / 2 ** level);
  return { prefix: entry.prefix, prefs: entry.prefs, known, min, group: min, maxPly: entry.prefix.length + 12 + 6 * level };
}

export const catalogName = (e: CatalogEntry) => t(`catalog.${e.id}` as Key);
export const catalogBlurb = (e: CatalogEntry) => t(`catalog.${e.id}.blurb` as Key);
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
  const rep: Repertoire = { id, name: catalogName(entry), color: entry.color, source: 'catalog', rootFen: START, createdAt: prev?.createdAt ?? now, updatedAt: now, variants: namedVariants(graph, end, tree.names, family) };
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
