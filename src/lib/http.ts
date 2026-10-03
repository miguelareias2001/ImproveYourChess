import { db } from './db';
import type { CacheEntry } from './types';

export class RateLimitedError extends Error {}
/** 401: o token do Lichess expirou ou foi revogado. */
export class UnauthorizedError extends Error {}

export const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/**
 * Fila de pedidos por serviço (RNF-08): um pedido de cada vez, intervalo mínimo entre pedidos,
 * e pausa após HTTP 429 (o Lichess pede para esperar um minuto inteiro).
 * Pedidos durante a pausa falham logo (a UI usa a cache ou mostra o aviso).
 */
export class RequestQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private last = -Infinity;
  private pausedUntil = 0;
  private inflight = new Map<string, Promise<unknown>>();

  constructor(
    readonly name: string,
    private minGapMs: number,
    private pauseMs = 60_000,
    private now: () => number = () => Date.now(),
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  get pausedFor(): number {
    return Math.max(0, this.pausedUntil - this.now());
  }

  pause() {
    this.pausedUntil = this.now() + this.pauseMs;
  }

  /** Executa `fn` em série. Pedidos iguais (mesma chave) em curso são partilhados. */
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;
    const job = this.tail.then(async () => {
      if (this.pausedFor > 0) throw new RateLimitedError(`${this.name}: limite de pedidos atingido — tenta dentro de ${Math.ceil(this.pausedFor / 1000)} s.`);
      const wait = this.last + this.minGapMs - this.now();
      if (wait > 0) await this.sleep(wait);
      try {
        return await fn();
      } finally {
        this.last = this.now();
      }
    });
    this.tail = job.catch(() => undefined);
    this.inflight.set(key, job);
    job.then(() => this.inflight.delete(key), () => this.inflight.delete(key));
    return job;
  }
}

export const LICHESS_EXPIRED = 'A ligação ao Lichess expirou ou foi revogada — volta a entrar no Lichess (Perfil).';

export const lichessQueue = new RequestQueue('Lichess', 250);
export const chessComQueue = new RequestQueue('Chess.com', 100);

/**
 * Pedido JSON através de uma fila. 404 → null. 429 → pausa a fila e lança erro. 401 → UnauthorizedError.
 * O tempo limite conta até à resposta começar; `read` lê o corpo (por omissão, JSON).
 */
export async function queuedJson<T>(q: RequestQueue, url: string, init: RequestInit = {}, timeoutMs = 10_000, read = (r: Response) => r.json() as Promise<T>): Promise<T | null> {
  return q.run(url, async () => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    let r: Response;
    try {
      r = await fetch(url, { ...init, signal: ctl.signal });
    } catch {
      throw new Error(`Sem ligação a ${q.name} (rede em baixo, bloqueada ou sem resposta).`);
    } finally {
      clearTimeout(t);
    }
    if (r.status === 404) return null;
    if (r.status === 429) {
      q.pause();
      throw new RateLimitedError(`${q.name}: demasiados pedidos (429). Pausa de 1 minuto.`);
    }
    if (r.status === 401) throw new UnauthorizedError(LICHESS_EXPIRED);
    if (!r.ok) throw new Error(`${q.name}: HTTP ${r.status}`);
    return read(r);
  });
}

/**
 * Cache local em IndexedDB (RNF-08). `ttlMs = Infinity` para respostas imutáveis.
 * Sem rede, ou se o pedido falhar, devolve a última resposta guardada (mesmo expirada).
 */
export async function cachedFetch<T>(key: string, ttlMs: number, fetcher: () => Promise<T | null>, opts: { offlineOnly?: boolean } = {}): Promise<T | null | undefined> {
  const d = await db();
  const hit = (await d.get('cache', key)) as CacheEntry<T> | undefined;
  const fresh = hit && Date.now() - hit.ts < ttlMs;
  if (fresh || opts.offlineOnly || !isOnline()) return hit?.data;
  try {
    const data = await fetcher();
    await d.put('cache', { key, ts: Date.now(), data });
    return data;
  } catch (e) {
    if (hit) return hit.data;
    throw e;
  }
}

/** Apaga as entradas com chave `prefix…` não atualizadas há mais de `maxAgeMs`: a cache não cresce para sempre. */
export async function pruneCache(prefix: string, maxAgeMs: number, now = Date.now()) {
  const tx = (await db()).transaction('cache', 'readwrite');
  for (let c = await tx.store.openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`)); c; c = await c.continue()) {
    if (now - c.value.ts > maxAgeMs) await c.delete();
  }
  await tx.done;
}
