import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createEmptyCard, State } from 'ts-fsrs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequest as licenceFn } from '../functions/api/licence';
import { onRequest as syncFn } from '../functions/api/sync/[id]';
import { exportBackup, importBackup } from '../src/lib/backup';
import { db, getSettings, resetDbHandle, saveSettings } from '../src/lib/db';
import { analysisLocked, checkLicence, currentPlan, diagnosisLimit, FREE_MISTAKES, isPro, onPlanChange, planFor, refreshLicence, startTrial, trainable, type LicenceCheck } from '../src/lib/licence';
import { insertMine, mineNow } from '../src/lib/feedInsert';
import { loadLastGame, mistakesToday } from '../src/lib/store';
import type { Mistake } from '../src/lib/types';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 9, 12);
const KEY = 'IYC-1C285B2D-6CE6-4BC7-B8BE';
const ORG = '00000000-0000-4000-8000-000000000000';

function fresh() {
  globalThis.indexedDB = new IDBFactory();
  resetDbHandle();
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('isPro / estado do plano', () => {
  const check = (x: Partial<LicenceCheck> = {}): LicenceCheck => ({ key: KEY, pro: true, until: NOW + 10 * DAY, checkedAt: NOW - DAY, ...x });

  it('paywall desligado: tudo como sempre', () => {
    expect(planFor({ paywall: false, key: '', now: NOW })).toEqual({ kind: 'off' });
    expect(planFor({ paywall: false, key: '', trialStart: NOW - 100 * DAY, now: NOW })).toEqual({ kind: 'off' });
  });

  it('experiência: antes da primeira análise, dentro e fora do prazo', () => {
    expect(planFor({ paywall: true, key: '', now: NOW })).toEqual({ kind: 'trial', daysLeft: 14, started: false });
    expect(planFor({ paywall: true, key: '', trialStart: NOW, now: NOW })).toEqual({ kind: 'trial', daysLeft: 14, started: true });
    expect(planFor({ paywall: true, key: '', trialStart: NOW - 13.5 * DAY, now: NOW })).toEqual({ kind: 'trial', daysLeft: 1, started: true });
    expect(planFor({ paywall: true, key: '', trialStart: NOW - 14 * DAY, now: NOW })).toEqual({ kind: 'free', key: 'none' });
  });

  it('chave válida: Pro, também depois da experiência e sem rede até `until`', () => {
    expect(planFor({ paywall: true, key: KEY, trialStart: NOW - 40 * DAY, check: check(), now: NOW })).toEqual({ kind: 'pro', until: NOW + 10 * DAY });
    expect(planFor({ paywall: true, key: ` ${KEY} `, check: check(), now: NOW }).kind).toBe('pro');
  });

  it('`until` expirado sem rede, chave revogada ou validação de outra chave: grátis', () => {
    const old = NOW - 40 * DAY;
    expect(planFor({ paywall: true, key: KEY, trialStart: old, check: check({ until: NOW - 1 }), now: NOW })).toEqual({ kind: 'free', key: 'lapsed' });
    expect(planFor({ paywall: true, key: KEY, trialStart: old, check: check({ pro: false, until: 0 }), now: NOW })).toEqual({ kind: 'free', key: 'lapsed' });
    // chave que ainda não se conseguiu confirmar (Polar em baixo): grátis, mas não se diz que deixou de estar ativa
    expect(planFor({ paywall: true, key: 'OUTRA-CHAVE-123', trialStart: old, check: check(), now: NOW })).toEqual({ kind: 'free', key: 'unconfirmed' });
    expect(planFor({ paywall: true, key: KEY, trialStart: old, now: NOW })).toEqual({ kind: 'free', key: 'unconfirmed' });
    // revogada durante a experiência: a experiência continua
    expect(planFor({ paywall: true, key: KEY, trialStart: NOW - DAY, check: check({ pro: false }), now: NOW }).kind).toBe('trial');
  });

  it('currentPlan/isPro leem o kv; sem VITE_CHECKOUT_URL é sempre Pro', async () => {
    fresh();
    await (await db()).put('kv', NOW - 30 * DAY, 'trialStart');
    expect(await isPro(NOW)).toBe(true);
    vi.stubEnv('VITE_CHECKOUT_URL', 'https://buy.polar.sh/x');
    expect(await currentPlan(NOW)).toEqual({ kind: 'free', key: 'none' });
    await saveSettings({ ...(await getSettings()), licenceKey: KEY });
    await (await db()).put('kv', check(), 'licence');
    expect(await currentPlan(NOW)).toEqual({ kind: 'pro', until: NOW + 10 * DAY });
  });

  it('a experiência começa na primeira análise e não recomeça', async () => {
    fresh();
    await startTrial(NOW);
    expect(await (await db()).get('kv', 'trialStart')).toBeUndefined(); // paywall desligado: nada muda
    vi.stubEnv('VITE_CHECKOUT_URL', 'https://buy.polar.sh/x');
    await startTrial(NOW);
    await startTrial(NOW + 5 * DAY);
    expect(await (await db()).get('kv', 'trialStart')).toBe(NOW);
  });
});

describe('limites do plano grátis', () => {
  const mk = (key: string, loss: number, reps = 0): Mistake => ({
    key, fen: '8/8/8/8/8/8/8/8 w - -', played: 'a1a2', best: ['a1a3'], pv: [], reply: [], category: 'tactic', loss,
    gameUrl: key.split('|')[0], ply: 20, endTime: NOW - DAY, opening: 'Italiana', color: 'white',
    card: { ...createEmptyCard(new Date(NOW - 2 * DAY)), reps, state: reps ? State.Review : State.New, due: new Date(NOW - DAY) }, errors: 0,
  });

  it('o Hoje diz quando o limite trava a análise da partida mais recente', () => {
    const g = (i: number, analysed?: number) => ({ url: `g${i}`, endTime: i, moves: ['e2e4'], analysed }) as never;
    const twenty = Array.from({ length: 20 }, (_, i) => g(i, 99));
    expect(analysisLocked([...twenty, g(100)], false)).toBe(true);
    expect(analysisLocked([...twenty, g(100)], true)).toBe(false);
    expect(analysisLocked([...twenty.slice(1), g(100)], false)).toBe(false); // ainda cabe: vai ser analisada
    expect(analysisLocked([...twenty, g(100, 99)], false)).toBe(false);
  });

  it('diagnóstico: todas com Pro, até 20 analisadas no total no grátis', () => {
    expect(diagnosisLimit(100, 500, true)).toBe(100);
    expect(diagnosisLimit(100, 0, false)).toBe(20);
    expect(diagnosisLimit(100, 15, false)).toBe(5);
    expect(diagnosisLimit(100, 120, false)).toBe(0);
  });

  it('exercícios: os começados continuam, novos só até 10 começados', () => {
    const started = Array.from({ length: 7 }, (_, i) => mk(`s|${i}`, 0.3, 2));
    const fresh = Array.from({ length: 8 }, (_, i) => mk(`n|${i}`, i / 10));
    expect(trainable([...started, ...fresh], true)).toHaveLength(15);
    const free = trainable([...started, ...fresh], false);
    expect(free).toHaveLength(FREE_MISTAKES);
    expect(free.filter((m) => m.card.reps === 0).map((m) => m.key)).toEqual(['n|7', 'n|6', 'n|5']); // os que mais custaram
    // perder o Pro com 30 começados: os 30 continuam a voltar, nenhum novo
    const many = Array.from({ length: 30 }, (_, i) => mk(`m|${i}`, 0.3, 1));
    expect(trainable([...many, ...fresh], false)).toHaveLength(30);
  });

  it('o Hoje no plano grátis só traz exercícios permitidos', async () => {
    fresh();
    vi.stubEnv('VITE_CHECKOUT_URL', 'https://buy.polar.sh/x');
    const d = await db();
    await d.put('kv', Date.now() - 30 * DAY, 'trialStart');
    for (let i = 0; i < 12; i++) await d.put('mistake', { ...mk(`g|${i}`, 0.5, 0), endTime: Date.now() - DAY });
    await d.put('games', { url: 'g', endTime: Date.now() - DAY, moves: 'e4', analysed: 99 } as never);
    expect(await mistakesToday(100)).toHaveLength(FREE_MISTAKES);
    expect((await loadLastGame())!.todo).toHaveLength(FREE_MISTAKES);
    await d.put('kv', Date.now(), 'trialStart'); // na experiência: todos
    expect(await mistakesToday(100)).toHaveLength(12);
  });

  it('exercícios inseridos numa ronda a meio respeitam o limite de 10 começados', async () => {
    fresh();
    vi.stubEnv('VITE_CHECKOUT_URL', 'https://buy.polar.sh/x');
    const d = await db();
    await d.put('kv', Date.now() - 30 * DAY, 'trialStart');
    for (let i = 0; i < 9; i++) await d.put('mistake', { ...mk(`old|${i}`, 0.5, 2), endTime: Date.now() - 10 * DAY });
    for (let i = 0; i < 5; i++) await d.put('mistake', { ...mk(`g|${i}`, 0.5 + i / 100, 0), endTime: Date.now() - DAY });
    await d.put('games', { url: 'g', endTime: Date.now() - DAY, moves: 'e4', analysed: 99 } as never);
    const [last, today] = await Promise.all([loadLastGame(), mistakesToday(100)]);
    const mine = mineNow(last?.todo ?? [], today, new Set());
    const fresh_ = mine.filter((m) => m.card.reps === 0);
    expect(fresh_).toHaveLength(1); // 9 começados: só cabe mais 1 novo
    const items = insertMine([{ kind: 'line' } as never, { kind: 'line' } as never], 0, fresh_)!;
    expect(items.filter((x) => x.kind === 'mistake')).toHaveLength(1);
  });
});

describe('validação da chave na app', () => {
  beforeEach(() => {
    fresh();
    vi.stubEnv('VITE_CHECKOUT_URL', 'https://buy.polar.sh/x');
    vi.stubGlobal('navigator', { onLine: true });
  });
  const api = (body: unknown, status = 200) => vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

  it('guarda o resultado e avisa os ecrãs', async () => {
    const seen = vi.fn();
    const off = onPlanChange(seen);
    const f = api({ pro: true, until: NOW + 30 * DAY });
    expect(await checkLicence(` ${KEY} `, NOW, f)).toEqual({ key: KEY, pro: true, until: NOW + 30 * DAY, checkedAt: NOW });
    expect(JSON.parse(String(f.mock.calls[0][1]!.body))).toEqual({ key: KEY });
    expect(seen).toHaveBeenCalled();
    off();
  });

  it('servidor em baixo ou sem a Function: erro, o estado guardado fica', async () => {
    await saveSettings({ ...(await getSettings()), licenceKey: KEY });
    await (await db()).put('kv', NOW - 30 * DAY, 'trialStart');
    await checkLicence(KEY, NOW, api({ pro: true, until: NOW + 30 * DAY }));
    for (const f of [api({ error: 'x' }, 502), api({ error: 'x' }, 503), vi.fn(async () => { throw new TypeError('Failed to fetch'); })]) {
      await refreshLicence(NOW + 2 * DAY, f as typeof fetch);
      expect(await currentPlan(NOW + 2 * DAY)).toEqual({ kind: 'pro', until: NOW + 30 * DAY }); // um Pro validado não desce
    }
    await expect(checkLicence(KEY, NOW + DAY, api({ error: 'x' }, 502))).rejects.toThrow('502');
    await expect(checkLicence(KEY, NOW + DAY, vi.fn(async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } })))).rejects.toThrow();
    expect(((await (await db()).get('kv', 'licence')) as LicenceCheck).pro).toBe(true);
  });

  it('revalida no máximo uma vez por dia, só com rede e com chave', async () => {
    const f = api({ pro: true, until: NOW + 30 * DAY });
    await refreshLicence(NOW, f);
    expect(f).not.toHaveBeenCalled(); // sem chave
    await saveSettings({ ...(await getSettings()), licenceKey: KEY }); // p. ex. chegou pela sincronização
    await refreshLicence(NOW, f);
    await refreshLicence(NOW + DAY / 2, f);
    expect(f).toHaveBeenCalledTimes(1);
    vi.stubGlobal('navigator', { onLine: false });
    await refreshLicence(NOW + 2 * DAY, f);
    expect(f).toHaveBeenCalledTimes(1);
    vi.stubGlobal('navigator', { onLine: true });
    const revoked = api({ pro: false, until: 0 });
    await refreshLicence(NOW + 2 * DAY, revoked);
    expect(revoked).toHaveBeenCalledTimes(1);
    await (await db()).put('kv', NOW - 30 * DAY, 'trialStart');
    expect(await currentPlan(NOW + 2 * DAY)).toEqual({ kind: 'free', key: 'lapsed' });
  });
});

// ---- Functions, com a Polar simulada

/** Cache API mínima (a do Cloudflare é `caches.default`). */
function fakeCache() {
  const m = new Map<string, Response>();
  vi.stubGlobal('caches', { default: { match: async (r: Request) => m.get(r.url)?.clone(), put: async (r: Request, res: Response) => void m.set(r.url, res), delete: async (r: Request) => m.delete(r.url) } });
  return m;
}

function polar(reply: (body: { key: string; organization_id: string }) => Response) {
  const f = vi.fn(async (_url: string, init?: RequestInit) => reply(JSON.parse(String(init!.body))));
  vi.stubGlobal('fetch', f);
  return f;
}
const granted = (x: object = {}) => new Response(JSON.stringify({ status: 'granted', expires_at: null, ...x }), { status: 200 });
const post = (body: string, headers: Record<string, string> = {}) => new Request('https://x/api/licence', { method: 'POST', body, headers });
const env = { POLAR_ORG_ID: ORG };

describe('Function api/licence', () => {
  it('sem POLAR_ORG_ID: 503 claro; só POST; entrada validada e limitada', async () => {
    expect((await licenceFn({ request: post(JSON.stringify({ key: KEY })), env: {} })).status).toBe(503);
    expect((await licenceFn({ request: new Request('https://x/api/licence'), env })).status).toBe(405);
    expect((await licenceFn({ request: post('x'.repeat(2000)), env })).status).toBe(413);
    expect((await licenceFn({ request: post('{nope'), env })).status).toBe(400);
    expect((await licenceFn({ request: post(JSON.stringify({ key: 'a b<script>' })), env })).status).toBe(400);
    expect((await licenceFn({ request: post(JSON.stringify({ key: 42 })), env })).status).toBe(400);
  });

  it('chave ativa: pro e until = validação + 30 dias; pede à Polar com o organization_id', async () => {
    fakeCache();
    const f = polar((b) => (b.key === KEY && b.organization_id === ORG ? granted() : new Response('{}', { status: 404 })));
    const t0 = Date.now();
    const r = await (await licenceFn({ request: post(JSON.stringify({ key: KEY })), env })).json();
    expect(r.pro).toBe(true);
    expect(r.until).toBeGreaterThanOrEqual(t0 + 30 * DAY);
    expect(f.mock.calls[0][0]).toBe('https://api.polar.sh/v1/customer-portal/license-keys/validate');
  });

  it('revogada, inexistente ou expirada: pro false; Polar em baixo: 502', async () => {
    fakeCache();
    polar(() => new Response(JSON.stringify({ status: 'revoked' }), { status: 200 }));
    expect(await (await licenceFn({ request: post(JSON.stringify({ key: 'REVOKED-KEY-1' })), env })).json()).toEqual({ pro: false, until: 0 });
    polar(() => new Response('{"error":"ResourceNotFound"}', { status: 404 }));
    expect((await (await licenceFn({ request: post(JSON.stringify({ key: 'MISSING-KEY-1' })), env })).json()).pro).toBe(false);
    polar(() => granted({ expires_at: '2020-01-01T00:00:00Z' }));
    expect((await (await licenceFn({ request: post(JSON.stringify({ key: 'EXPIRED-KEY-1' })), env })).json()).pro).toBe(false);
    const f422 = polar(() => new Response('{"detail":[]}', { status: 422 })); // quase sempre POLAR_ORG_ID errado
    expect((await licenceFn({ request: post(JSON.stringify({ key: 'ORG-WRONG-01' })), env })).status).toBe(502);
    expect((await licenceFn({ request: post(JSON.stringify({ key: 'ORG-WRONG-01' })), env })).status).toBe(502);
    expect(f422).toHaveBeenCalledTimes(2); // não fica em cache
    polar(() => new Response('oops', { status: 500 }));
    expect((await licenceFn({ request: post(JSON.stringify({ key: 'DOWN-KEY-001' })), env })).status).toBe(502);
    polar(() => { throw new Error('network'); });
    expect((await licenceFn({ request: post(JSON.stringify({ key: 'DOWN-KEY-002' })), env })).status).toBe(502);
  });

  it('cache de 24 h por hash da chave (a chave não aparece na cache)', async () => {
    const cache = fakeCache();
    const f = polar(() => granted());
    await licenceFn({ request: post(JSON.stringify({ key: KEY })), env });
    await licenceFn({ request: post(JSON.stringify({ key: KEY })), env });
    expect(f).toHaveBeenCalledTimes(1);
    const [[url, res]] = [...cache];
    for (const u of cache.keys()) expect(u).not.toContain(KEY);
    expect(url).not.toContain(KEY);
    expect(res.headers.get('Cache-Control')).toBe('max-age=86400');
    polar(() => new Response('{}', { status: 404 }));
    await licenceFn({ request: post(JSON.stringify({ key: 'MISSING-KEY-2' })), env });
    expect([...cache.values()].at(-1)!.headers.get('Cache-Control')).toBe('max-age=300'); // inativa: só 5 min
  });
});

describe('Function api/sync: PUT pago e DELETE', () => {
  const id = 'b'.repeat(64);
  const kvStore = () => {
    const kv = new Map<string, ArrayBuffer>();
    return { kv, SYNC: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: ArrayBuffer) => void kv.set(k, v) } };
  };
  const req = (method: string, headers: Record<string, string> = {}, body?: BodyInit) => new Request('https://x/api/sync/' + id, { method, headers, body });

  it('com SYNC_REQUIRES_PRO=1: GET livre, PUT só com chave Pro válida', async () => {
    fakeCache();
    const { SYNC } = kvStore();
    const e = { ...env, SYNC_REQUIRES_PRO: '1', SYNC };
    polar((b) => (b.key === KEY ? granted() : new Response(JSON.stringify({ status: 'revoked' }))));
    expect((await syncFn({ request: req('PUT', {}, new Uint8Array([1])), env: e, params: { id } })).status).toBe(402);
    expect((await syncFn({ request: req('PUT', { 'X-Licence-Key': 'REVOKED-KEY-1' }, new Uint8Array([1])), env: e, params: { id } })).status).toBe(402);
    expect((await syncFn({ request: req('PUT', { 'X-Licence-Key': KEY }, new Uint8Array([1, 2])), env: e, params: { id } })).status).toBe(204);
    expect((await syncFn({ request: req('GET'), env: e, params: { id } })).status).toBe(200);
    // Polar sem resposta (em baixo, rede, 429, 422): só passa uma chave já confirmada como Pro; inventadas não
    const cache = fakeCache(); // a confirmação de 24 h expirou, a de "já foi Pro" (30 dias) não
    polar(() => granted());
    await syncFn({ request: req('PUT', { 'X-Licence-Key': KEY }, new Uint8Array([1])), env: e, params: { id } });
    for (const [u] of [...cache]) if (!u.includes('/ok/')) cache.delete(u);
    for (const down of [() => new Response('', { status: 503 }), () => { throw new Error('network'); }, () => new Response('', { status: 429 }), () => new Response('{}', { status: 422 })]) {
      polar(down);
      expect((await syncFn({ request: req('PUT', { 'X-Licence-Key': KEY }, new Uint8Array([1])), env: e, params: { id } })).status).toBe(204);
      expect((await syncFn({ request: req('PUT', { 'X-Licence-Key': 'MADE-UP-KEY-1' }, new Uint8Array([1])), env: e, params: { id } })).status).toBe(503);
    }
    expect((await syncFn({ request: req('PUT', {}, new Uint8Array([1])), env: e, params: { id } })).status).toBe(402);
    // revogada depois: deixa de valer mesmo com a Polar em baixo a seguir
    polar(() => new Response(JSON.stringify({ status: 'revoked' })));
    for (const [u] of [...cache]) if (!u.includes('/ok/')) cache.delete(u);
    expect((await syncFn({ request: req('PUT', { 'X-Licence-Key': KEY }, new Uint8Array([1])), env: e, params: { id } })).status).toBe(402);
    polar(() => new Response('', { status: 503 }));
    for (const [u] of [...cache]) if (!u.includes('/ok/')) cache.delete(u); // passaram os 5 min da resposta negativa
    expect((await syncFn({ request: req('PUT', { 'X-Licence-Key': KEY }, new Uint8Array([1])), env: e, params: { id } })).status).toBe(503);
  });

  it('sem SYNC_REQUIRES_PRO (mesmo com POLAR_ORG_ID): PUT como sempre, sem chave', async () => {
    const { SYNC } = kvStore();
    const f = polar(() => granted());
    expect((await syncFn({ request: req('PUT', {}, new Uint8Array([1])), env: { SYNC }, params: { id } })).status).toBe(204);
    expect((await syncFn({ request: req('PUT', {}, new Uint8Array([1])), env: { ...env, SYNC }, params: { id } })).status).toBe(204);
    expect(f).not.toHaveBeenCalled();
  });

  it('DELETE apaga os dados e o código deixa de funcionar (410) em todos os aparelhos', async () => {
    const { kv, SYNC } = kvStore();
    await syncFn({ request: req('PUT', {}, new Uint8Array([1, 2, 3])), env: { SYNC }, params: { id } });
    expect((await syncFn({ request: req('DELETE'), env: { SYNC }, params: { id } })).status).toBe(204);
    expect(kv.get(id)!.byteLength).toBe(0);
    expect((await syncFn({ request: req('GET'), env: { SYNC }, params: { id } })).status).toBe(410);
    expect((await syncFn({ request: req('PUT', {}, new Uint8Array([9])), env: { SYNC }, params: { id } })).status).toBe(410);
    expect(kv.get(id)!.byteLength).toBe(0);
    expect((await syncFn({ request: req('POST'), env: { SYNC }, params: { id } })).status).toBe(405);
  });
});

describe('backups e a chave do Pro', () => {
  it('a chave não sai nos backups e restaurar não apaga a deste aparelho', async () => {
    fresh();
    await saveSettings({ ...(await getSettings()), licenceKey: KEY, newPerDay: 12 });
    const json = await exportBackup();
    expect(json).not.toContain(KEY);
    await saveSettings({ ...(await getSettings()), newPerDay: 4 });
    await importBackup(json);
    const s = await getSettings();
    expect(s.newPerDay).toBe(12);
    expect(s.licenceKey).toBe(KEY);
  });
});
