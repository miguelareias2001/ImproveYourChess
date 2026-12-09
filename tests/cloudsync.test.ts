import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { onRequest } from '../functions/api/sync/[id]';
import { autoCloudSync, cloudSync, getSyncState, joinSync, merge, newSyncCode, parseSyncCode, type Snapshot } from '../src/lib/cloudsync';
import { db, getSettings, resetDbHandle, saveSettings } from '../src/lib/db';
import { START } from '../src/lib/fen';
import { gradeCard } from '../src/lib/srs';
import { allCards, deleteRepertoire, importPgn, listRepertoires, logReview, putCard } from '../src/lib/store';

// servidor falso: guarda o último bloco enviado para cada id
const server = new Map<string, ArrayBuffer>();
let puts = 0;
vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
  const id = url.split('/').pop()!;
  if (init?.method === 'PUT') {
    puts++;
    server.set(id, await new Response(init.body).arrayBuffer());
    return new Response(null, { status: 204 });
  }
  const data = server.get(id);
  return data ? new Response(data) : new Response('not found', { status: 404 });
});
afterAll(() => vi.unstubAllGlobals());

/** Muda de aparelho: cada um tem a sua base de dados. */
const devices = new Map<string, IDBFactory>();
function device(name: string) {
  if (!devices.has(name)) devices.set(name, new IDBFactory());
  globalThis.indexedDB = devices.get(name)!;
  resetDbHandle();
}

const train = async (fen: string, correct = true) => {
  const c = (await allCards()).find((x) => x.fen === fen)!;
  await putCard(gradeCard(c, correct, 0.9));
  await logReview(c.key, correct, false);
};

describe('sincronização entre aparelhos', () => {
  it('código: gera, aceita com traços ou no link, recusa lixo', () => {
    const code = newSyncCode();
    expect(code).toMatch(/^[A-Z2-7]{26}$/);
    expect(parseSyncCode(code.match(/.{1,4}/g)!.join('-').toLowerCase())).toBe(code);
    expect(parseSyncCode(`https://x.pages.dev/#sync=${code}`)).toBe(code);
    expect(parseSyncCode('abc')).toBeNull();
  });

  it('dois aparelhos: o treino de cada um chega ao outro e nada se perde', async () => {
    device('pc');
    await importPgn({ text: '1. e4 e5 2. Nf3 *', name: 'Ruy', color: 'white' });
    await saveSettings({ ...(await getSettings()), onboarded: true, newPerDay: 14, lichessToken: 'lip_pc' });
    await train(START);
    const code = newSyncCode();
    await joinSync(code);
    // o servidor só tem dados cifrados
    const blob = new TextDecoder().decode([...server.values()][0]);
    expect(blob).not.toContain('Ruy');

    device('phone');
    await joinSync(code);
    expect((await listRepertoires()).map((r) => r.name)).toEqual(['Ruy']);
    expect((await allCards()).find((c) => c.fen === START)!.card.reps).toBe(1);
    const s = await getSettings();
    expect(s.newPerDay).toBe(14);
    expect(s.onboarded).toBe(true);
    expect(s.lichessToken).toBe(''); // o token do Lichess não sai do PC
    expect((await getSyncState())?.at).toBeTruthy();

    // treino no telemóvel e no PC ao mesmo tempo (cartões diferentes)
    const second = (await allCards()).find((c) => c.fen !== START)!.fen;
    await train(second);
    await cloudSync();
    device('pc');
    await train(START, false);
    await cloudSync();
    expect((await allCards()).find((c) => c.fen === second)!.card.reps).toBe(1);
    expect((await allCards()).find((c) => c.fen === START)!.card.reps).toBe(2);
    expect(await (await db()).count('reviews')).toBe(3);
    expect((await getSettings()).lichessToken).toBe('lip_pc');

    device('phone');
    await cloudSync();
    expect((await allCards()).find((c) => c.fen === START)!.card.reps).toBe(2);
    expect(await (await db()).count('reviews')).toBe(3);

    // sem nada de novo, não volta a enviar
    const before = puts;
    await cloudSync();
    expect(puts).toBe(before);

    // apagar um repertório num aparelho apaga-o no outro
    await deleteRepertoire((await listRepertoires())[0].id);
    await cloudSync();
    device('pc');
    await cloudSync();
    expect(await listRepertoires()).toEqual([]);
    expect(await (await db()).count('repMoves')).toBe(0);
  });

  it('ao sair só sincroniza se este aparelho gravou alguma coisa', async () => {
    device('tablet');
    vi.stubGlobal('navigator', { onLine: true });
    await importPgn({ text: '1. d4 d5 *', name: 'QG', color: 'white' });
    await joinSync(newSyncCode());
    expect(await autoCloudSync(0, true)).toBeNull();
    await train(START);
    expect(await autoCloudSync(0, true)).not.toBeNull();
    expect(await autoCloudSync(0, true)).toBeNull();
    expect(await autoCloudSync(0)).not.toBeNull(); // ao abrir e ao voltar: sempre (traz o dos outros aparelhos)
  });

  it('definições: fica a mudança mais recente, o resto é de cada aparelho', () => {
    const base = { v: 1, stores: { repertoires: [], repMoves: [], cards: [], reviews: [], gaps: [], games: [], mistake: [], boss: [], puzzle: [] } };
    const local: Snapshot = { ...base, kv: [['settings', { newPerDay: 10, onboarded: true, updatedAt: 200 }], ['gameStats', 'L']] };
    const remote: Snapshot = { ...base, kv: [['settings', { newPerDay: 20, onboarded: false, updatedAt: 100 }], ['gameStats', 'R'], ['other', 1]] };
    const kv = new Map(merge(local, remote).merged.kv);
    expect(kv.get('settings')).toMatchObject({ newPerDay: 10, onboarded: true });
    expect(kv.get('gameStats')).toBe('L');
    expect(kv.get('other')).toBe(1);
    const kv2 = new Map(merge(remote, local).merged.kv);
    expect(kv2.get('settings')).toMatchObject({ newPerDay: 10, onboarded: true });
  });

  it('chaves antigas (nemesis, seen-positions) passam como qualquer outra', () => {
    const base = { v: 1, stores: { repertoires: [], repMoves: [], cards: [], reviews: [], gaps: [], games: [], mistake: [], boss: [], puzzle: [] } };
    const local: Snapshot = { ...base, kv: [['nemesis', { version: 1, seen: ['a'] }], ['seen-positions', ['x']]] };
    const remote: Snapshot = { ...base, kv: [['nemesis', { version: 1, seen: ['b'] }], ['seen-positions', 'estragado']] };
    const kv = new Map(merge(local, remote).merged.kv);
    expect(kv.get('nemesis')).toEqual({ version: 1, seen: ['a'] });
    expect(kv.get('seen-positions')).toEqual(['x']);
  });

  it('store legado boss (chefes antigos): continua a juntar-se sem erros, fica o mais recente', () => {
    const empty = { repertoires: [], repMoves: [], cards: [], reviews: [], gaps: [], games: [], mistake: [], puzzle: [] };
    const local: Snapshot = { v: 1, kv: [], stores: { ...empty, boss: [{ key: 'tactic|', duel: [true], updatedAt: 200 }, { key: 'hanging|', duel: [], updatedAt: 50 }] } };
    const remote: Snapshot = { v: 1, kv: [], stores: { ...empty, boss: [{ key: 'tactic|', duel: [], updatedAt: 100 }, { key: 'hanging|', duel: [false], updatedAt: 90 }] } };
    const boss = new Map(merge(local, remote).merged.stores.boss.map((b) => [b.key, b]));
    expect(boss.get('tactic|')!.duel).toEqual([true]);
    expect(boss.get('hanging|')!.duel).toEqual([false]);
  });

  it('problemas: a primeira tentativa não muda; fica a revisão mais recente', () => {
    const empty = { repertoires: [], repMoves: [], cards: [], reviews: [], gaps: [], games: [], mistake: [], boss: [] };
    const card = (reps: number) => ({ last_review: new Date(reps * 1000), reps });
    const local: Snapshot = { v: 1, kv: [], stores: { ...empty, puzzle: [{ id: 'a', ok: true, ts: 1 }, { id: 'b', ok: false, ts: 1, card: card(2) }] } };
    const remote: Snapshot = { v: 1, kv: [], stores: { ...empty, puzzle: [{ id: 'a', ok: true, ts: 1 }, { id: 'b', ok: false, ts: 1, card: card(3) }] } };
    const p = new Map(merge(local, remote).merged.stores.puzzle.map((r) => [r.id, r]));
    expect(p.get('a')!.ok).toBe(true);
    expect(p.get('b')!.card.reps).toBe(3);
  });

  it('servidor: guarda e devolve o bloco, recusa ids inválidos e sem KV', async () => {
    const kv = new Map<string, ArrayBuffer>();
    const env = { SYNC: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: ArrayBuffer) => void kv.set(k, v) } };
    const id = 'a'.repeat(64);
    const req = (method: string, body?: BodyInit) => new Request('https://x/api/sync/' + id, { method, body });
    expect((await onRequest({ request: req('GET'), env, params: { id } })).status).toBe(404);
    expect((await onRequest({ request: req('PUT', new Uint8Array([1, 2, 3])), env, params: { id } })).status).toBe(204);
    const got = await onRequest({ request: req('GET'), env, params: { id } });
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect((await onRequest({ request: req('DELETE'), env, params: { id } })).status).toBe(405);
    expect((await onRequest({ request: req('GET'), env, params: { id: 'x' } })).status).toBe(400);
    expect((await onRequest({ request: req('GET'), env: {}, params: { id } })).status).toBe(503);
  });
});
