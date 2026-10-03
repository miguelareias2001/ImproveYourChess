import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cachedFetch, queuedJson, RateLimitedError, RequestQueue, UnauthorizedError } from '../src/lib/http';
import { checkLichessToken } from '../src/lib/oauth';
import { archiveTtl, fetchAllGames, readGame } from '../src/lib/chesscom';
import { db } from '../src/lib/db';

afterEach(() => vi.unstubAllGlobals());

function fakeClock() {
  let t = 1000;
  return { now: () => t, sleep: async (ms: number) => { t += ms; }, advance: (ms: number) => { t += ms; } };
}

describe('RequestQueue (RNF-08)', () => {
  it('um pedido de cada vez, com intervalo mínimo', async () => {
    const c = fakeClock();
    const q = new RequestQueue('X', 250, 60_000, c.now, c.sleep);
    let active = 0;
    let maxActive = 0;
    const starts: number[] = [];
    const job = (k: string) => q.run(k, async () => { active++; maxActive = Math.max(maxActive, active); starts.push(c.now()); await Promise.resolve(); active--; return k; });
    expect(await Promise.all([job('a'), job('b'), job('c')])).toEqual(['a', 'b', 'c']);
    expect(maxActive).toBe(1);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(250);
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(250);
  });

  it('partilha pedidos iguais em curso', async () => {
    const q = new RequestQueue('X', 0);
    const fn = vi.fn(async () => 1);
    await Promise.all([q.run('k', fn), q.run('k', fn)]);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('após 429 pausa 1 minuto e recusa pedidos sem os enviar', async () => {
    const c = fakeClock();
    const q = new RequestQueue('Lichess', 0, 60_000, c.now, c.sleep);
    const fetchMock = vi.fn(async () => new Response('', { status: 429 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(queuedJson(q, 'https://x/1')).rejects.toBeInstanceOf(RateLimitedError);
    await expect(queuedJson(q, 'https://x/2')).rejects.toThrow(/tenta dentro de 60 s/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    c.advance(60_000);
    fetchMock.mockResolvedValueOnce(new Response('{"ok":1}', { status: 200 }));
    expect(await queuedJson(q, 'https://x/3')).toEqual({ ok: 1 });
  });

  it('404 → null', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    expect(await queuedJson(new RequestQueue('X', 0), 'https://x')).toBeNull();
  });

  it('token expirado (401) → UnauthorizedError; sem rede, a verificação deixa seguir', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })));
    await expect(queuedJson(new RequestQueue('X', 0), 'https://x')).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(checkLichessToken('lip_velho')).rejects.toBeInstanceOf(UnauthorizedError);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await expect(checkLichessToken('lip_velho')).resolves.toBeUndefined();
  });
});

describe('cache local (RNF-08)', () => {
  it('usa a cache dentro do TTL e recorre a ela se o pedido falhar', async () => {
    const f = vi.fn(async () => ({ v: 1 }));
    expect(await cachedFetch('k1', 60_000, f)).toEqual({ v: 1 });
    expect(await cachedFetch('k1', 60_000, f)).toEqual({ v: 1 });
    expect(f).toHaveBeenCalledTimes(1);
    const failing = vi.fn(async () => { throw new Error('rede'); });
    expect(await cachedFetch('k1', 0, failing)).toEqual({ v: 1 }); // expirada mas usada
    await expect(cachedFetch('k2', 0, failing)).rejects.toThrow('rede');
  });

  it('arquivos do Chess.com: meses passados em cache permanente, mês atual 10 min', () => {
    const now = new Date('2026-09-27T12:00:00Z');
    expect(archiveTtl('https://api.chess.com/pub/player/x/games/2026/08', now)).toBe(Infinity);
    expect(archiveTtl('https://api.chess.com/pub/player/x/games/2026/09', now)).toBe(600_000);
  });

  it('não volta a pedir arquivos antigos', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      const body = url.endsWith('/archives')
        ? { archives: ['https://api.chess.com/pub/player/eu/games/2020/01'] }
        : { games: [{ url: 'g1', pgn: '1. e4 *', end_time: 1, rules: 'chess', white: { username: 'eu', result: 'win', rating: 1 }, black: { username: 'o', result: 'resigned' }, accuracies: {} }] };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    expect(await fetchAllGames('Eu')).toHaveLength(1);
    expect(await fetchAllGames('Eu')).toHaveLength(1);
    expect(calls).toHaveLength(2); // lista de arquivos (1h) + mês antigo, ambos em cache na 2.ª vez
  });

  it('meses guardados sem rating voltam a pedir-se uma vez; o rating e o ritmo ficam nas partidas', async () => {
    const month = 'https://api.chess.com/pub/player/eu4/games/2020/01';
    await (await db()).put('cache', { key: `cc|${month}`, ts: Date.now(), data: { games: [{ url: 'g1', pgn: '1. e4 *', end_time: 1, rules: 'chess', white: { username: 'eu4', result: 'win' }, black: { username: 'o', result: 'resigned' } }] } });
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      const body = url.endsWith('/archives')
        ? { archives: [month] }
        : { games: [{ url: 'g1', pgn: '1. e4 *', end_time: 1, rules: 'chess', time_class: 'blitz', white: { username: 'eu4', result: 'win', rating: 1234 }, black: { username: 'o', result: 'resigned', rating: 1200 } }] };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    const [g] = await fetchAllGames('eu4');
    expect(g.white.rating).toBe(1234);
    expect(readGame(g, 'eu4')!.rec).toMatchObject({ rating: 1234, timeClass: 'blitz' });
    await fetchAllGames('eu4');
    expect(calls.filter((u) => u === month)).toHaveLength(1);
  });

  it('ignora arquivos fora do Chess.com e do PGN guarda só relógios e cabeçalhos usados', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      const body = url.endsWith('/archives')
        ? { archives: ['https://evil.example/x', 'https://api.chess.com/pub/player/eu3/games/2020/01'] }
        : { games: [{ url: 'g1', pgn: '[Event "Live"]\n[ECO "C20"]\n[TimeControl "180"]\n\n1. e4 {[%clk 0:03:00]} e5 {Bom lance [%clk 0:02:59]} {outro} *', end_time: 1, rules: 'chess', white: { username: 'eu3', result: 'win' }, black: { username: 'o', result: 'resigned' } }] };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    const [g] = await fetchAllGames('eu3');
    expect(calls.some((u) => u.includes('evil'))).toBe(false);
    expect(g.pgn).toBe('[ECO "C20"]\n[TimeControl "180"]\n\n1. e4 {[%clk 0:03:00]} e5 {[%clk 0:02:59]}  *');
  });
});
