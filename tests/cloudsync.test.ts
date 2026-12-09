import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from '../functions/api/sync/[id]';
import { autoCloudSync, cloudSync, deleteSyncData, getSyncState, joinSync, merge, newSyncCode, parseSyncCode, type Snapshot } from '../src/lib/cloudsync';
import { db, getSettings, resetDbHandle, saveSettings } from '../src/lib/db';
import { START } from '../src/lib/fen';
import { gradeCard } from '../src/lib/srs';
import { allCards, deleteRepertoire, importPgn, listRepertoires, logReview, putCard } from '../src/lib/store';

// servidor falso: guarda o último bloco enviado para cada id
const server = new Map<string, ArrayBuffer>();
let puts = 0;
const putHeaders: Headers[] = [];
vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
  const id = url.split('/').pop()!;
  const data = server.get(id);
  if (data?.byteLength === 0) return new Response('deleted', { status: 410 });
  if (init?.method === 'PUT') {
    puts++;
    putHeaders.push(new Headers(init.headers));
    server.set(id, await new Response(init.body).arrayBuffer());
    return new Response(null, { status: 204 });
  }
  if (init?.method === 'DELETE') {
    server.set(id, new ArrayBuffer(0));
    return new Response(null, { status: 204 });
  }
  return data ? new Response(data) : new Response('not found', { status: 404 });
});
afterAll(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllEnvs());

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
    const base = { v: 1, stores: { repertoires: [], repMoves: [], cards: [], reviews: [], gaps: [], games: [], mistake: [], puzzle: [] } };
    const local: Snapshot = { ...base, kv: [['settings', { newPerDay: 10, onboarded: true, updatedAt: 200 }], ['gameStats', 'L']] };
    const remote: Snapshot = { ...base, kv: [['settings', { newPerDay: 20, onboarded: false, updatedAt: 100 }], ['gameStats', 'R'], ['other', 1]] };
    const kv = new Map(merge(local, remote).merged.kv);
    expect(kv.get('settings')).toMatchObject({ newPerDay: 10, onboarded: true });
    expect(kv.get('gameStats')).toBe('L');
    expect(kv.get('other')).toBe(1);
    const kv2 = new Map(merge(remote, local).merged.kv);
    expect(kv2.get('settings')).toMatchObject({ newPerDay: 10, onboarded: true });
  });

  it('um aparelho com a app antiga (store boss, chaves dos jogos retirados) não rebenta nem os traz de volta', () => {
    const base = { repertoires: [], repMoves: [], cards: [], reviews: [], gaps: [], games: [], mistake: [], puzzle: [] };
    const local: Snapshot = { v: 1, kv: [['settings', { newPerDay: 10, updatedAt: 1 }]], stores: { ...base, cards: [{ key: 'c1', card: { reps: 1 } }] } };
    const remote = {
      v: 1,
      kv: [['nemesis', { version: 1, seen: ['b'] }], ['seen-positions', ['x']], ['avenged', ['g1']], ['tombstones', [['boss|tactic|', 5]]], ['placement', { done: true }]],
      stores: { ...base, boss: [{ key: 'tactic|', duel: [true], updatedAt: 200 }] },
    } as unknown as Snapshot;
    const { merged, put, kvPut } = merge(local, remote);
    const kv = new Map(merged.kv);
    for (const k of ['nemesis', 'seen-positions', 'avenged']) expect(kv.has(k)).toBe(false);
    expect(kvPut.map(([k]) => k).sort()).toEqual(['placement', 'tombstones']);
    expect(kv.get('placement')).toEqual({ done: true });
    expect(merged.stores).not.toHaveProperty('boss');
    expect(put).not.toHaveProperty('boss');
    expect(merged.stores.cards).toHaveLength(1);
  });

  it('problemas: a primeira tentativa não muda; fica a revisão mais recente', () => {
    const empty = { repertoires: [], repMoves: [], cards: [], reviews: [], gaps: [], games: [], mistake: [] };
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
    expect((await onRequest({ request: req('POST'), env, params: { id } })).status).toBe(405);
    expect((await onRequest({ request: req('GET'), env, params: { id: 'x' } })).status).toBe(400);
    expect((await onRequest({ request: req('GET'), env: {}, params: { id } })).status).toBe(503);
  });

  it('experiência do Pro: a data mais antiga vence e não recomeça noutro aparelho', () => {
    const base = { v: 1, stores: { repertoires: [], repMoves: [], cards: [], reviews: [], gaps: [], games: [], mistake: [], puzzle: [] } };
    const local: Snapshot = { ...base, kv: [['trialStart', 500]] };
    const remote: Snapshot = { ...base, kv: [['trialStart', 300]] };
    expect(new Map(merge(local, remote).merged.kv).get('trialStart')).toBe(300);
    expect(new Map(merge({ ...base, kv: [] }, remote).kvPut).get('trialStart')).toBe(300);
    expect(new Map(merge(remote, local).merged.kv).get('trialStart')).toBe(300);
  });

  it('paywall ligado sem Pro: este aparelho só recebe; com Pro envia com a chave; a chave viaja nas definições', async () => {
    vi.stubEnv('VITE_CHECKOUT_URL', 'https://buy.polar.sh/x');
    device('pro-a');
    await importPgn({ text: '1. c4 *', name: 'Inglesa', color: 'white' });
    await saveSettings({ ...(await getSettings()), licenceKey: 'IYC-KEY-123456' });
    await (await db()).put('kv', { key: 'IYC-KEY-123456', pro: true, until: Date.now() + 86_400_000, checkedAt: Date.now() }, 'licence');
    const code = newSyncCode();
    const before = puts;
    await joinSync(code);
    expect(puts).toBe(before + 1);
    expect(putHeaders.at(-1)!.get('X-Licence-Key')).toBe('IYC-KEY-123456');

    device('trial-b'); // experiência: lê, não envia
    await importPgn({ text: '1. d4 *', name: 'Dama', color: 'white' });
    await joinSync(code);
    expect(puts).toBe(before + 1);
    expect((await listRepertoires()).map((r) => r.name).sort()).toEqual(['Dama', 'Inglesa']);
    expect((await getSettings()).licenceKey).toBe('IYC-KEY-123456'); // ativa-se sozinho quando validar
    expect(await (await db()).get('kv', 'licence')).toBeUndefined(); // a validação é de cada aparelho
  });

  it('apagar os dados do servidor desliga este aparelho e os outros na sincronização seguinte', async () => {
    device('del-a');
    await importPgn({ text: '1. e4 c5 *', name: 'Siciliana', color: 'white' });
    const code = newSyncCode();
    await joinSync(code);
    device('del-b');
    await joinSync(code);
    device('del-a');
    await deleteSyncData();
    expect(await getSyncState()).toBeNull();
    expect(await listRepertoires()).toHaveLength(1); // os dados deste aparelho ficam
    device('del-b');
    await expect(cloudSync()).rejects.toThrow('apagados');
    expect(await getSyncState()).toBeNull();
  });
});
