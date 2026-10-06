import pack from '../data/expedition.json';
import { applyMove, normalizeFen, posFromFen, turnOf } from './fen';
import { material } from './diagnose';
import type { EngineLine } from './uci';

export interface SafetyPosition {
  id: string;
  puzzleId?: string;
  fen: string;
  rating: number;
  kind: 'bait' | 'rescue' | 'quiet';
  proposal: string;
  refutation: string[];
  victim: string;
  loss: number;
  best: EngineLine;
  continuationFen: string;
  source: string;
}
/** Forecast tasks need an immediate, visible piece capture after the proposed move.
 * Later captures are useful for open defence, but their future square is not a fair selection target. */
export function immediateThreat(p: SafetyPosition): boolean {
  if (!p.proposal || !p.refutation[1]) return false;
  const proposed = applyMove(p.fen, p.proposal);
  if (!proposed) return false;
  const pos = posFromFen(proposed.toFen);
  const move = pos.moves({ verbose: true }).find((m) => m.lan === p.refutation[1]);
  return !!move?.captured && ['b','n','r','q'].includes(move.captured) && move.to === p.victim;
}
export const SAFETY_PACK = pack.positions as SafetyPosition[];
export type Path = 'watch' | 'shelter';
export type Task = 'forecast' | 'quiet' | 'review';
export interface Encounter {
  position: SafetyPosition;
  task: Task;
  boss: boolean;
  fresh: boolean;
  review?: { kind: 'mistake' | 'puzzle'; key: string; reps: number; movesLeft?: number };
  phase: 'diagnose' | 'forecast' | 'move' | 'continue' | 'feedback' | 'complete';
  fen: string;
  helped: boolean;
  failed: boolean;
  moves: string[];
  feedback?: { reason?: 'prediction' | 'move' | 'diagnosis'; ok: boolean; line: string[]; fen: string; loss: number };
  reviewGraded?: boolean;
  reviewRecorded?: boolean;
  proof?: boolean;
}
export interface Expedition {
  id: string;
  status: 'active' | 'won' | 'lost';
  lives: number;
  cursor: number;
  path?: Path;
  encounters: Encounter[];
  branches: Record<Path, Encounter[]>;
  target: number;
  personal?: { count: number; opening: string; date: number; played: string; fen: string };
}
export interface Campaign {
  version: 1;
  revision: number;
  updatedAt: number;
  seen: string[];
  attempts: number;
  wins: number;
  masteryAt?: number;
  run?: Expedition;
}
export const emptyCampaign = (): Campaign => ({ version: 1, revision: 0, updatedAt: 0, seen: [], attempts: 0, wins: 0 });
export const currentEncounter = (c: Campaign) => c.run?.encounters[c.run.cursor];
export const makeEncounter = (position: SafetyPosition, task: Task = 'forecast', boss = false, fresh = false): Encounter => ({
  position, task, boss, fresh, phase: task === 'forecast' ? 'forecast' : position.kind === 'quiet' && task === 'quiet' ? 'diagnose' : 'move', fen: normalizeFen(position.fen), helped: false, failed: false, moves: [],
});

/** Every position displayed during a solution is known, not only its starting board. */
export function linePositions(fen: string, line: string[]): string[] {
  const out = [normalizeFen(fen)];
  for (const uci of line) {
    const move = applyMove(out[out.length - 1], uci);
    if (!move) break;
    out.push(move.toFen);
  }
  return out;
}
export const positionFootprint = (p: SafetyPosition) => [...linePositions(p.fen, p.refutation), ...linePositions(p.fen, p.best.pv.slice(0, 4)), normalizeFen(p.continuationFen)];

export function choosePath(c: Campaign, path: Path): Campaign {
  const run = c.run;
  if (!run || run.status !== 'active' || run.cursor !== 2 || run.path) return c;
  const encounters = [...run.encounters];
  encounters.splice(2, 2, ...run.branches[path]);
  return reveal({ ...c, run: { ...run, path, encounters } });
}
export function reveal(c: Campaign): Campaign {
  const e = currentEncounter(c);
  if (!e || c.run?.status !== 'active' || (c.run.cursor === 2 && !c.run.path)) return c;
  const shown = c.run.cursor === 0 ? linePositions(e.fen, e.position.refutation) : [normalizeFen(e.fen)];
  return { ...c, seen: [...new Set([...c.seen, ...shown])] };
}
export function changeEncounter(c: Campaign, e: Encounter): Campaign {
  if (!c.run || c.run.status !== 'active') return c;
  const encounters = [...c.run.encounters];
  encounters[c.run.cursor] = e;
  const damage = !c.run.encounters[c.run.cursor].failed && e.failed ? 1 : 0;
  return { ...c, seen: e.feedback && !e.feedback.ok ? [...new Set([...c.seen, ...linePositions(e.feedback.fen, e.feedback.line)])] : c.seen, run: { ...c.run, encounters, lives: Math.max(0, c.run.lives - damage) } };
}
export function useHint(c: Campaign): Campaign {
  const e = currentEncounter(c);
  return e && c.run?.status === 'active' && e.phase !== 'complete' ? changeEncounter(c, { ...e, helped: true }) : c;
}
export function predict(c: Campaign, victim: string, loss: number): Campaign {
  const e = currentEncounter(c);
  if (!e || e.phase !== 'forecast') return c;
  const ok = victim === e.position.victim && loss === e.position.loss;
  const next = changeEncounter(c, { ...e, failed: e.failed || !ok, phase: ok ? 'move' : 'feedback', ...(!ok && { feedback: { reason: 'prediction', ok: false, line: e.position.refutation, fen: e.position.fen, loss: e.position.loss } }) });
  return next;
}
export function advance(c: Campaign): Campaign {
  const run = c.run, e = currentEncounter(c);
  if (!run || run.status !== 'active' || !e || e.phase !== 'complete') return c;
  if (run.lives <= 0) return { ...c, run: { ...run, status: 'lost' } };
  if (run.cursor < 7) return reveal({ ...c, run: { ...run, cursor: run.cursor + 1 } });
  const mastered = run.encounters.slice(6).every((x) => x.proof && x.boss && x.fresh && !x.helped && !x.failed && x.phase === 'complete');
  return { ...c, wins: c.wins + 1, ...(mastered && !c.masteryAt && { masteryAt: Date.now() }), run: { ...run, status: 'won' } };
}

export type SafetyEvaluate = (fen: string) => Promise<EngineLine[]>;
export interface SafetyVerdict { ok: boolean; best: EngineLine; reply: EngineLine; line: string[]; loss: number; toFen: string }
const score = async (fen: string, evaluate: SafetyEvaluate): Promise<EngineLine> => {
  const pos = posFromFen(fen);
  if (pos.isCheckmate()) return { cp: -10000, mate: -1, pv: [] };
  if (pos.isDraw()) return { cp: 0, pv: [] };
  const lines = await evaluate(fen);
  if (!lines[0]?.pv.length) throw new Error('No engine evidence');
  return lines[0];
};
/** Safety is preservation, not a demand to win: <=80cp loss, no new forced mate,
 * and at most one extra pawn lost compared with best defence, after a full reply/recapture.
 * Both played and best child positions receive the same search budget. */
export async function judgeSafety(fen: string, uci: string, evaluate: SafetyEvaluate): Promise<SafetyVerdict> {
  const played = applyMove(fen, uci);
  if (!played) throw new Error('Illegal move');
  const color = turnOf(fen);
  const root = await score(fen, evaluate);
  const bestMove = applyMove(fen, root.pv[0]);
  if (!bestMove) throw new Error('No legal engine move');
  const bestReply = await score(bestMove.toFen, evaluate);
  const reply = played.uci === bestMove.uci ? bestReply : await score(played.toFen, evaluate);
  const line = [uci, ...reply.pv.slice(0, 3)];
  const loss = lineLoss(fen, line, color);
  const bestLoss = lineLoss(fen, [bestMove.uci, ...bestReply.pv.slice(0, 3)], color);
  const noNewMate = (reply.mate ?? 0) <= 0 || (bestReply.mate ?? 0) > 0;
  return { ok: bestReply.cp - reply.cp >= -80 && noNewMate && loss <= Math.max(0, bestLoss) + 1,
    best: { ...root, cp: -bestReply.cp }, reply, line, loss, toFen: played.toFen };
}
export function lineLoss(fen: string, line: string[], color = turnOf(fen)): number {
  const fens = linePositions(fen, line);
  return material(fen, color) - material(fens[fens.length - 1], color);
}
