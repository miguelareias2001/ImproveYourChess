import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web';
import { describe, expect, it } from 'vitest';
import { decode, eloCategory, encode, MOVE_COUNT, moveIndex, winProb } from '../src/lib/maia';
import { START_FEN } from '../src/lib/fen';

describe('maia: entrada', () => {
  it('brancas a jogar: plano*64 + fila*8 + coluna, planos P N B R Q K p n b r q k, vez, roques, en passant', () => {
    const t = encode(START_FEN);
    expect(t[5 * 64 + 4]).toBe(1); // Ke1
    expect(t[10 * 64 + 7 * 8 + 3]).toBe(1); // qd8
    expect(t[0 * 64 + 1 * 8 + 0]).toBe(1); // Pa2
    expect(t.slice(0, 12 * 64).reduce((a, b) => a + b, 0)).toBe(32);
    expect(t.slice(12 * 64, 17 * 64).every((v) => v === 1)).toBe(true); // vez e os 4 roques
    expect(t.slice(17 * 64).every((v) => v === 0)).toBe(true);
  });

  it('pretas a jogar: espelha as filas e troca as cores (também roques e en passant)', () => {
    const t = encode('rnbqkbnr/pppp1ppp/8/8/3Pp3/8/PPP1PPPP/RNBQKBNR b Kq d3 0 3');
    expect(t[5 * 64 + 4]).toBe(1); // o rei preto (e8) passa a "K" em e1
    expect(t[6 * 64 + 4 * 8 + 3]).toBe(1); // o peão branco de d4 passa a "p" em d5
    expect(t[12 * 64]).toBe(1); // vez: sempre de quem joga
    expect([13, 14, 15, 16].map((p) => t[p * 64])).toEqual([0, 1, 1, 0]); // q das pretas passa a Q, K das brancas a k
    expect(t[17 * 64 + 5 * 8 + 3]).toBe(1); // en passant d3 → d6
  });

  it('categorias de rating: <1100, de 100 em 100, ≥2000', () => {
    expect([600, 1099, 1100, 1550, 1999, 2000, 2800].map(eloCategory)).toEqual([0, 0, 1, 5, 9, 10, 10]);
  });

  it('índices de lances, como no maia2', () => {
    expect(MOVE_COUNT).toBe(1880);
    expect(moveIndex('a1h8', false)).toBe(0);
    expect(moveIndex('e2e4', false)).toBe(311);
    expect(moveIndex('e7e5', true)).toBe(311); // espelhado = e2e4
    expect(moveIndex('e1g1', false)).toBe(112); // roque = lance do rei
    expect(moveIndex('a7a8q', false)).toBe(1792);
    expect(moveIndex('h7g8n', false)).toBe(1879);
    expect(moveIndex('b2a1r', true)).toBe(moveIndex('b7a8r', false));
  });

  it('saída: softmax só sobre os legais; valor -1..1 → probabilidade de ganhar', () => {
    const logits = new Float32Array(MOVE_COUNT);
    logits[moveIndex('e2e5', false)] = 50; // ilegal: não conta
    logits[moveIndex('e2e4', false)] = 2;
    logits[moveIndex('d2d4', false)] = 1;
    const p = decode(logits, START_FEN);
    expect(p).toHaveLength(20);
    expect(p[0].uci).toBe('e2e4');
    expect(p.reduce((a, m) => a + m.p, 0)).toBeCloseTo(1);
    expect(winProb(0)).toBeCloseTo(0.5);
    expect(winProb(1.3)).toBe(1);
  });
});

describe('maia: modelo real (Maia-2 rapid int8)', () => {
  it('prevê lances humanos e respeita o rating', async () => {
    ort.env.wasm.numThreads = 1;
    const s = await ort.InferenceSession.create(readFileSync('public/engine/maia2-rapid.int8.onnx'), { executionProviders: ['wasm'], graphOptimizationLevel: 'basic' });
    const run = async (fen: string, elo: number) => {
      const cat = new ort.Tensor('int64', [BigInt(eloCategory(elo))], [1]);
      const r = await s.run({ board: new ort.Tensor('float32', encode(fen), [1, 18, 8, 8]), elo_self: cat, elo_oppo: cat });
      return { policy: decode(r.logits_move.data as Float32Array, fen), win: winProb((r.value.data as Float32Array)[0]) };
    };
    // O Maia-2 não foi treinado nos 10 primeiros meios-lances: posições a partir daí.
    const qgd = await run('rnbq1rk1/ppp1bppp/4pn2/3p2B1/2PP4/2N1P3/PP3PPP/R2QKBNR w KQ - 1 6', 1500);
    expect(qgd.policy[0].uci).toBe('g1f3');
    const najdorf = await run('rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6', 1500);
    expect(najdorf.policy[0].uci).toBe('e7e5');
    // Mate no corredor: mais provável a 2000 do que a 1000.
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 30';
    const [weak, strong] = [await run(fen, 1000), await run(fen, 2000)];
    expect(weak.policy[0].uci).toBe('d1d8');
    expect(strong.policy[0].p).toBeGreaterThan(weak.policy[0].p);
    expect(strong.win).toBeGreaterThan(0.9);
  }, 30000);
});
