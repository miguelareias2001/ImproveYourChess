import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECENT_GAMES, syncGames, type Lookup } from '../src/lib/autorep';
import { getImported, loadGameStats } from '../src/lib/chesscom';
import { db } from '../src/lib/db';
import { DEFAULT_SETTINGS } from '../src/lib/types';

// 2 meses: 40 partidas antigas e 40 recentes; a 1.ª fase só precisa do mês mais recente
const ARCH = 'https://api.chess.com/pub/player/eu/games/';
const months = { '2026/10': 0, '2026/11': 40 };
const game = (i: number) => ({ url: `g${i}`, pgn: '1. e4 e5 2. Nf3 Nc6 *', end_time: 1000 + i, rules: 'chess', white: { username: 'eu', result: 'win', rating: 1500 }, black: { username: 'o', result: 'resigned', rating: 1500 } });
const ME = { ...DEFAULT_SETTINGS, onboarded: true, chesscomUsername: 'eu' };
let calls: string[];

beforeEach(async () => {
  const d = await db();
  for (const s of ['games', 'kv', 'cache', 'repertoires'] as const) await d.clear(s);
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    if (url.endsWith('/archives')) return new Response(JSON.stringify({ archives: Object.keys(months).map((m) => ARCH + m) }));
    const start = months[url.slice(ARCH.length) as keyof typeof months];
    return new Response(JSON.stringify({ games: Array.from({ length: 40 }, (_, i) => game(start + i)) }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('primeira importação em duas fases', () => {
  it('grava as partidas recentes e avisa antes do histórico; no fim, todas uma vez só', async () => {
    let atRecent = -1;
    const onRecent = vi.fn(async () => { atRecent = await (await db()).count('games'); });
    const r = await syncGames(ME, null, () => undefined, () => { onRecent(); });
    await Promise.resolve();
    expect(onRecent).toHaveBeenCalledTimes(1);
    expect(atRecent).toBe(RECENT_GAMES);
    const d = await db();
    expect(await d.count('games')).toBe(80);
    expect(r.fresh).toBe(80 - RECENT_GAMES);
    // o resumo das partidas não conta duas vezes as da 1.ª fase
    const stats = await loadGameStats();
    expect([...stats.opp.values()].flatMap((m) => [...m.values()]).reduce((a, n) => a + n, 0)).toBe(80 * 2);
    // a assinatura fica gravada: a sincronização seguinte não relê tudo
    expect((await getImported())?.urls).toHaveLength(80);
    expect(calls.filter((u) => u.endsWith('2026/11'))).toHaveLength(1); // o mês da 1.ª fase vem da cache
    const again = await syncGames(ME, null, () => undefined, onRecent);
    expect(again.fetched).toBe(0);
    expect(onRecent).toHaveBeenCalledTimes(1); // já há partidas: sem 1.ª fase
  });

  it('com o Lichess ligado, a procura de erros começa antes de montar os repertórios', async () => {
    const order: string[] = [];
    const lookup: Lookup = async () => { order.push('lookup'); return { moves: [] }; };
    await syncGames(ME, lookup, () => undefined, () => order.push('recent'));
    expect(order[0]).toBe('recent');
    expect(order).toContain('lookup');
  });

  it('sem aviso (sincronização sem análise) importa tudo de uma vez', async () => {
    await syncGames(ME, null, () => undefined);
    expect(await (await db()).count('games')).toBe(80);
  });
});
