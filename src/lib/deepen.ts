import { buildTree, namedVariants, thresholds, type AutoTree, type Lookup } from './autorep';
import { CATALOG, catalogRepId, catalogTreeOptions } from './catalog';
import { loadGameStats } from './chesscom';
import { db } from './db';
import { applyMove, START } from './fen';
import { moveKey, RepGraph } from './repertoire';
import { getRepMoves, saveRepertoire } from './store';
import type { Repertoire } from './types';

/**
 * Teoria que cresce à medida que aprendes: quando o caminho de uma abertura automática ou do catálogo
 * está quase no fim, monta-se o nível seguinte (6 meios-lances mais fundo, respostas do adversário com metade
 * da frequência mínima) e juntam-se só os lances novos, marcados com o nível. Os teus lances já no repertório mantêm-se.
 */
export const MAX_LEVEL = 3;

const catalogEntry = (rep: Repertoire) => CATALOG.find((e) => catalogRepId(e) === rep.id);

export function canDeepen(rep: Repertoire): boolean {
  if ((rep.level ?? 0) >= MAX_LEVEL) return false;
  return rep.source === 'auto' || (rep.source === 'catalog' && !!catalogEntry(rep));
}

/** Monta o nível seguinte e grava-o. Devolve quantos lances teus novos entraram. */
export async function deepenRepertoire(rep: Repertoire, lookup: Lookup, onNode?: (n: number) => void): Promise<number> {
  const level = (rep.level ?? 0) + 1;
  const cur = await getRepMoves(rep.id);
  const known = new Map(cur.filter((m) => m.mine).map((m) => [m.fen, m.uci]));
  let tree: AutoTree;
  let root: string;
  const entry = catalogEntry(rep);
  if (entry) {
    tree = await buildTree(rep.color, new Map(), 1000, lookup, onNode, catalogTreeOptions(entry, level, known));
    root = entry.prefix.reduce((f, san) => applyMove(f, san)?.toFen ?? f, START);
  } else {
    // repertório automático: a partir da sua posição após 2 meios-lances, com as frequências das tuas partidas
    const top = cur.find((m) => m.ply === 2);
    if (!top) return 0;
    root = top.toFen;
    const weight = cur.find((m) => !m.mine && m.ply <= 2)?.weight ?? 1;
    const games = (await (await db()).getAll('games')).filter((g) => g.color === rep.color).length;
    const min = Math.max(thresholds(games).min / 2 ** level, weight * 0.005);
    tree = await buildTree(rep.color, (await loadGameStats()).opp, weight, lookup, onNode, { known, min, maxPly: 20 + 6 * level, from: { fen: root, ply: 2, line: top.line } });
  }
  // a montagem demora: o repertório pode ter sido editado ou apagado entretanto
  const now = await (await db()).get('repertoires', rep.id);
  if (!now) return 0;
  const latest = await getRepMoves(rep.id);
  const have = new Set(latest.map((m) => m.key));
  const extra = tree.moves.map((m) => ({ ...m, repId: rep.id, key: moveKey(rep.id, m.fen, m.uci), level })).filter((m) => !have.has(m.key) && have.add(m.key));
  const moves = [...latest, ...extra];
  const old = now.variants ?? [];
  const fresh = namedVariants(new RepGraph(rep.color, moves), root, tree.names, tree.names.get(root)?.split(':')[0])
    .filter((v) => !old.some((o) => o.fen === v.fen || o.name === v.name));
  await saveRepertoire({ ...now, level, updatedAt: Date.now(), variants: [...old, ...fresh] }, moves);
  return extra.filter((m) => m.mine).length;
}
