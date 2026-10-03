import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import type { CacheEntry, ChessComGameRecord, Gap, Mistake, RepMove, Repertoire, ReviewLogEntry, Settings, SrsCard } from './types';
import { DEFAULT_SETTINGS } from './types';

interface ChessDB extends DBSchema {
  repertoires: { key: string; value: Repertoire };
  /** Lances de um repertório num só registo: gravar/ler 2000 lances = 1 operação (RNF-06). */
  repMoves: { key: string; value: { repId: string; moves: RepMove[] } };
  cards: { key: string; value: SrsCard };
  reviews: { key: number; value: ReviewLogEntry; indexes: { byTs: number } };
  gaps: { key: string; value: Gap };
  games: { key: string; value: ChessComGameRecord };
  cache: { key: string; value: CacheEntry<unknown> };
  kv: { key: string; value: unknown };
  mistake: { key: string; value: Mistake };
}

export const STORES = ['repertoires', 'repMoves', 'cards', 'reviews', 'gaps', 'games', 'cache', 'kv', 'mistake'] as const;
export type StoreName = (typeof STORES)[number];

let dbp: Promise<IDBPDatabase<ChessDB>> | null = null;

export function db(): Promise<IDBPDatabase<ChessDB>> {
  if (!dbp) {
    dbp = openDB<ChessDB>('improveyourchess', 3, {
      async upgrade(d, oldVersion, _newVersion, tx) {
        if (oldVersion < 1) {
          d.createObjectStore('repertoires', { keyPath: 'id' });
          d.createObjectStore('cards', { keyPath: 'key' });
          const rv = d.createObjectStore('reviews', { keyPath: 'id', autoIncrement: true });
          rv.createIndex('byTs', 'ts');
          d.createObjectStore('gaps', { keyPath: 'key' });
          d.createObjectStore('games', { keyPath: 'url' });
          d.createObjectStore('cache', { keyPath: 'key' });
          d.createObjectStore('kv');
        }
        if (oldVersion < 2) {
          const rm = d.createObjectStore('repMoves', { keyPath: 'repId' });
          // v1 guardava um registo por lance: agrupa por repertório
          const raw = d as unknown as IDBPDatabase;
          if (raw.objectStoreNames.contains('moves')) {
            const old = (await (tx as unknown as IDBPTransaction<unknown, string[], 'versionchange'>).objectStore('moves').getAll()) as RepMove[];
            for (const [repId, moves] of groupByRep(old)) await rm.put({ repId, moves });
            raw.deleteObjectStore('moves');
          }
        }
        if (oldVersion < 3) d.createObjectStore('mistake', { keyPath: 'key' });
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

export function groupByRep(moves: RepMove[]): Map<string, RepMove[]> {
  const m = new Map<string, RepMove[]>();
  for (const x of moves) {
    const a = m.get(x.repId);
    if (a) a.push(x);
    else m.set(x.repId, [x]);
  }
  return m;
}
