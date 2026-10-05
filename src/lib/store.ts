import { afterDuel, bossBoard, newBoss, type Armour, type BossState } from './boss';
import { addTombstone, db } from './db';
import { DIAGNOSIS_V } from './diagnose';
import type { Color } from './fen';
import { t } from './i18n';
import { lastGame, type LastGame } from './lastGame';
import { inPattern, patternQueue, type Pattern, type PatternFilter } from './patterns';
import { parsePgn } from './pgn';
import { cardKey, findConflicts, gamesToMoves, moveKey, RepGraph, type Conflict } from './repertoire';
import type { Puzzle, Skill } from './puzzles';
import { isReady, mistakeQueue, newSrsCard, scheduler } from './srs';
import type { Mistake, PuzzleRecord, RepMove, Repertoire, ReviewLogEntry, SrsCard } from './types';
import { createEmptyCard, Rating } from 'ts-fsrs';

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
  ms: number; // duração total (RNF-06)
  parseMs: number;
}

/**
 * Importa (ou reimporta) um PGN para um repertório (RF-01..05).
 * Os cartões têm chave (FEN, lance), independente do repertório: reimportar mantém o histórico
 * dos lances que não mudaram; lances removidos deixam de estar ativos mas o histórico fica guardado.
 */
export async function getRepMoves(repId: string): Promise<RepMove[]> {
  return (await (await db()).get('repMoves', repId))?.moves ?? [];
}

export async function importPgn(opts: { text: string; name: string; color: Color; replaceId?: string }): Promise<ImportResult> {
  const t0 = performance.now();
  const games = parsePgn(opts.text);
  if (!games.length) throw new Error(t('store.noGames'));
  const errors = games.flatMap((g, i) => g.errors.map((e) => (games.length > 1 ? t('store.gameError', { i: i + 1, error: e }) : e)));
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
  const parseMs = performance.now() - t0;

  // conflitos: dentro do PGN e contra os outros repertórios da mesma cor
  const otherReps = (await d.getAll('repertoires')).filter((r) => r.color === opts.color && r.id !== id);
  const otherMoves: RepMove[] = [];
  for (const r of otherReps) otherMoves.push(...(await getRepMoves(r.id)));
  const conflicts = findConflicts([...moves, ...otherMoves]).filter((c) => c.moves.some((m) => m.repIds.includes(id)));

  const { newCards, keptCards: kept, removedMoves: removed } = await saveRepertoire(rep, moves);
  const positions = new RepGraph(opts.color, moves, [rootFen]).size;
  const ms = performance.now() - t0;
  return { repertoire: rep, moves: moves.length, positions, newCards, keptCards: kept, removedMoves: removed, conflicts, errors, ms: Math.round(ms), parseMs: Math.round(parseMs) };
}

/**
 * Grava um repertório e os seus lances; cria cartões para lances próprios ainda sem cartão.
 * Os cartões existentes (mesma FEN e lance) mantêm o histórico.
 */
export async function saveRepertoire(rep: Repertoire, moves: RepMove[]): Promise<{ newCards: number; keptCards: number; removedMoves: number }> {
  const tx = (await db()).transaction(['repertoires', 'repMoves', 'cards'], 'readwrite');
  const newKeys = new Set(moves.map((m) => m.key));
  const prev = (await tx.objectStore('repMoves').get(rep.id))?.moves ?? [];
  const removedMoves = prev.filter((m) => !newKeys.has(m.key)).length;
  const cstore = tx.objectStore('cards');
  const have = new Set((await cstore.getAllKeys()) as string[]);
  const pending: Promise<unknown>[] = [tx.objectStore('repertoires').put(rep), tx.objectStore('repMoves').put({ repId: rep.id, moves })];
  let newCards = 0;
  let keptCards = 0;
  for (const m of moves) {
    if (!m.mine) continue;
    const k = cardKey(m.fen, m.uci);
    if (have.has(k)) { keptCards++; continue; }
    have.add(k);
    pending.push(cstore.put(newSrsCard(m.fen, m.uci)));
    newCards++;
  }
  await Promise.all(pending);
  await tx.done;
  return { newCards, keptCards, removedMoves };
}

export async function listRepertoires(): Promise<Repertoire[]> {
  return (await (await db()).getAll('repertoires')).sort((a, b) => a.name.localeCompare(b.name));
}

export async function deleteRepertoire(id: string) {
  const d = await db();
  const tx = d.transaction(['repertoires', 'repMoves'], 'readwrite');
  await tx.objectStore('repMoves').delete(id);
  await tx.objectStore('repertoires').delete(id);
  await tx.done;
  await addTombstone('repertoires', id);
}

export async function ignoreGap(key: string) {
  await (await db()).delete('gaps', key);
  await addTombstone('gaps', key);
}

/** Grava os lances de um repertório e marca-o como alterado (a sincronização fica com a versão mais recente). */
async function putRepMoves(repId: string, moves: RepMove[]) {
  const d = await db();
  const tx = d.transaction(['repMoves', 'repertoires'], 'readwrite');
  const rep = await tx.objectStore('repertoires').get(repId);
  await tx.objectStore('repMoves').put({ repId, moves });
  if (rep) await tx.objectStore('repertoires').put({ ...rep, updatedAt: Date.now() });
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
  const moves = (await Promise.all(reps.map((r) => getRepMoves(r.id)))).flat();
  return new RepGraph(color, moves, reps.length ? reps.map((r) => r.rootFen) : undefined);
}

/** Adiciona um lance a um repertório (RF-42, RF-06). Cria o cartão se for lance próprio. */
export async function addMove(rep: Repertoire, m: Omit<RepMove, 'key' | 'repId' | 'mine'>): Promise<{ conflict: boolean }> {
  const d = await db();
  const mine = (m.fen.split(' ')[1] === 'w') === (rep.color === 'white');
  const move: RepMove = { ...m, key: moveKey(rep.id, m.fen, m.uci), repId: rep.id, mine };
  let conflict = false;
  if (mine) conflict = (await loadGraph(rep.color)).myEdges(m.fen).some((e) => e.uci !== m.uci);
  const tx = d.transaction(['repMoves', 'cards', 'repertoires'], 'readwrite');
  const cur = (await tx.objectStore('repMoves').get(rep.id))?.moves ?? [];
  const moves = [...cur.filter((x) => x.key !== move.key), move];
  await tx.objectStore('repMoves').put({ repId: rep.id, moves });
  if (mine) {
    const k = cardKey(m.fen, m.uci);
    if ((await tx.objectStore('cards').getKey(k)) === undefined) await tx.objectStore('cards').put(newSrsCard(m.fen, m.uci));
  }
  await tx.objectStore('repertoires').put({ ...rep, updatedAt: Date.now() });
  await tx.done;
  return { conflict };
}

/** Atualiza o comentário de um lance (RF-06). */
export async function setMoveComment(repId: string, fen: string, uci: string, comment: string) {
  const moves = await getRepMoves(repId);
  const k = moveKey(repId, fen, uci);
  await putRepMoves(repId, moves.map((m) => (m.key === k ? { ...m, comment } : m)));
}

/** Remove um lance e tudo o que só é alcançável através dele nesse repertório (RF-06). */
export async function removeMoveSubtree(repId: string, fen: string, uci: string): Promise<number> {
  const d = await db();
  const all = await getRepMoves(repId);
  const rep = await d.get('repertoires', repId);
  const target = all.find((m) => m.fen === fen && m.uci === uci);
  if (!target || !rep) return 0;
  const remaining = all.filter((m) => m !== target);
  const alive = new RepGraph(rep.color, remaining, [rep.rootFen]).reachable(rep.rootFen);
  const keep = remaining.filter((m) => alive.has(m.fen));
  await putRepMoves(repId, keep);
  return all.length - keep.length;
}

export async function allCards(): Promise<SrsCard[]> {
  return (await db()).getAll('cards');
}

export async function putCard(c: SrsCard) {
  await (await db()).put('cards', c);
}

export async function logReview(cardKey: string, correct: boolean, wasNew: boolean, kind?: ReviewLogEntry['kind']) {
  await (await db()).add('reviews', { cardKey, ts: Date.now(), correct, wasNew, ...(kind && { kind }) });
}

export function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Início do dia de `ts`, `back` dias para trás. */
function dayStart(ts: number, back = 0): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - back);
  return d.getTime();
}

/** O que `streak` precisa: os últimos 7 dias e a sequência de dias seguidos até hoje — sem ler o histórico todo. */
export async function streakLogs(now = new Date()): Promise<ReviewLogEntry[]> {
  const week = dayStart(now.getTime(), 6);
  let floor = dayStart(now.getTime(), 1); // a sequência continua se houver treino a partir deste dia
  const out: ReviewLogEntry[] = [];
  const index = (await db()).transaction('reviews').store.index('byTs');
  for (let c = await index.openCursor(null, 'prev'); c; c = await c.continue()) {
    const ts = c.value.ts;
    if (ts >= floor) floor = Math.min(floor, dayStart(ts, 1));
    else if (ts < week) break;
    out.push(c.value);
  }
  return out;
}

/** Cartões novos de hoje: das aberturas (sem `kind`) ou dos exercícios das partidas (`'mistake'`). */
export async function newIntroducedToday(kind?: ReviewLogEntry['kind']): Promise<number> {
  const d = await db();
  const logs = await d.getAllFromIndex('reviews', 'byTs', IDBKeyRange.lowerBound(startOfToday()));
  return new Set(logs.filter((l) => l.wasNew && l.kind === kind).map((l) => l.cardKey)).size;
}

/** Respostas de hoje aos exercícios das tuas partidas (a armadura dos chefes sai daqui). */
export async function mistakeLogsToday(): Promise<ReviewLogEntry[]> {
  const logs = await (await db()).getAllFromIndex('reviews', 'byTs', IDBKeyRange.lowerBound(startOfToday()));
  return logs.filter((l) => l.kind === 'mistake');
}

/** Exercícios das tuas partidas para hoje (no máximo `perDay` novos por dia). */
export async function mistakesToday(perDay: number, now = new Date()): Promise<Mistake[]> {
  const [all, newToday] = await Promise.all([allMistakes(), newIntroducedToday('mistake')]);
  return mistakeQueue(all, now, perDay - newToday);
}

export async function allMistakes(): Promise<Mistake[]> {
  return (await db()).getAll('mistake');
}

export async function anyMistakes(): Promise<boolean> {
  return (await (await db()).count('mistake')) > 0;
}

/** Partidas em que o diagnóstico já correu (para a tendência dos erros). */
export async function analysedGames(): Promise<{ url: string; endTime: number }[]> {
  return (await (await db()).getAll('games')).filter((g) => (g.analysed ?? 0) >= DIAGNOSIS_V).map(({ url, endTime }) => ({ url, endTime }));
}

/** A tua última partida para o Hoje (ver `lastGame`). */
export async function loadLastGame(now = Date.now()): Promise<LastGame | null> {
  const d = await db();
  const [games, mistakes] = await Promise.all([d.getAll('games'), allMistakes()]);
  return lastGame(games, mistakes, now);
}

/** Exercícios de um padrão (botão Treinar de "O que mais te custa pontos"); `readyOnly`: só os novos e vencidos (ataque a um chefe). */
export async function patternMistakes(p: PatternFilter, readyOnly = false, now = new Date()): Promise<Mistake[]> {
  const q = patternQueue(await allMistakes(), p, now);
  return readyOnly ? q.filter((m) => isReady(m, now)) : q;
}

/** Os chefes ativos com o que sabem de ti: o padrão (erros), as partidas em que os fizeste e a armadura de hoje. */
export async function activeBosses(now = new Date()): Promise<{ p: Pattern; games: number; armour: Armour }[]> {
  const [mistakes, games, states, logs] = await Promise.all([allMistakes(), analysedGames(), bossStates(), mistakeLogsToday()]);
  return bossBoard(mistakes, games, states, now, logs).active.map((r) => ({
    p: r.p,
    games: new Set(mistakes.filter((m) => inPattern(m, r.p)).map((m) => m.gameUrl)).size,
    armour: r.armour,
  }));
}

export async function bossStates(): Promise<Map<string, BossState>> {
  return new Map((await (await db()).getAll('boss')).map((b) => [b.key, b]));
}

export async function putBoss(b: BossState) {
  await (await db()).put('boss', b);
}

/** Grava o resultado de uma posição do duelo; devolve o estado novo. */
export async function recordDuel(key: string, won: boolean, positions: number): Promise<BossState> {
  const b = afterDuel((await (await db()).get('boss', key)) ?? newBoss(key), won, positions);
  await putBoss(b);
  return b;
}

export async function allPuzzles(): Promise<PuzzleRecord[]> {
  return (await db()).getAll('puzzle');
}

/**
 * Grava uma resposta a um problema. Primeira tentativa: fica o resultado (a ficha sai daqui) e, se falhaste, um cartão
 * para o rever. Revisão: só o cartão muda.
 */
export async function recordPuzzle(p: Puzzle, skill: Skill, ok: boolean, retention: number, placement = false): Promise<PuzzleRecord> {
  const d = await db();
  const prev = await d.get('puzzle', p.id);
  const now = new Date();
  const next = (card = createEmptyCard(now)) => scheduler(retention).next(card, now, ok ? Rating.Good : Rating.Again).card;
  const r: PuzzleRecord = prev
    ? { ...prev, card: prev.card && next(prev.card) }
    : { id: p.id, skill, rating: p.rating, ts: now.getTime(), ok, ...(placement && { placement }), ...(!ok && { card: next() }) };
  await d.put('puzzle', r);
  await logReview(`puzzle:${p.id}`, ok, !prev, 'puzzle');
  return r;
}

/** O resultado do teste de nível (a ficha começa aqui); undefined antes de o fazeres ou saltares. */
export async function getPlacement(): Promise<number | undefined> {
  return ((await (await db()).get('kv', 'placement')) as { rating: number } | undefined)?.rating;
}

export async function setPlacement(rating: number) {
  await (await db()).put('kv', { rating, ts: Date.now() }, 'placement');
}

/** Partidas que já vingaste (url). */
export async function avengedGames(): Promise<Set<string>> {
  return new Set(((await (await db()).get('kv', 'avenged')) ?? []) as string[]);
}

export async function markAvenged(url: string) {
  await (await db()).put('kv', [...(await avengedGames()), url], 'avenged');
}
