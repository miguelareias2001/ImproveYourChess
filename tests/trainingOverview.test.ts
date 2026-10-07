import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { unwrap } from 'idb';
import { db } from '../src/lib/db';
import { activity, bestStreak, ratingSeries, streak, trainingWeeks } from '../src/lib/stats';
import { loadTrainingOverview, trainingOverview } from '../src/lib/trainingOverview';
import type { ChessComGameRecord, ReviewLogEntry } from '../src/lib/types';

const now = new Date('2026-10-07T12:00:00Z');
const logs: ReviewLogEntry[] = [
  { cardKey: 'a', ts: now.getTime() - 86_400_000, correct: true, wasNew: false },
  { cardKey: 'a', ts: now.getTime(), correct: false, wasNew: false, kind: 'mistake' },
  { cardKey: 'b', ts: now.getTime() + 30_000, correct: true, wasNew: false, kind: 'mistake' },
];
const games: ChessComGameRecord[] = [
  { url: 'test-game', endTime: now.getTime(), color: 'white', result: 'win', opening: 'Italian', lastBookLine: '', rating: 1200, timeClass: 'rapid' },
];

beforeEach(async () => {
  const d = await db();
  await Promise.all([d.clear('reviews'), d.clear('games')]);
});

it('preserves the activity, streak, minutes and rating shown on the profile', () => {
  const ratings = ratingSeries(games, now.getTime());
  const st = streak(logs, now);
  expect(trainingOverview(logs, games, now)).toEqual({
    days: activity(logs, 90, now), current: st.days, trainedToday: st.today,
    best: bestStreak(logs), training: trainingWeeks(logs, ratings[0].points, 12, now), ratings,
  });
  expect(trainingOverview([], [], now).training.every((w) => w.opening + w.mistake + w.play + w.puzzle === 0)).toBe(true);
});

it('loads profile training without reading opening moves, cards or mistakes', async () => {
  const d = await db();
  await Promise.all([...logs.map((l) => d.add('reviews', l)), ...games.map((g) => d.put('games', g))]);
  const reads = vi.spyOn(unwrap(d), 'transaction');
  try {
    const data = await loadTrainingOverview();
    expect(data.ratings[0].points[0].r).toBe(1200);
    expect(reads.mock.calls.flatMap(([stores]) => typeof stores === 'string' ? [stores] : [...stores]).sort()).toEqual(['games', 'reviews']);
  } finally { reads.mockRestore(); }
});
