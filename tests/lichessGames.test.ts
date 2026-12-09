import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readGame } from '../src/lib/chesscom';
import { fetchLichessGames, fromLichess } from '../src/lib/lichess';
import { chessComScale, currentRating } from '../src/lib/play';
import { ratingSeries } from '../src/lib/stats';
import { DEFAULT_SETTINGS, type ChessComGameRecord } from '../src/lib/types';

afterEach(() => vi.unstubAllGlobals());

const PGN = '[Event "Rated blitz game"]\n[Opening "Queen\'s Gambit Declined: Exchange Variation"]\n[TimeControl "180+2"]\n\n1. d4 { [%clk 0:03:00] } d5 { [%clk 0:03:00] } 2. c4 { [%clk 0:02:59] } 1-0';
const game = (over: Record<string, unknown> = {}) => ({
  id: 'abc', variant: 'standard', speed: 'blitz', status: 'resign', lastMoveAt: 5_000_000, winner: 'white',
  players: { white: { user: { name: 'Eu' }, rating: 1800 }, black: { user: { name: 'Outro' }, rating: 1750 } }, pgn: PGN, ...over,
});

describe('partidas do Lichess', () => {
  it('no formato do Chess.com: resultado, ritmo, abertura, relógios e site', () => {
    const g = fromLichess(game() as never)!;
    expect(g).toMatchObject({ url: 'https://lichess.org/abc', end_time: 5000, time_class: 'blitz', site: 'lichess', white: { result: 'win', rating: 1800 }, black: { result: 'lose' } });
    expect(g.pgn).not.toContain('Event');
    const { rec } = readGame(g, 'eu')!;
    expect(rec).toMatchObject({ color: 'white', result: 'win', opening: 'Queens Gambit Declined Exchange Variation', rating: 1800, oppRating: 1750, clocks: [180, 180, 179], baseTime: 180, site: 'lichess' });
    expect(readGame(fromLichess(game({ winner: undefined, status: 'draw' }) as never)!, 'eu')!.rec.result).toBe('draw');
    expect(fromLichess(game({ speed: 'correspondence' }) as never)!.time_class).toBe('daily');
  });

  it('ignora variantes e partidas abortadas', () => {
    expect(fromLichess(game({ variant: 'chess960' }) as never)).toBeNull();
    expect(fromLichess(game({ status: 'aborted' }) as never)).toBeNull();
  });

  it('a segunda importação só pede as partidas recentes e junta-as às da cache', async () => {
    const urls: string[] = [];
    let body = [game()];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      return new Response(body.map((g) => JSON.stringify(g)).join('\n') + '\n', { status: 200 });
    }));
    expect(await fetchLichessGames('Eu', DEFAULT_SETTINGS)).toHaveLength(1);
    expect(new URL(urls[0]).searchParams.get('since')).toBe('0');
    expect(new URL(urls[0]).searchParams.get('opening')).toBe('true'); // sem ele o PGN não traz o nome da abertura
    body = [game(), game({ id: 'def', lastMoveAt: 6_000_000 })];
    expect(await fetchLichessGames('Eu', DEFAULT_SETTINGS)).toHaveLength(2);
    expect(Number(new URL(urls[1]).searchParams.get('since'))).toBe(5_000_000 - 7 * 24 * 3600 * 1000);
  });

  it('só as recentes (1.ª fase): pede poucas e não as guarda, para a importação completa trazer o histórico', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(game({ id: 'rec' })) + '\n', { status: 200 });
    }));
    expect(await fetchLichessGames('Recente', DEFAULT_SETTINGS, 30)).toHaveLength(1);
    expect(new URL(urls[0]).searchParams.get('max')).toBe('30');
    await fetchLichessGames('Recente', DEFAULT_SETTINGS);
    expect(new URL(urls[1]).searchParams.get('since')).toBe('0'); // a cache continua vazia
    expect(new URL(urls[1]).searchParams.get('max')).toBe('1000');
  });

  it('utilizador inexistente dá erro', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    await expect(fetchLichessGames('ninguem', DEFAULT_SETTINGS)).rejects.toThrow('não encontrado');
  });

  it('rating do Lichess: na escala do Chess.com para o Maia, série própria nas estatísticas', () => {
    const rec = (over: Partial<ChessComGameRecord>): ChessComGameRecord => ({ url: String(Math.random()), endTime: 1, color: 'white', result: 'win', opening: '', lastBookLine: '', timeClass: 'blitz', ...over });
    expect(chessComScale({ site: 'lichess' }, 1800)).toBe(1550);
    expect(chessComScale({}, 1800)).toBe(1800);
    expect(currentRating([rec({ rating: 1500, endTime: 1 }), rec({ rating: 1800, endTime: 2, site: 'lichess' })])).toBe(1550);
    const s = ratingSeries([rec({ rating: 1500 }), rec({ rating: 1800, site: 'lichess' })]);
    expect(s.map((x) => [x.timeClass, x.site])).toEqual([['blitz', undefined], ['blitz', 'lichess']]);
  });
});
