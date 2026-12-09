import { openDB, unwrap, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import type { CacheEntry, ChessComGameRecord, Gap, Mistake, PuzzleRecord, RepMove, Repertoire, ReviewLogEntry, Settings, SrsCard } from './types';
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
  puzzle: { key: string; value: PuzzleRecord };
}

export const STORES = ['repertoires', 'repMoves', 'cards', 'reviews', 'gaps', 'games', 'cache', 'kv', 'mistake', 'puzzle'] as const;
export type StoreName = (typeof STORES)[number];

/** Chaves `kv` dos jogos retirados (Némesis, desafios): apagadas na v6 e recusadas se vierem de um backup ou aparelho antigo. */
export const RETIRED_KV = ['nemesis', 'seen-positions', 'avenged'];

let dbp: Promise<IDBPDatabase<ChessDB>> | null = null;

export function db(): Promise<IDBPDatabase<ChessDB>> {
  if (!dbp) {
    dbp = openDB<ChessDB>('improveyourchess', 6, {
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
        // v4 criava o store `boss` (chefes), apagado na v6
        if (oldVersion < 5) d.createObjectStore('puzzle', { keyPath: 'id' });
        if (oldVersion < 6) {
          const raw = d as unknown as IDBPDatabase;
          if (raw.objectStoreNames.contains('boss')) raw.deleteObjectStore('boss');
          for (const k of RETIRED_KV) await tx.objectStore('kv').delete(k);
        }
      },
    }).then((d) => { countWrites(d); return d; });
  }
  return dbp;
}

let writes = 0;
const quietTx = new WeakSet<IDBTransaction>();
/** Gravações desta sessão (fora a cache e as `quiet`): a sincronização ao sair da app só corre se houver novas. */
export const writeCount = () => writes;
/** A transação não conta como gravação (a sincronização a gravar o que veio do servidor). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const quiet = (tx: IDBPTransaction<any, any, any>) => quietTx.add(unwrap(tx));

/** Conta cada transação de escrita que acaba: os atalhos do idb (`d.put`…) também passam por `transaction`. */
function countWrites(d: IDBPDatabase<ChessDB>) {
  const raw = unwrap(d);
  const open = raw.transaction.bind(raw);
  raw.transaction = (names, mode, opts) => {
    const tx = open(names, mode, opts);
    if (mode === 'readwrite') tx.addEventListener('complete', () => { if (!quietTx.has(tx) && [...tx.objectStoreNames].some((n) => n !== 'cache')) writes++; });
    return tx;
  };
}

/** Só para testes. */
export function resetDbHandle() {
  dbp = null;
}

export async function getSettings(): Promise<Settings> {
  const s = (await (await db()).get('kv', 'settings')) as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(s ?? {}) };
}

/** Definições iguais em todos os aparelhos (as outras são deste dispositivo). */
export function sharedSettings(s: Partial<Settings>): string {
  const { lichessToken: _t, chesscomSyncedAt: _c, updatedAt: _u, ...rest } = s;
  return JSON.stringify(Object.keys(rest).sort().map((k) => [k, rest[k as keyof typeof rest]]));
}

/** Grava as definições; `updatedAt` só avança quando muda uma definição partilhada (decide a sincronização). */
export async function saveSettings(s: Settings) {
  const d = await db();
  const prev = (await d.get('kv', 'settings')) as Partial<Settings> | undefined;
  const changed = sharedSettings({ ...DEFAULT_SETTINGS, ...prev }) !== sharedSettings(s);
  await d.put('kv', { ...s, updatedAt: changed ? Date.now() : prev?.updatedAt }, 'settings');
}

/** Lembra o que foi apagado, para a sincronização não o trazer de volta de outro aparelho. */
export async function addTombstone(store: 'repertoires' | 'gaps', key: string, now = Date.now()) {
  const d = await db();
  const list = ((await d.get('kv', 'tombstones')) ?? []) as [string, number][];
  await d.put('kv', [...list.filter(([k]) => k !== `${store}|${key}`), [`${store}|${key}`, now]], 'tombstones');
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
