import { db } from './db';
import type { Color } from './fen';
import { parsePgn } from './pgn';
import { cardKey, findConflicts, gamesToMoves, moveKey, RepGraph, type Conflict } from './repertoire';
import { newSrsCard } from './srs';
import type { RepMove, Repertoire, SrsCard } from './types';

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export interface ImportResult {
  repertoire: Repertoire;
  moves: number;
  positions: number;
  newCards: number;
  keptCards: number;
  removedMoves: number;
  conflicts: Conflict[];
  errors: string[];
}

/**
 * Importa (ou reimporta) um PGN para um repertório (RF-01..05).
 * Os cartões têm chave (FEN, lance), independente do repertório: reimportar mantém o histórico
 * dos lances que não mudaram; lances removidos deixam de estar ativos mas o histórico fica guardado.
 */
export async function importPgn(opts: { text: string; name: string; color: Color; replaceId?: string }): Promise<ImportResult> {
  const games = parsePgn(opts.text);
  if (!games.length) throw new Error('Nenhum jogo PGN encontrado.');
  const errors = games.flatMap((g, i) => g.errors.map((e) => (games.length > 1 ? `Jogo ${i + 1}: ${e}` : e)));
  const d = await db();
  const now = Date.now();
  const id = opts.replaceId ?? uid();
  const existing = opts.replaceId ? await d.get('repertoires', opts.replaceId) : undefined;
  const rootFen = games[0].rootFen;
  const rep: Repertoire = {
    id,
    name: opts.name,
    color: opts.color,
    source: 'pgn',
    pgn: opts.text,
    rootFen,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const moves = gamesToMoves(games, id, opts.color);

  // conflitos: dentro do PGN e contra os outros repertórios da mesma cor
  const otherReps = (await d.getAll('repertoires')).filter((r) => r.color === opts.color && r.id !== id);
  const otherMoves: RepMove[] = [];
  for (const r of otherReps) otherMoves.push(...(await d.getAllFromIndex('moves', 'byRep', r.id)));
  const conflicts = findConflicts([...moves, ...otherMoves]).filter((c) => c.moves.some((m) => m.repIds.includes(id)));

  const tx = d.transaction(['repertoires', 'moves', 'cards'], 'readwrite');
  const mstore = tx.objectStore('moves');
  let removed = 0;
  if (opts.replaceId) {
    const newKeys = new Set(moves.map((m) => m.key));
    for (const k of await mstore.index('byRep').getAllKeys(id)) {
      if (!newKeys.has(k as string)) { await mstore.delete(k); removed++; }
    }
  }
  await tx.objectStore('repertoires').put(rep);
  let newCards = 0;
  let kept = 0;
  const cstore = tx.objectStore('cards');
  const pending: Promise<unknown>[] = [];
  for (const m of moves) pending.push(mstore.put(m));
  const mine = moves.filter((m) => m.mine);
  const existingCards = await Promise.all(mine.map((m) => cstore.getKey(cardKey(m.fen, m.uci))));
  mine.forEach((m, i) => {
    if (existingCards[i] === undefined) { pending.push(cstore.put(newSrsCard(m.fen, m.uci))); newCards++; }
    else kept++;
  });
  await Promise.all(pending);
  await tx.done;
  const positions = new RepGraph(opts.color, moves, [rootFen]).size;
  return { repertoire: rep, moves: moves.length, positions, newCards, keptCards: kept, removedMoves: removed, conflicts, errors };
}

export async function listRepertoires(): Promise<Repertoire[]> {
  return (await (await db()).getAll('repertoires')).sort((a, b) => a.name.localeCompare(b.name));
}

export async function deleteRepertoire(id: string) {
  const d = await db();
  const tx = d.transaction(['repertoires', 'moves'], 'readwrite');
  for (const k of await tx.objectStore('moves').index('byRep').getAllKeys(id)) await tx.objectStore('moves').delete(k);
  await tx.objectStore('repertoires').delete(id);
  await tx.done;
}

export async function createBuiltRepertoire(name: string, color: Color, rootFen: string): Promise<Repertoire> {
  const now = Date.now();
  const rep: Repertoire = { id: uid(), name, color, source: 'built', rootFen, createdAt: now, updatedAt: now };
  await (await db()).put('repertoires', rep);
  return rep;
}

/** Carrega o grafo de uma cor (opcionalmente só de um repertório). */
export async function loadGraph(color: Color, repId?: string): Promise<RepGraph> {
  const d = await db();
  const reps = (await d.getAll('repertoires')).filter((r) => r.color === color && (!repId || r.id === repId));
  const moves: RepMove[] = [];
  for (const r of reps) moves.push(...(await d.getAllFromIndex('moves', 'byRep', r.id)));
  return new RepGraph(color, moves, reps.length ? reps.map((r) => r.rootFen) : undefined);
}

/** Adiciona um lance a um repertório (RF-42, RF-06). Cria o cartão se for lance próprio. */
export async function addMove(rep: Repertoire, m: Omit<RepMove, 'key' | 'repId' | 'mine'>): Promise<{ conflict: boolean }> {
  const d = await db();
  const mine = (m.fen.split(' ')[1] === 'w') === (rep.color === 'white');
  const move: RepMove = { ...m, key: moveKey(rep.id, m.fen, m.uci), repId: rep.id, mine };
  let conflict = false;
  if (mine) {
    const same = await d.getAllFromIndex('moves', 'byFen', m.fen);
    const reps = new Map((await d.getAll('repertoires')).map((r) => [r.id, r]));
    conflict = same.some((x) => x.mine && x.uci !== m.uci && reps.get(x.repId)?.color === rep.color);
  }
  const tx = d.transaction(['moves', 'cards', 'repertoires'], 'readwrite');
  await tx.objectStore('moves').put(move);
  if (mine) {
    const k = cardKey(m.fen, m.uci);
    if ((await tx.objectStore('cards').getKey(k)) === undefined) await tx.objectStore('cards').put(newSrsCard(m.fen, m.uci));
  }
  await tx.objectStore('repertoires').put({ ...rep, updatedAt: Date.now() });
  await tx.done;
  return { conflict };
}

/** Remove um lance e tudo o que só é alcançável através dele nesse repertório (RF-06). */
export async function removeMoveSubtree(repId: string, fen: string, uci: string): Promise<number> {
  const d = await db();
  const all = await d.getAllFromIndex('moves', 'byRep', repId);
  const rep = await d.get('repertoires', repId);
  const target = all.find((m) => m.fen === fen && m.uci === uci);
  if (!target || !rep) return 0;
  const remaining = all.filter((m) => m !== target);
  const g = new RepGraph(rep.color, remaining, [rep.rootFen]);
  const alive = g.reachable(rep.rootFen);
  const toDelete = [target, ...remaining.filter((m) => !alive.has(m.fen))];
  const tx = d.transaction('moves', 'readwrite');
  await Promise.all(toDelete.map((m) => tx.store.delete(m.key)));
  await tx.done;
  return toDelete.length;
}

export async function allCards(): Promise<SrsCard[]> {
  return (await db()).getAll('cards');
}

export async function putCard(c: SrsCard) {
  await (await db()).put('cards', c);
}

export async function logReview(cardKey: string, correct: boolean, wasNew: boolean) {
  await (await db()).add('reviews', { cardKey, ts: Date.now(), correct, wasNew });
}

export function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export async function newIntroducedToday(): Promise<number> {
  const d = await db();
  const logs = await d.getAllFromIndex('reviews', 'byTs', IDBKeyRange.lowerBound(startOfToday()));
  return new Set(logs.filter((l) => l.wasNew).map((l) => l.cardKey)).size;
}
