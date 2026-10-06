import { Rating } from 'ts-fsrs';
import { presentedPositions } from './positionHistory';
import { db } from './db';
import { normalizeFen, applyMove } from './fen';
import { SAFETY_PACK, immediateThreat, emptyCampaign, makeEncounter, linePositions, positionFootprint, reveal, currentEncounter, type Campaign, type Encounter, type SafetyPosition } from './expedition';
import { allCards, allMistakes, allPuzzles, getPlacement, mistakesToday } from './store';
import { isNew, isReady, scheduler } from './srs';
import { skillSheet, DEFAULT_START } from './skills';
import type { Pack } from './puzzles';
import type { Settings } from './types';

export const CAMPAIGN_KEY = 'nemesis';
export async function loadCampaign(): Promise<Campaign> {
  const saved = await (await db()).get('kv', CAMPAIGN_KEY) as Campaign | undefined;
  return saved?.version === 1 ? saved : emptyCampaign();
}
/** Run state and the optional due review commit together, so reloads cannot grade twice. */
export async function commitCampaign(prev: Campaign, next: Campaign, retention: number, grade?: boolean): Promise<Campaign> {
  const d = await db();
  const tx = d.transaction(['kv', 'mistake', 'puzzle', 'reviews'], 'readwrite');
  const stored = await tx.objectStore('kv').get(CAMPAIGN_KEY) as Campaign | undefined;
  if ((stored?.revision ?? 0) !== prev.revision) { tx.abort(); await tx.done.catch(() => undefined); throw new Error('Campaign changed'); }
  const e = currentEncounter(next);
  const original = currentEncounter(prev);
  if (grade !== undefined && e?.review && !original?.reviewGraded) {
    const now = new Date();
    const ok = grade && !e.helped && !e.failed;
    if (e.review.kind === 'mistake') {
      const m = await tx.objectStore('mistake').get(e.review.key);
      if (m && isReady(m, now) && m.card.reps === e.review.reps) {
        const card = scheduler(retention).next(m.card, now, ok ? Rating.Good : Rating.Again).card;
        await tx.objectStore('mistake').put({ ...m, card, errors: m.errors + +!ok });
        e.reviewRecorded = true;
        await tx.objectStore('reviews').add({ cardKey: m.key, ts: now.getTime(), correct: ok, wasNew: isNew(m), kind: 'mistake' });
      }
    } else {
      const p = await tx.objectStore('puzzle').get(e.review.key);
      if (p?.card && isReady({ card: p.card }, now) && p.card.reps === e.review.reps) {
        const card = scheduler(retention).next(p.card, now, ok ? Rating.Good : Rating.Again).card;
        await tx.objectStore('puzzle').put({ ...p, card });
        e.reviewRecorded = true;
        await tx.objectStore('reviews').add({ cardKey: `puzzle:${p.id}`, ts: now.getTime(), correct: ok, wasNew: false, kind: 'puzzle' });
      }
    }
    e.reviewGraded = true;
  }
  const saved = { ...next, revision: prev.revision + 1, updatedAt: Date.now() };
  await tx.objectStore('kv').put(saved, CAMPAIGN_KEY);
  await tx.done;
  return saved;
}

export async function knownPositions(pack: Pack | null): Promise<Set<string>> {
  const [c, mistakes, puzzles, cards, presented] = await Promise.all([loadCampaign(), allMistakes(), allPuzzles(), allCards(), presentedPositions()]);
  const seen = new Set([...c.seen, ...presented]);
  for (const m of mistakes) for (const f of [...linePositions(m.fen, [m.played, ...m.reply]), ...linePositions(m.fen, m.pv)]) seen.add(f);
  for (const card of cards) seen.add(normalizeFen(card.fen));
  const byId = new Map([...(pack?.values() ?? [])].flat().map((p) => [p.id, p]));
  for (const r of puzzles) {
    const p = byId.get(r.id);
    if (p) for (const f of linePositions(p.fen, p.moves)) seen.add(f);
    // The curated bank originates from the same puzzle pack: exclude even when it cannot be loaded.
    const curated = SAFETY_PACK.find((x) => x.puzzleId === r.id);
    if (curated) positionFootprint(curated).forEach((f) => seen.add(f));
  }
  return seen;
}

export function buildExpedition(c: Campaign, known: Set<string>, target: number, review?: Encounter): Campaign {
  const used = new Set<string>();
  const training = SAFETY_PACK.filter(immediateThreat).slice(0, 12);
  const pick = (kind: 'bait' | 'rescue') => {
    const p = training.filter((p) => p.kind === kind && !used.has(p.id)).sort((a,b) => Math.abs(a.rating - target) - Math.abs(b.rating - target))[0];
    if (!p) throw new Error('Missing training content');
    used.add(p.id); return p;
  };
  const intro = makeEncounter(pick('bait')); intro.helped = true;
  const memory = review ?? makeEncounter(pick('rescue'));
  const branches = {
    watch: [makeEncounter(pick('bait')), makeEncounter(pick('bait'))],
    shelter: [makeEncounter(pick('rescue')), makeEncounter(pick('rescue'))],
  };
  const quiet = makeEncounter(SAFETY_PACK.find((p) => p.kind === 'quiet')!, 'quiet');
  const prep = makeEncounter(pick('rescue'));
  const exclude = new Set(known);
  for (const e of [intro, memory, ...branches.watch, ...branches.shelter, quiet, prep]) positionFootprint(e.position).forEach((f) => exclude.add(f));
  const duel = (kind: 'bait' | 'rescue', task: 'forecast' | 'quiet') => {
    const candidates = SAFETY_PACK.filter((p) => p.kind === kind && !training.includes(p) && (task !== 'forecast' || immediateThreat(p)));
    const sorted = candidates.sort((a,b) => Math.abs(a.rating-target) - Math.abs(b.rating-target));
    const p = sorted.find((p) => positionFootprint(p).every((f) => !exclude.has(f))) ?? sorted.find((p) => !used.has(p.id))!;
    const fresh = positionFootprint(p).every((f) => !exclude.has(f));
    used.add(p.id); positionFootprint(p).forEach((f) => exclude.add(f));
    return makeEncounter(p, task, true, fresh);
  };
  return reveal({ ...c, attempts: c.attempts+1, run: { id: crypto.randomUUID(), status: 'active', lives: 3, cursor: 0, target, branches,
    encounters: [intro, memory, ...branches.watch, quiet, prep, duel('bait', 'forecast'), duel('rescue', 'quiet')] } });
}

export async function startExpedition(c: Campaign, settings: Settings, pack: Pack | null): Promise<Campaign> {
  const [known, due, records, placement, mistakes] = await Promise.all([knownPositions(pack), mistakesToday(settings.mistakesPerDay), allPuzzles(), getPlacement(), allMistakes()]);
  const target = skillSheet(records, placement ?? DEFAULT_START).get('safety')!.rating;
  let review: Encounter | undefined;
  const m = due.find((m) => m.category === 'hanging') ?? due[0];
  if (m) {
    const position: SafetyPosition = { id: m.key, fen: m.fen, rating: target, kind: 'quiet', proposal: '', victim: '', loss: 0, refutation: [m.played, ...m.reply.slice(0,3)], best: { cp: 0, pv: m.pv }, continuationFen: m.fen, source: m.gameUrl };
    review = { ...makeEncounter(position, 'review'), review: { kind: 'mistake', key: m.key, reps: m.card.reps } };
  } else if (pack) {
    const r = records.filter((r) => r.card && isReady({ card: r.card }, new Date())).sort((a,b) => +new Date(a.card!.due) - +new Date(b.card!.due))[0];
    const p = r && [...pack.values()].flat().find((p) => p.id === r.id);
    if (p) {
      const fen = applyMove(p.fen, p.moves[0])!.toFen;
      const position: SafetyPosition = { id: p.id, fen, rating: p.rating, kind: 'quiet', proposal: '', victim: '', loss: 0, refutation: [], best: { cp:0, pv: p.moves.slice(1) }, continuationFen: fen, source: `https://lichess.org/training/${p.id}` };
      review = { ...makeEncounter(position, 'review'), review: { kind: 'puzzle', key: r.id, reps: r.card!.reps, movesLeft: Math.floor(p.moves.length / 2) } };
    }
  }
  const hanging = mistakes.filter((m) => m.category === 'hanging').sort((a,b) => b.endTime-a.endTime);
  if (!review && hanging.length) {
    const m = hanging[0];
    const position: SafetyPosition = { id: m.key, fen: m.fen, rating: target, kind: 'quiet', proposal: '', victim: '', loss: 0, refutation: [m.played, ...m.reply.slice(0,3)], best: { cp: 0, pv: m.pv }, continuationFen: m.fen, source: m.gameUrl };
    review = makeEncounter(position, 'review');
  }
  const next = buildExpedition(c, known, target, review);
  if (hanging.length) next.run!.personal = { count: hanging.length, opening: hanging[0].opening, date: hanging[0].endTime, played: hanging[0].played, fen: hanging[0].fen };
  return commitCampaign(c, next, settings.desiredRetention);
}

/** Merge durable achievements and novelty evidence. An in-progress run stays on its device. */
export function mergeCampaign(local: Campaign, remote: Campaign): Campaign {
  const seen = [...new Set([...local.seen, ...remote.seen])].sort();
  const masteryAt = local.masteryAt || remote.masteryAt ? Math.min(local.masteryAt ?? Infinity,remote.masteryAt ?? Infinity) : undefined;
  const attempts = Math.max(local.attempts,remote.attempts), wins = Math.max(local.wins,remote.wins);
  if (JSON.stringify([...local.seen].sort()) === JSON.stringify(seen) && masteryAt === local.masteryAt && attempts === local.attempts && wins === local.wins) return local;
  return { ...local, revision: Math.max(local.revision,remote.revision) + 1, updatedAt: Math.max(local.updatedAt,remote.updatedAt), seen, attempts, wins, ...(masteryAt && { masteryAt }) };
}
