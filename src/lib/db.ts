import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { CacheEntry, ChessComGameRecord, Gap, RepMove, Repertoire, ReviewLogEntry, Settings, SrsCard } from './types';
import { DEFAULT_SETTINGS } from './types';

interface ChessDB extends DBSchema {
  repertoires: { key: string; value: Repertoire };
  moves: { key: string; value: RepMove; indexes: { byRep: string; byFen: string } };
  cards: { key: string; value: SrsCard };
  reviews: { key: number; value: ReviewLogEntry; indexes: { byTs: number } };
  gaps: { key: string; value: Gap };
  games: { key: string; value: ChessComGameRecord };
  cache: { key: string; value: CacheEntry<unknown> };
  kv: { key: string; value: unknown };
}

export const STORES = ['repertoires', 'moves', 'cards', 'reviews', 'gaps', 'games', 'cache', 'kv'] as const;
export type StoreName = (typeof STORES)[number];

let dbp: Promise<IDBPDatabase<ChessDB>> | null = null;

export function db(): Promise<IDBPDatabase<ChessDB>> {
  if (!dbp) {
    dbp = openDB<ChessDB>('improveyourchess', 1, {
      upgrade(d) {
        d.createObjectStore('repertoires', { keyPath: 'id' });
        const mv = d.createObjectStore('moves', { keyPath: 'key' });
        mv.createIndex('byRep', 'repId');
        mv.createIndex('byFen', 'fen');
        d.createObjectStore('cards', { keyPath: 'key' });
        const rv = d.createObjectStore('reviews', { keyPath: 'id', autoIncrement: true });
        rv.createIndex('byTs', 'ts');
        d.createObjectStore('gaps', { keyPath: 'key' });
        d.createObjectStore('games', { keyPath: 'url' });
        d.createObjectStore('cache', { keyPath: 'key' });
        d.createObjectStore('kv');
      },
    });
  }
  return dbp;
}

/** Só para testes. */
export function resetDbHandle() {
  dbp = null;
}

export async function getSettings(): Promise<Settings> {
  const s = (await (await db()).get('kv', 'settings')) as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(s ?? {}) };
}

export async function saveSettings(s: Settings) {
  await (await db()).put('kv', s, 'settings');
}
