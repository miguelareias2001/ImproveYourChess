import { describe, expect, it } from 'vitest';
import { parseBestMove, parseInfo } from '../src/lib/uci';

describe('uci', () => {
  it('info com cp e multipv', () => {
    expect(parseInfo('info depth 13 seldepth 14 multipv 2 score cp -18 nodes 20011 nps 909590 time 22 pv b1c3 f8c5 d2d3')).toEqual({ n: 2, line: { cp: -18, pv: ['b1c3', 'f8c5', 'd2d3'] } });
  });

  it('mate convertido em cp (mais perto = maior)', () => {
    expect(parseInfo('info depth 5 score mate 2 pv h5f7')!.line).toEqual({ cp: 9998, mate: 2, pv: ['h5f7'] });
    expect(parseInfo('info depth 5 score mate -1 pv e8e7')!.line.cp).toBe(-9999);
  });

  it('ignora limites provisórios e linhas sem pv', () => {
    expect(parseInfo('info depth 17 multipv 1 score cp 19 upperbound nodes 200127 pv d2d3 f8e7')).toBeNull();
    expect(parseInfo('info string NNUE evaluation using nn.nnue')).toBeNull();
  });

  it('bestmove', () => {
    expect(parseBestMove('bestmove d2d3 ponder f8e7')).toBe('d2d3');
    expect(parseBestMove('bestmove (none)')).toBeNull();
    expect(parseBestMove('info depth 1')).toBeUndefined();
  });
});
