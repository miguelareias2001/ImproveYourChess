import { describe, expect, it } from 'vitest';
import { analyseGame, classify, material, materialSwing, winChances, type Evaluate } from '../src/lib/diagnose';
import { applyMove, START } from '../src/lib/fen';
import type { ChessComGameRecord } from '../src/lib/types';
import type { EngineLine } from '../src/lib/uci';

describe('diagnóstico: peças', () => {
  it('probabilidade de ganhar (Lichess)', () => {
    expect(winChances(0)).toBe(0);
    expect(winChances(300)).toBeCloseTo(0.502, 2);
    expect(winChances(-10000)).toBeCloseTo(-1, 5);
  });

  it('material e ganho ao longo de uma linha', () => {
    const fen = '4k3/8/8/r7/8/8/8/3QK3 w - -';
    expect(material(fen, 'white')).toBe(4);
    expect(material(fen, 'black')).toBe(-4);
    expect(materialSwing(fen, ['d1d5', 'a5d5'], 'white')).toBe(-9);
    // 3 meios-lances contam só o par completo
    expect(materialSwing(fen, ['d1a4', 'e8f7', 'a4a5'], 'white')).toBe(0);
    expect(materialSwing(fen, ['d1a4', 'e8f7', 'a4a5', 'f7e6'], 'white')).toBe(5);
  });
});

describe('diagnóstico: tipo de erro', () => {
  const fen = '4k3/8/8/r7/8/8/8/3QK3 w - -';
  const base = { fen, ply: 40, color: 'white' as const, played: 'e1e2', best: { cp: 0, pv: [] }, reply: [] };
  it('apuros de tempo primeiro', () => {
    expect(classify({ ...base, played: 'd1d5', reply: ['a5d5'], clock: 5, baseTime: 180 })).toBe('time');
    expect(classify({ ...base, clock: 40, baseTime: 600 })).not.toBe('time');
  });
  it('peça pendurada', () => expect(classify({ ...base, played: 'd1d5', reply: ['a5d5'] })).toBe('hanging'));
  it('tática falhada: ganho de material ou mate', () => {
    expect(classify({ ...base, best: { cp: 900, pv: ['d1a4', 'e8f7', 'a4a5', 'f7e6'] } })).toBe('tactic');
    expect(classify({ ...base, best: { cp: 9999, mate: 1, pv: ['d1d8'] } })).toBe('tactic');
  });
  it('abertura, final e meio-jogo', () => {
    expect(classify({ ...base, fen: START, ply: 12 })).toBe('opening');
    expect(classify(base)).toBe('endgame');
    expect(classify({ ...base, fen: START, ply: 30 })).toBe('middlegame');
  });
});

describe('diagnóstico: partida', () => {
  // armadilha: 3...Nd4 4.Nxe5? Qg5 5.Nxf7?? Qxg2 6.Rf1 Qxe4+ 7.Be2 Nf3#
  const moves = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'c6d4', 'f3e5', 'd8g5', 'e5f7', 'g5g2', 'h1f1', 'g2e4', 'c4e2', 'd4f3'];
  const fens = [START];
  for (const m of moves) fens.push(applyMove(fens[fens.length - 1], m)!.toFen);
  const rec: ChessComGameRecord = { url: 'g1', endTime: 5, color: 'white', result: 'loss', opening: 'Italiana', lastBookLine: '', moves };
  const evals = new Map<string, EngineLine[]>([
    [fens[8], [{ cp: 150, pv: ['e5g4'] }, { cp: 120, pv: ['c4f7'] }, { cp: -200, pv: ['d2d4'] }]],
    [fens[9], [{ cp: 500, pv: ['g5g2', 'h1f1', 'g2e4', 'c4e2', 'd4f3'] }]],
  ]);
  const evaluate: Evaluate = async (fen) => evals.get(fen) ?? [{ cp: 0, pv: [] }];

  it('encontra o erro e guarda os lances aceites', async () => {
    const found = await analyseGame(rec, evaluate, async () => true);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ key: 'g1|8', ply: 8, played: 'e5f7', best: ['e5g4', 'c4f7'], lastMove: 'd8g5', category: 'opening', hard: true, reply: ['g5g2', 'h1f1', 'g2e4', 'c4e2', 'd4f3'] });
    expect(found[0].loss).toBeGreaterThan(0.9);
  });

  it('um lance quase tão bom como o melhor não é erro', async () => {
    const e2 = new Map(evals);
    e2.set(fens[8], [{ cp: 150, pv: ['e5g4'] }, { cp: 140, pv: ['e5f7'] }]);
    expect(await analyseGame(rec, async (f) => e2.get(f) ?? [{ cp: 0, pv: [] }], async () => undefined)).toEqual([]);
  });

  it('posições já perdidas não contam', async () => {
    const lost: Evaluate = async (f) => (f === fens[8] ? [{ cp: -800, pv: ['e5g4'] }] : await evaluate(f, 0));
    expect(await analyseGame(rec, lost, async () => undefined)).toEqual([]);
  });

  it('o lance do adversário nunca é erro teu', async () => {
    expect(await analyseGame({ ...rec, color: 'black' }, evaluate, async () => undefined)).toEqual([]);
  });
});
