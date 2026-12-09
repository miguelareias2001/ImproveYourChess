import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { openDB } from 'idb';
import { db, resetDbHandle, STORES } from '../src/lib/db';
import { loadGraph } from '../src/lib/store';
import { gamesToMoves } from '../src/lib/repertoire';
import { parsePgn } from '../src/lib/pgn';
import { START } from '../src/lib/fen';

describe('migração IndexedDB v1 → v2', () => {
  it('agrupa os lances antigos por repertório', async () => {
    const v1 = await openDB('improveyourchess', 1, {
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
    await v1.put('repertoires', { id: 'r1', name: 'x', color: 'white', source: 'pgn', rootFen: START, createdAt: 0, updatedAt: 0 });
    for (const m of gamesToMoves(parsePgn('1. e4 e5 2. Nf3 *'), 'r1', 'white')) await v1.put('moves', m);
    v1.close();

    const d = await db();
    expect(d.objectStoreNames.contains('moves' as never)).toBe(false);
    expect((await d.get('repMoves', 'r1'))?.moves).toHaveLength(3);
    expect((await loadGraph('white')).myEdges(START).map((e) => e.san)).toEqual(['e4']);
  });
});

describe('migração IndexedDB v5 → v6', () => {
  it('apaga só os dados dos jogos retirados (store boss e as chaves nemesis, seen-positions, avenged)', async () => {
    globalThis.indexedDB = new IDBFactory();
    resetDbHandle();
    const v5 = await openDB('improveyourchess', 5, {
      upgrade(d) {
        d.createObjectStore('repertoires', { keyPath: 'id' });
        d.createObjectStore('repMoves', { keyPath: 'repId' });
        d.createObjectStore('cards', { keyPath: 'key' });
        d.createObjectStore('reviews', { keyPath: 'id', autoIncrement: true }).createIndex('byTs', 'ts');
        d.createObjectStore('gaps', { keyPath: 'key' });
        d.createObjectStore('games', { keyPath: 'url' });
        d.createObjectStore('cache', { keyPath: 'key' });
        d.createObjectStore('kv');
        d.createObjectStore('mistake', { keyPath: 'key' });
        d.createObjectStore('boss', { keyPath: 'key' });
        d.createObjectStore('puzzle', { keyPath: 'id' });
      },
    });
    const kept: Record<string, unknown[]> = {
      cards: [{ key: 'c1', fen: START, card: { reps: 3, due: new Date(5) } }],
      reviews: [{ id: 1, cardKey: 'c1', ts: 10, ok: true }],
      mistake: [{ key: 'm1', card: { reps: 1 } }],
      puzzle: [{ id: 'p1', ok: false, ts: 2 }],
    };
    for (const [s, rows] of Object.entries(kept)) for (const r of rows) await v5.put(s, r);
    await v5.put('boss', { key: 'tactic|', duel: [true], updatedAt: 1 });
    const kv: [string, unknown][] = [['settings', { newPerDay: 7 }], ['placement', { done: true }], ['gameStats', 'G'], ['tombstones', [['boss|tactic|', 1]]]];
    for (const [k, v] of kv) await v5.put('kv', v, k);
    for (const k of ['nemesis', 'seen-positions', 'avenged']) await v5.put('kv', { old: k }, k);
    v5.close();

    const d = await db();
    expect(d.version).toBe(6);
    expect(d.objectStoreNames.contains('boss' as never)).toBe(false);
    expect((await d.getAllKeys('kv')).sort()).toEqual(kv.map(([k]) => k).sort());
    for (const [k, v] of kv) expect(await d.get('kv', k)).toEqual(v);
    for (const [s, rows] of Object.entries(kept)) expect(await d.getAll(s as 'cards')).toEqual(rows);
  });

  it('uma instalação nova não cria o store boss', async () => {
    globalThis.indexedDB = new IDBFactory();
    resetDbHandle();
    const d = await db();
    expect([...d.objectStoreNames].sort()).toEqual([...STORES].sort());
  });
});
