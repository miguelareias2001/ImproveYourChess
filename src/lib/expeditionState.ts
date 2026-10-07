import { db } from './db';
import type { Campaign } from './expedition';

export const CAMPAIGN_KEY = 'nemesis';
export const emptyCampaign = (): Campaign => ({ version: 1, revision: 0, updatedAt: 0, seen: [], attempts: 0, wins: 0 });

/** Read campaign progress without loading the encounter bank or chess engine. */
export async function loadCampaign(): Promise<Campaign> {
  const saved = await (await db()).get('kv', CAMPAIGN_KEY) as Campaign | undefined;
  return saved?.version === 1 ? saved : emptyCampaign();
}

/** Merge durable achievements and novelty evidence. An in-progress run stays on its device. */
export function mergeCampaign(local: Campaign, remote: Campaign): Campaign {
  const seen = [...new Set([...local.seen, ...remote.seen])].sort();
  const masteryAt = local.masteryAt || remote.masteryAt ? Math.min(local.masteryAt ?? Infinity, remote.masteryAt ?? Infinity) : undefined;
  const attempts = Math.max(local.attempts, remote.attempts), wins = Math.max(local.wins, remote.wins);
  if (JSON.stringify([...local.seen].sort()) === JSON.stringify(seen) && masteryAt === local.masteryAt && attempts === local.attempts && wins === local.wins) return local;
  return { ...local, revision: Math.max(local.revision, remote.revision) + 1, updatedAt: Math.max(local.updatedAt, remote.updatedAt), seen, attempts, wins, ...(masteryAt && { masteryAt }) };
}
