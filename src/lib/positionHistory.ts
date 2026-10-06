import { db } from './db';
import { normalizeFen } from './fen';

/** Presentation history is distinct from review results: seeing a board already makes it known. */
export const POSITION_HISTORY_KEY = 'seen-positions';
export async function rememberPosition(fen: string): Promise<void> {
  const key = normalizeFen(fen);
  const tx = (await db()).transaction('kv', 'readwrite');
  const seen = (await tx.store.get(POSITION_HISTORY_KEY) ?? []) as string[];
  if (!seen.includes(key)) await tx.store.put([...seen, key], POSITION_HISTORY_KEY);
  await tx.done;
}
export async function presentedPositions(): Promise<string[]> {
  return ((await (await db()).get('kv', POSITION_HISTORY_KEY)) ?? []) as string[];
}
