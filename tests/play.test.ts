import { describe, expect, it } from 'vitest';
import { currentRating, ending, explorerPolicy, pickMove } from '../src/lib/play';
import type { ChessComGameRecord, ExplorerData } from '../src/lib/types';

describe('jogar contra o Maia', () => {
  it('sorteia pela probabilidade', () => {
    const policy = [{ uci: 'e2e4', p: 0.5 }, { uci: 'd2d4', p: 0.3 }, { uci: 'c2c4', p: 0.2 }];
    expect(pickMove(policy, 0)).toBe('e2e4');
    expect(pickMove(policy, 0.6)).toBe('d2d4');
    expect(pickMove(policy, 0.85)).toBe('c2c4');
    expect(pickMove(policy, 0.9999999)).toBe('c2c4');
  });

  it('Explorer como probabilidades; poucas partidas não chegam', () => {
    const mv = (uci: string, n: number) => ({ uci, san: uci, white: n, draws: 0, black: 0 });
    const ex: ExplorerData = { white: 0, draws: 0, black: 0, moves: [mv('e2e4', 60), mv('d2d4', 40)] };
    expect(explorerPolicy(ex)).toEqual([{ uci: 'e2e4', p: 0.6 }, { uci: 'd2d4', p: 0.4 }]);
    expect(explorerPolicy({ ...ex, moves: [mv('e2e4', 30), mv('d2d4', 19)] })).toEqual([]);
  });

  it('fim da partida: mate, afogamento, material insuficiente', () => {
    const mated = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'; // mate do louco
    expect(ending(mated, 'black')).toBe('win');
    expect(ending(mated, 'white')).toBe('loss');
    expect(ending('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', 'white')).toBe('stalemate');
    expect(ending('7k/8/6K1/8/8/8/8/8 w - - 0 1', 'white')).toBe('material');
    expect(ending('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'white')).toBeNull();
  });

  it('rating atual: o da partida mais recente', () => {
    const g = (endTime: number, rating?: number) => ({ endTime, rating }) as ChessComGameRecord;
    expect(currentRating([g(1, 1100), g(3, 1250), g(2, 1300), g(4)])).toBe(1250);
    expect(currentRating([])).toBeUndefined();
  });
});
