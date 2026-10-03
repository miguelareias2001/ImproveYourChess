import { describe, expect, it } from 'vitest';
import { parsePgn } from '../src/lib/pgn';
import { gamesToMoves, RepGraph } from '../src/lib/repertoire';
import { makeLine, nextStep, advance, weightedPick } from '../src/lib/drill';
import { mergeCandidates, pickPractical, markPunishable } from '../src/lib/candidates';
import { compareGame, opponentMoveCounts, readGame, type ApiGame } from '../src/lib/chesscom';
import { buildQueue, gradeCard, newSrsCard, isNew } from '../src/lib/srs';
import { START, applyMove } from '../src/lib/fen';

const graphOf = (pgn: string, color: 'white' | 'black') => new RepGraph(color, gamesToMoves(parsePgn(pgn), 'r', color));

describe('drill', () => {
  const g = graphOf('1. e4 e5 (1... c5 2. Nf3 d6 3. d4) 2. Nf3 Nc6 3. Bb5 *', 'white');

  it('segue o caminho até ao alvo com auto-lances e pergunta no alvo', () => {
    const target = applyMove(applyMove(START, 'e4')!.toFen, 'c5')!.toFen; // posição após 1.e4 c5
    const ctx = makeLine(g, target, new Set([target]))!;
    let fen = START;
    const seen: string[] = [];
    for (let i = 0; i < 10; i++) {
      const s = nextStep(g, fen, ctx);
      if (s.type === 'end') break;
      if (s.type === 'quiz') { seen.push(`quiz:${s.expected.map((e) => e.san).join('/')}`); break; }
      const edge = s.type === 'auto' ? s.edge : s.options[0];
      seen.push(`${s.type}:${edge.san}`);
      advance(ctx, fen, edge);
      fen = edge.toFen;
    }
    expect(seen).toEqual(['auto:e4', 'opponent:c5', 'quiz:Nf3']);
  });

  it('pergunta cartões em fila pelo caminho e termina quando não há mais fila', () => {
    const afterE5 = applyMove(applyMove(START, 'e4')!.toFen, 'e5')!.toFen;
    const ctx = makeLine(g, afterE5, new Set([START, afterE5]))!;
    expect(nextStep(g, START, ctx).type).toBe('quiz');
    advance(ctx, START, g.edges(START)[0]);
    ctx.queued.delete(START);
    const s = nextStep(g, g.edges(START)[0].toFen, ctx);
    expect(s).toMatchObject({ type: 'opponent' });
  });

  it('weightedPick respeita pesos', () => {
    const counts = { a: 0, b: 0 };
    let x = 0;
    const rnd = () => ((x = (x + 0.137) % 1));
    for (let i = 0; i < 1000; i++) counts[weightedPick(['a', 'b'] as const, (k) => (k === 'a' ? 9 : 1), rnd)]++;
    expect(counts.a).toBeGreaterThan(800);
  });
});

describe('srs', () => {
  it('fila respeita limite de novos e prioridades', () => {
    const now = new Date();
    const cards = Array.from({ length: 5 }, (_, i) => newSrsCard(`f${i}`, 'e2e4', now));
    cards[4].priority = 1;
    const q = buildQueue(cards, now, 2, () => 0);
    expect(q.fresh.map((c) => c.fen)).toEqual(['f4', 'f0', 'f1']);
    expect(q.newAvailable).toBe(5);
  });

  it('erro conta e reagenda para breve', () => {
    const now = new Date();
    let c = newSrsCard('x', 'e2e4', now);
    c = gradeCard(c, true, 0.9, now);
    expect(isNew(c)).toBe(false);
    const later = new Date(now.getTime() + 3600e3);
    c = gradeCard(c, false, 0.9, later);
    expect(c.errors).toBe(1);
    expect(+new Date(c.card.due) - +later).toBeLessThan(3600e3);
  });
});

describe('candidatos', () => {
  const ex = {
    white: 0, draws: 0, black: 0,
    moves: [
      { uci: 'e2e4', san: 'e4', white: 500, draws: 100, black: 400 },
      { uci: 'd2d4', san: 'd4', white: 560, draws: 100, black: 340 },
      { uci: 'g1f3', san: 'Nf3', white: 100, draws: 20, black: 80 },
      { uci: 'g2g4', san: 'g4', white: 30, draws: 5, black: 65 },
    ],
  };
  const ev = { depth: 40, pvs: [{ moves: 'e2e4 e7e5', cp: 30 }, { moves: 'd2d4 d7d5', cp: 20 }, { moves: 'g1f3 d7d5', cp: 25 }] };

  it('prático = melhor pontuação dentro da margem e com amostra mínima', () => {
    const c = mergeCandidates(START, ex, ev, new Map([['g2g4', { depth: 30, pvs: [{ moves: 'd7d5', cp: -90 }] }]]));
    const p = pickPractical(c, 30, 200);
    expect(p?.san).toBe('d4');
    expect(c.find((x) => x.san === 'g4')!.lossCp).toBe(120);
    // Nf3 tem 200 partidas e 25cp — dentro, mas pontuação menor
    expect(pickPractical(c, 5, 200)?.san).toBe('e4');
  });

  it('marca erros comuns do adversário', () => {
    const c = mergeCandidates(START, ex, ev, new Map([['g2g4', { depth: 30, pvs: [{ moves: 'd7d5', cp: -90 }] }]]));
    expect(markPunishable(c, 100, 0.04).map((x) => x.san)).toEqual(['g4']);
  });

  it('avaliação vista pelas pretas', () => {
    const fen = applyMove(START, 'e4')!.toFen;
    const c = mergeCandidates(fen, null, { depth: 30, pvs: [{ moves: 'c7c5', cp: 30 }, { moves: 'e7e5', cp: 25 }] });
    expect(c.find((x) => x.san === 'e5')!.evalCp).toBe(-25);
    expect(c.find((x) => x.san === 'c5')!.lossCp).toBe(5);
  });
});

describe('chess.com', () => {
  const graphs = { white: graphOf('1. e4 e5 2. Nf3 *', 'white'), black: graphOf('1. e4 c5 2. Nf3 d6 *', 'black') };
  const game = (pgn: string, white = 'Me', black = 'Opp'): ApiGame => ({ url: `u${Math.random()}`, pgn, end_time: 1, rules: 'chess', white: { username: white, result: 'win' }, black: { username: black, result: 'checkmated' } });
  const analyzeGame = (g: ApiGame, user: string, gr: typeof graphs) => compareGame(readGame(g, user)!, gr);

  it('deteta desvio próprio', () => {
    const r = analyzeGame(game('1. e4 e5 2. Bc4 Nc6 *'), 'me', graphs)!;
    expect(r.deviation).toMatchObject({ played: 'Bc4', expected: ['Nf3'], line: '1. e4 e5' });
    expect(r.result).toBe('win');
  });

  it('deteta lacuna do adversário', () => {
    const r = analyzeGame(game('1. e4 c5 2. c3 d5 *', 'Opp', 'Me'), 'me', graphs)!;
    expect(r.color).toBe('black');
    expect(r.gap).toMatchObject({ played: 'c3', line: '1. e4 c5 2. c3' });
    expect(r.deviation).toBeUndefined();
  });

  it('fim do repertório não é desvio', () => {
    const r = analyzeGame(game('1. e4 e5 2. Nf3 Nc6 3. Bb5 *'), 'me', graphs)!;
    expect(r.deviation).toBeUndefined();
    expect(r.gap).toBeUndefined();
    expect(r.lastBookLine).toBe('1. e4 e5 2. Nf3');
  });

  it('só lê a abertura (40 meios-lances)', () => {
    const long = Array.from({ length: 30 }, (_, i) => (i % 2 ? `${i + 1}. Ng1 Ng8` : `${i + 1}. Nf3 Nf6`)).join(' ');
    expect(readGame(game(`${long} *`), 'me')!.main).toHaveLength(40);
  });

  it('guarda a partida inteira, os relógios e o tempo inicial', () => {
    const g = game('[TimeControl "180+2"]\n\n1. e4 {[%clk 0:03:01.9]} 1... e5 {[%clk 0:02:59]} 2. Nf3 {[%clk 0:02:58.5]} *');
    g.black.rating = 1500;
    const { rec } = readGame(g, 'me')!;
    expect(rec).toMatchObject({ moves: ['e2e4', 'e7e5', 'g1f3'], clocks: [181.9, 179, 178.5], baseTime: 180, oppRating: 1500 });
    expect(readGame(game('[TimeControl "1/86400"]\n\n1. e4 e5 *'), 'me')!.rec).toMatchObject({ baseTime: undefined, clocks: undefined });
  });

  it('conta os lances dos teus adversários por posição', () => {
    const recs = ['1. e4 e5 2. Nf3 Nc6 *', '1. e4 e5 2. Nf3 Nc6 *', '1. e4 c5 *'].map((p) => analyzeGame(game(p), 'me', graphs)!);
    recs.push(analyzeGame(game('1. e4 e5 *', 'Opp', 'Me'), 'me', graphs)!); // eu de pretas: 1.e4 é do adversário
    const counts = opponentMoveCounts(recs);
    const afterE4 = applyMove(START, 'e4')!.toFen;
    expect(Object.fromEntries(counts.get(afterE4)!)).toEqual({ e7e5: 2, c7c5: 1 });
    expect(Object.fromEntries(counts.get(START)!)).toEqual({ e2e4: 1 });
  });
});

describe('learn ahead', () => {
  it('antecipa cartões em aprendizagem quando nada está em atraso', () => {
    const now = new Date();
    const c = gradeCard(newSrsCard('x', 'e2e4', now), true, 0.9, now); // aprendizagem, vence em minutos
    expect(buildQueue([c], now, 0, () => 0).due).toHaveLength(0);
    expect(buildQueue([c], now, 0, () => 0, 20 * 60e3).due).toHaveLength(1);
  });
});

describe('roque', () => {
  it('rei para a torre e rei duas casas dão o mesmo lance', () => {
    const fen = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'].reduce((f, s) => applyMove(f, s)!.toFen, START);
    expect(applyMove(fen, 'e1h1')!.uci).toBe('e1g1');
    expect(applyMove(fen, 'e1g1')!.uci).toBe('e1g1');
    expect(applyMove(fen, 'e1h1')!.san).toBe('O-O');
  });
});
