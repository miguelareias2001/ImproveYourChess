import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web';
import { describe, expect, it } from 'vitest';
import { decode, encode, legalUcis, moveIndex, winProb } from '../src/lib/maia';
import { START_FEN } from '../src/lib/fen';

describe('maia: entrada', () => {
  it('brancas a jogar: casa = fila*8 + coluna, canais P N B R Q K p n b r q k', () => {
    const t = encode(START_FEN);
    expect(t[4 * 12 + 5]).toBe(1); // Ke1
    expect(t[(7 * 8 + 3) * 12 + 10]).toBe(1); // qd8
    expect(t[(1 * 8 + 0) * 12 + 0]).toBe(1); // Pa2
    expect(t.reduce((a, b) => a + b, 0)).toBe(32);
  });

  it('pretas a jogar: espelha as filas e troca as cores', () => {
    const t = encode('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    expect(t[4 * 12 + 5]).toBe(1); // o rei preto (e8) passa a "K" em e1
    expect(t[(4 * 8 + 4) * 12 + 6]).toBe(1); // o peão branco de e4 passa a "p" em e5
    expect(t[(7 * 8 + 4) * 12 + 11]).toBe(1); // o rei branco passa a "k" em e8
  });

  it('índices de lances, como no maia-platform-frontend', () => {
    expect(moveIndex('a1a2', false)).toBe(8);
    expect(moveIndex('e2e4', false)).toBe(12 * 64 + 28);
    expect(moveIndex('e7e5', true)).toBe(12 * 64 + 28); // espelhado = e2e4
    expect(moveIndex('a7a8q', false)).toBe(4096);
    expect(moveIndex('a7b8n', false)).toBe(4103);
    expect(moveIndex('h2g1r', true)).toBe(4096 + (7 * 8 + 6) * 4 + 1);
  });

  it('lances legais em UCI standard: roque e1g1 e as 4 promoções', () => {
    expect(legalUcis('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1')).toEqual(expect.arrayContaining(['e1g1', 'e1c1']));
    expect(legalUcis('8/P6k/8/8/8/8/8/K7 w - - 0 1').filter((m) => m.startsWith('a7'))).toEqual(['a7a8q', 'a7a8r', 'a7a8b', 'a7a8n']);
    expect(legalUcis(START_FEN)).toHaveLength(20);
  });

  it('saída: softmax só sobre os legais; vitória + ½ empate', () => {
    const logits = new Float32Array(4352);
    logits[moveIndex('e2e5', false)] = 50; // ilegal: não conta
    logits[moveIndex('e2e4', false)] = 2;
    logits[moveIndex('d2d4', false)] = 1;
    const p = decode(logits, START_FEN);
    expect(p).toHaveLength(20);
    expect(p[0].uci).toBe('e2e4');
    expect(p.reduce((a, m) => a + m.p, 0)).toBeCloseTo(1);
    expect(winProb([0, 0, 0])).toBeCloseTo(0.5);
    expect(winProb([-10, -10, 10])).toBeCloseTo(1);
  });
});

describe('maia: modelo real (5M fp16)', () => {
  it('prevê lances humanos e respeita o rating', async () => {
    ort.env.wasm.numThreads = 1;
    const s = await ort.InferenceSession.create(readFileSync('public/engine/maia3-5m.fp16.onnx'), { executionProviders: ['wasm'], graphOptimizationLevel: 'basic' });
    const run = async (fen: string, elo: number) => {
      const r = await s.run({ tokens: new ort.Tensor('float32', encode(fen), [1, 64, 12]), elo_self: new ort.Tensor('float32', [elo], [1]), elo_oppo: new ort.Tensor('float32', [elo], [1]) });
      return { policy: decode(r.logits_move.data as Float32Array, fen), win: winProb(r.logits_value.data as Float32Array) };
    };
    const start = await run(START_FEN, 1500);
    expect(['e2e4', 'd2d4']).toContain(start.policy[0].uci);
    const black = await run('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', 1500);
    expect(black.policy[0].uci).toBe('e7e5');
    // Mate do pastor: Dxf7# é mais provável a 2200 do que a 1100.
    const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const [weak, strong] = [await run(fen, 1100), await run(fen, 2200)];
    expect(weak.policy[0].uci).toBe('h5f7');
    expect(strong.policy[0].p).toBeGreaterThan(weak.policy[0].p);
    expect(strong.win).toBeGreaterThan(0.7);
  }, 30000);
});
