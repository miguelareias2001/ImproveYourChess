import { db } from './db';
import { activity, bestStreak, ratingSeries, streak, trainingWeeks } from './stats';
import type { ChessComGameRecord, ReviewLogEntry } from './types';

/** Profile training cards need reviews and ratings, not opening trees or game analysis. */
export function trainingOverview(logs: ReviewLogEntry[], games: ChessComGameRecord[], now = new Date()) {
  const st = streak(logs, now);
  const ratings = ratingSeries(games, now.getTime());
  return {
    days: activity(logs, 90, now),
    current: st.days,
    trainedToday: st.today,
    best: bestStreak(logs),
    training: trainingWeeks(logs, ratings[0]?.points ?? [], 12, now),
    ratings,
  };
}

export type TrainingOverview = ReturnType<typeof trainingOverview>;

export async function loadTrainingOverview(): Promise<TrainingOverview> {
  const d = await db();
  const [logs, games] = await Promise.all([d.getAll('reviews'), d.getAll('games')]);
  return trainingOverview(logs, games);
}
