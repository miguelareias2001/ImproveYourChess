import { cleanSettings, reviveDates } from './backup';
import { db, getSettings, quiet, RETIRED_KV, writeCount } from './db';
import { t } from './i18n';
import { currentPlan, syncUploadAllowed } from './licence';
import type { Settings } from './types';

/**
 * Sincronização entre aparelhos: cada aparelho junta os seus dados com os que estão no servidor e volta a
 * enviar o resultado. O código de sincronização (o mesmo em todos os aparelhos) dá o endereço e a chave:
 * os dados vão comprimidos e cifrados (AES-GCM), o servidor só guarda um bloco ilegível.
 */

/** Lojas sincronizadas (a cache da internet fica em cada aparelho; `kv` à parte). */
const STORES = ['repertoires', 'repMoves', 'cards', 'reviews', 'gaps', 'games', 'mistake', 'puzzle'] as const;
type SyncStore = (typeof STORES)[number];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
export interface Snapshot { v: number; stores: Record<SyncStore, Row[]>; kv: [string, unknown][] }
const VERSION = 1;
const EMPTY: Snapshot = { v: VERSION, stores: { repertoires: [], repMoves: [], cards: [], reviews: [], gaps: [], games: [], mistake: [], puzzle: [] }, kv: [] };

const KEY: Record<SyncStore, (r: Row) => string> = {
  repertoires: (r) => r.id,
  repMoves: (r) => r.repId,
  cards: (r) => r.key,
  reviews: (r) => `${r.cardKey}|${r.ts}|${r.kind ?? ''}`, // o id é de cada aparelho
  gaps: (r) => r.key,
  games: (r) => r.url,
  mistake: (r) => r.key,
  puzzle: (r) => r.id,
};

const time = (x: unknown) => (x ? +new Date(x as string) : 0);
const gt = (a: number[], b: number[]) => { const i = a.findIndex((x, j) => x !== b[j]); return i >= 0 && a[i] > b[i]; };
const srsRank = (r: Row) => [time(r.card.last_review), r.card.reps, r.priority ?? 0];
/** O registo do outro aparelho substitui o deste? (os lances seguem o repertório) */
const NEWER: Record<Exclude<SyncStore, 'repMoves'>, (other: Row, mine: Row) => boolean> = {
  repertoires: (b, a) => b.updatedAt > a.updatedAt,
  cards: (b, a) => gt(srsRank(b), srsRank(a)),
  mistake: (b, a) => gt(srsRank(b), srsRank(a)),
  reviews: () => false,
  gaps: (b, a) => gt([b.lastSeen, b.count], [a.lastSeen, a.count]),
  games: (b, a) => (b.analysed ?? 0) > (a.analysed ?? 0),
  puzzle: (b, a) => !!b.card && (!a.card || gt(srsRank(b), srsRank(a))), // a primeira tentativa não muda; só a revisão
};
/** Data de um registo que se pode apagar: só volta se for mais recente do que a eliminação. */
const STAMP: Partial<Record<SyncStore, (r: Row) => number>> = { repertoires: (r) => r.updatedAt, gaps: (r) => r.lastSeen };

const byKey = (s: SyncStore) => (a: Row, b: Row) => (KEY[s](a) < KEY[s](b) ? -1 : 1);
const canon = (x: Snapshot) => JSON.stringify({ v: x.v, stores: Object.fromEntries(STORES.map((s) => [s, [...x.stores[s]].sort(byKey(s))])), kv: [...x.kv].sort(([a], [b]) => (a < b ? -1 : 1)) });

/** Definições sem o que é só deste aparelho. */
const shared = (s: Partial<Settings>) => { const { lichessToken: _t, chesscomSyncedAt: _c, ...rest } = s; return rest; };

export interface Merge {
  merged: Snapshot;
  put: Record<SyncStore, Row[]>; // registos do outro aparelho a gravar neste
  del: Record<SyncStore, string[]>; // registos deste aparelho apagados no outro
  kvPut: [string, unknown][];
}

/** Junta os dados deste aparelho com os do outro, registo a registo. */
export function merge(local: Snapshot, remote: Snapshot): Merge {
  const kvL = new Map(local.kv);
  // um aparelho com a app antiga ainda envia os dados dos jogos retirados: não voltam a entrar nem a sair (stores desconhecidos, como `boss`, já ficam de fora)
  const kvR = new Map(remote.kv.filter(([k]) => !RETIRED_KV.includes(k)));
  const tomb = new Map<string, number>();
  for (const [k, ts] of [...((kvR.get('tombstones') ?? []) as [string, number][]), ...((kvL.get('tombstones') ?? []) as [string, number][])]) tomb.set(k, Math.max(ts, tomb.get(k) ?? 0));

  const out = { ...EMPTY.stores };
  const put = { ...EMPTY.stores };
  const del = Object.fromEntries(STORES.map((s) => [s, []])) as unknown as Record<SyncStore, string[]>;
  for (const s of STORES) {
    const mine = new Map(local.stores[s].map((r) => [KEY[s](r), r]));
    const m = new Map(mine);
    const taken = new Set<string>();
    const repsFromRemote = new Set(put.repertoires.map((r) => r.id as string));
    for (const r of remote.stores[s]) {
      const k = KEY[s](r);
      const l = mine.get(k);
      if (!l || (s === 'repMoves' ? repsFromRemote.has(k) : NEWER[s](r, l))) { m.set(k, r); taken.add(k); }
    }
    const reps = s === 'repMoves' ? new Set(out.repertoires.map((r) => r.id as string)) : null;
    for (const [k, r] of m) {
      const ts = tomb.get(`${s}|${k}`);
      if ((reps && !reps.has(k)) || (STAMP[s] && ts !== undefined && STAMP[s]!(r) <= ts)) {
        m.delete(k);
        taken.delete(k);
        if (mine.has(k)) del[s].push(k);
      }
    }
    out[s] = [...m.values()].sort(byKey(s));
    put[s] = [...taken].map((k) => m.get(k)!);
  }

  const kv = new Map(kvR);
  for (const [k, v] of kvL) kv.set(k, v); // o resto (resumo das partidas…): o deste aparelho, senão o do outro
  // a experiência do Pro conta desde a primeira análise em qualquer aparelho: não recomeça noutro
  const trial = [kvL.get('trialStart'), kvR.get('trialStart')].filter((x): x is number => typeof x === 'number');
  if (trial.length) kv.set('trialStart', Math.min(...trial));
  kv.set('tombstones', [...tomb].sort(([a], [b]) => (a < b ? -1 : 1)));
  const sL = kvL.get('settings') as Partial<Settings> | undefined;
  const sR = kvR.get('settings') as Partial<Settings> | undefined;
  if (sR) {
    const pick = !sL || time(sR.updatedAt) > time(sL.updatedAt) ? { ...shared(cleanSettings(sR)), updatedAt: sR.updatedAt } : sL;
    kv.set('settings', { ...pick, onboarded: !!(sL?.onboarded || sR.onboarded) });
  }
  const kvPut = [...kv].filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(kvL.get(k)));
  return { merged: { v: VERSION, stores: out, kv: [...kv] }, put, del, kvPut };
}

// ---- base de dados

/** Chaves `kv` que ficam só neste aparelho. */
const LOCAL_KV = ['sync', 'imported', 'licence'];

/** Lê os dados deste aparelho, junta os do outro e grava o resultado, tudo numa transação. */
async function mergeIntoDb(remote: Snapshot): Promise<{ merged: Snapshot; changed: number }> {
  const d = await db();
  const tx = d.transaction([...STORES, 'kv'] as const, 'readwrite');
  quiet(tx);
  const local: Snapshot = { v: VERSION, stores: { ...EMPTY.stores }, kv: [] };
  for (const s of STORES) {
    const rows = (await tx.objectStore(s).getAll()) as Row[];
    local.stores[s] = s === 'reviews' ? rows.map(({ id: _, ...r }) => r) : rows;
  }
  const keys = (await tx.objectStore('kv').getAllKeys()) as string[];
  const vals = await tx.objectStore('kv').getAll();
  const settings = vals[keys.indexOf('settings')] as Settings | undefined;
  // `imported` diz que partidas já entraram no resumo deste aparelho (`gameStats`); `licence`: cada aparelho valida a chave
  local.kv = keys.map((k, i): [string, unknown] => [k, k === 'settings' ? shared(vals[i] as Settings) : vals[i]]).filter(([k]) => !LOCAL_KV.includes(k));

  const { merged, put, del, kvPut } = merge(local, remote);
  const ops: Promise<unknown>[] = [];
  for (const s of STORES) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store = tx.objectStore(s) as any;
    for (const r of put[s]) ops.push(store.put(r));
    for (const k of del[s]) ops.push(store.delete(k));
  }
  for (const [k, v] of kvPut) {
    const val = k === 'settings' ? { ...(v as Settings), lichessToken: settings?.lichessToken ?? '', chesscomSyncedAt: settings?.chesscomSyncedAt } : v;
    ops.push(tx.objectStore('kv').put(val, k));
  }
  await Promise.all(ops);
  await tx.done;
  const changed = STORES.reduce((n, s) => n + put[s].length + del[s].length, 0) + kvPut.length;
  return { merged, changed };
}

// ---- código, cifra e servidor

interface SyncState { code: string; at?: number }

export async function getSyncState(): Promise<SyncState | null> {
  return ((await (await db()).get('kv', 'sync')) as SyncState | undefined) ?? null;
}

async function setSyncState(s: SyncState | null) {
  const tx = (await db()).transaction('kv', 'readwrite');
  quiet(tx);
  await (s ? tx.store.put(s, 'sync') : tx.store.delete('sync'));
  await tx.done;
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Código novo: 128 bits aleatórios em base32 (26 letras e algarismos). */
export function newSyncCode(): string {
  let out = '';
  let v = 0;
  let bits = 0;
  for (const x of crypto.getRandomValues(new Uint8Array(16))) {
    v = (v << 8) | x;
    bits += 8;
    while (bits >= 5) { out += B32[(v >> (bits - 5)) & 31]; bits -= 5; }
    v &= (1 << bits) - 1;
  }
  return out + B32[(v << (5 - bits)) & 31];
}

/** Aceita o código com ou sem traços, ou o link inteiro. null se não for um código. */
export function parseSyncCode(text: string): string | null {
  const raw = text.match(/sync=([A-Za-z2-7-]+)/)?.[1] ?? text;
  const code = raw.toUpperCase().replace(/[^A-Z2-7]/g, '');
  return code.length === 26 ? code : null;
}

export const formatSyncCode = (code: string) => code.match(/.{1,4}/g)!.join('-');
export const syncLink = (code: string) => `${location.origin}${location.pathname}#sync=${code}`;

const enc = new TextEncoder();
const sha = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));

async function secrets(code: string) {
  const id = [...(await sha(`iyc-sync-id:${code}`))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const key = await crypto.subtle.importKey('raw', await sha(`iyc-sync-key:${code}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { id, key };
}

const pipe = (data: BlobPart, s: CompressionStream | DecompressionStream) => new Response(new Blob([data]).stream().pipeThrough(s));

async function seal(key: CryptoKey, text: string): Promise<Uint8Array<ArrayBuffer>> {
  const zip = await pipe(text, new CompressionStream('gzip')).arrayBuffer();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, zip));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}

async function unseal(key: CryptoKey, buf: ArrayBuffer): Promise<Snapshot> {
  const b = new Uint8Array(buf);
  const zip = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12));
  const x = JSON.parse(await pipe(zip, new DecompressionStream('gzip')).text()) as Snapshot;
  if (x.v > VERSION) throw new Error(t('sync.newer'));
  for (const s of STORES) x.stores[s] = (s === 'cards' || s === 'mistake' ? reviveDates(x.stores[s] ?? []) : x.stores[s] ?? []) as Row[];
  return x;
}

const endpoint = (id: string) => `api/sync/${id}`;

let busy = false;
let lastRun = 0;
/** `writeCount()` quando os dados deste aparelho ficaram todos no servidor (-1: ainda não sincronizou). */
let cleanAt = -1;

/**
 * Junta os dados deste aparelho com os do servidor e envia o resultado (só se mudou alguma coisa).
 * Devolve quantos registos mudaram neste aparelho, ou null se não há código ou já há uma em curso.
 */
export async function cloudSync(now = Date.now): Promise<number | null> {
  const st = await getSyncState();
  if (!st || busy) return null;
  busy = true;
  lastRun = now();
  const writes = writeCount();
  try {
    const { id, key } = await secrets(st.code);
    const res = await fetch(endpoint(id), { cache: 'no-store' });
    if (res.status === 410) { await setSyncState(null); throw new Error(t('sync.gone')); } // apagados noutro aparelho
    // sem a Function (p. ex. vite preview) o pedido cai na página da app: tratar como servidor em falta
    const bad = !res.ok ? res.status !== 404 : res.headers.get('Content-Type')?.includes('text/html');
    if (bad) throw new Error(t('sync.server', { status: res.ok ? 503 : res.status }));
    const remote = res.ok ? await unseal(key, await res.arrayBuffer()) : null;
    const { merged, changed } = await mergeIntoDb(remote ?? EMPTY);
    const body = canon(merged);
    // sem Pro (com o paywall ligado) este aparelho só recebe: o servidor só aceita envios com uma chave Pro
    if ((!remote || body !== canon(remote)) && syncUploadAllowed(await currentPlan(now()))) {
      const licence = (await getSettings()).licenceKey.trim();
      const up = await fetch(endpoint(id), { method: 'PUT', body: await seal(key, body), headers: { 'Content-Type': 'application/octet-stream', ...(licence && { 'X-Licence-Key': licence }) } });
      if (up.status === 402) throw new Error(t('sync.needsPro'));
      if (up.status === 410) { await setSyncState(null); throw new Error(t('sync.gone')); }
      if (!up.ok) throw new Error(t('sync.server', { status: up.status }));
    }
    await setSyncState({ ...st, at: now() });
    cleanAt = writes;
    return changed;
  } finally {
    busy = false;
  }
}

/**
 * Sincronização automática (abrir, voltar e sair da app): espera `minGap` ms desde a anterior, falha em silêncio.
 * `ifChanged` (ao sair): só se este aparelho gravou alguma coisa desde a última.
 */
export async function autoCloudSync(minGap: number, ifChanged = false, now = Date.now): Promise<number | null> {
  if (now() - lastRun < minGap || !navigator.onLine || (ifChanged && writeCount() === cleanAt)) return null;
  try {
    return await cloudSync(now);
  } catch (e) {
    console.warn('Sincronização entre aparelhos falhou:', e);
    return null;
  }
}

/** Liga este aparelho a um código (novo ou de outro aparelho) e sincroniza logo. */
export async function joinSync(code: string): Promise<number | null> {
  await setSyncState({ code });
  return cloudSync();
}

/** Desliga este aparelho (os dados ficam cá e no servidor). */
export const leaveSync = () => setSyncState(null);

/**
 * Apaga do servidor os dados deste código (pedido de eliminação) e desliga este aparelho. Os dados deste
 * aparelho ficam; os outros aparelhos ligados ao mesmo código desligam-se na próxima sincronização.
 */
export async function deleteSyncData(): Promise<void> {
  const st = await getSyncState();
  if (!st) return;
  const { id } = await secrets(st.code);
  const res = await fetch(endpoint(id), { method: 'DELETE' });
  if (!res.ok || res.headers.get('Content-Type')?.includes('text/html')) throw new Error(t('sync.server', { status: res.ok ? 503 : res.status }));
  await setSyncState(null);
}
