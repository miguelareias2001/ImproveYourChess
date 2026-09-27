import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { openDB } from 'idb';
import { db } from '../src/lib/db';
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
