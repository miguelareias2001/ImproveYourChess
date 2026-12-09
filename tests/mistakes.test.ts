import { createEmptyCard, State } from 'ts-fsrs';
import { describe, expect, it } from 'vitest';
import { applyMove, START } from '../src/lib/fen';
import { CATEGORY, explainMistake } from '../src/lib/mistakeExplain';
import { patternMemory, patternQueue, patternTitle, patternTrend, topPatterns, trendDir, trendText } from '../src/lib/patterns';
import { MistakeSession } from '../src/lib/session';
import { interleave, mistakeQueue } from '../src/lib/srs';
import type { Mistake } from '../src/lib/types';

// 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4 4.Nxe5 Qg5: 5.Nxf7?? Qxg2 6.Rf1 Qxe4+ 7.Be2 Nf3#
let fen = START;
for (const uci of ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'c6d4', 'f3e5', 'd8g5']) fen = applyMove(fen, uci)!.toFen;

const now = new Date('2026-10-03T12:00:00Z');
const trap: Mistake = {
  key: 'g|8', fen, lastMove: 'd8g5', played: 'e5f7', best: ['e5g4', 'c4f7'], pv: ['e5g4', 'd7d5'],
  reply: ['g5g2', 'h1f1', 'g2e4', 'c4e2', 'd4f3'], category: 'opening', loss: 1.2, hard: true,
  gameUrl: 'g', ply: 8, endTime: now.getTime(), opening: 'Italiana', color: 'white', card: createEmptyCard(now), errors: 0,
};
const mk = (key: string, category: Mistake['category'], loss: number, due?: Date): Mistake => ({
  ...trap, key, category, loss,
  card: due ? { ...createEmptyCard(now), state: State.Review, due, stability: 5, reps: 1 } : createEmptyCard(now),
});

describe('fila de exercícios', () => {
  it('alterna os grupos', () => {
    expect(interleave(['a1', 'a2', 'a3', 'b1', 'c1', 'c2'], (s) => s[0])).toEqual(['a1', 'b1', 'c1', 'a2', 'c2', 'a3']);
  });

  it('vencidos + novos até ao limite (os mais caros primeiro), tipos alternados', () => {
    const list = [
      mk('t1', 'tactic', 0.3), mk('t2', 'tactic', 0.9), mk('h1', 'hanging', 0.5),
      mk('d1', 'tactic', 0.4, new Date('2026-10-01')), mk('f1', 'endgame', 0.4, new Date('2026-12-01')),
    ];
    expect(mistakeQueue(list, now, 2).map((m) => m.key)).toEqual(['d1', 'h1', 't2']);
    expect(mistakeQueue(list, now, 0).map((m) => m.key)).toEqual(['d1']);
  });
});

describe('sessão de exercícios', () => {
  it('certo à primeira: avalia e termina o exercício', async () => {
    const saved: [string, boolean, boolean][] = [];
    const s = new MistakeSession({ retention: 0.9, now: () => now, save: (m, ok, wasNew) => { saved.push([m.key, ok, wasNew]); } }, [trap]);
    expect(s.startLine()).toBe(true);
    expect(s.lastMove).toBe('d8g5');
    expect(s.step()).toMatchObject({ type: 'quiz' });
    expect(s.quiz!.isNew).toBe(false); // sem setas antes de responder
    expect(await s.answer('c4f7')).toMatchObject({ kind: 'correct', graded: true }); // lance aceite que não é o melhor
    expect(s.step()).toEqual({ type: 'end' });
    expect(saved).toEqual([['g|8', true, true]]);
    expect(s.startLine()).toBe(false);
  });

  it('errado: Again uma vez e volta no fim sem contar outra vez', async () => {
    const saved: boolean[] = [];
    const s = new MistakeSession({ retention: 0.9, now: () => now, save: (_m, ok) => { saved.push(ok); } }, [trap]);
    s.startLine();
    s.step();
    expect(await s.answer('e5f7')).toMatchObject({ kind: 'wrong', graded: true });
    expect(await s.answer('a2a3')).toMatchObject({ kind: 'wrong', graded: false });
    expect(await s.answer('e5g4')).toMatchObject({ kind: 'correct', graded: false });
    expect(s.mistake!.errors).toBe(1);
    expect(s.startLine()).toBe(true); // repetição
    s.step();
    expect(await s.answer('e5g4')).toMatchObject({ kind: 'correct', graded: false });
    expect(saved).toEqual([false]);
    expect(s.startLine()).toBe(false);
  });
});

describe('explicação do erro', () => {
  it('diz o mate que o teu lance permitia, o melhor lance e se era difícil', () => {
    expect(explainMistake(trap)).toBe(
      'Na partida jogaste Nxf7 e o adversário tinha mate, a começar por Qxg2. Ng4 era o melhor lance. ' +
      'Difícil para o teu nível: poucos jogadores do teu rating encontram este lance.',
    );
  });

  it('material perdido, material ganho e pouco tempo', () => {
    const f = '4k3/8/8/r7/8/8/8/3QK3 w - -';
    const m: Mistake = { ...trap, fen: f, played: 'd1d5', reply: ['a5d5'], best: ['d1a4'], pv: ['d1a4', 'e8f7', 'a4a5', 'f7e6'], category: 'time', hard: false };
    expect(explainMistake(m)).toBe('Na partida jogaste Qd5: depois de Rxd5 perdias a dama. Qa4+ ganhava uma torre. Tinhas pouco tempo no relógio.');
    expect(CATEGORY.time).toBe('Pouco tempo');
  });
});

describe('padrões que mais custam', () => {
  const op = (key: string, opening: string, loss: number): Mistake => ({ ...mk(key, 'opening', loss), opening });
  const list = [
    mk('t1', 'tactic', 0.5), mk('t2', 'tactic', 0.4), mk('h1', 'hanging', 0.7),
    op('o1', 'Italiana', 0.3), op('o2', 'Siciliana', 0.6), op('o3', 'Siciliana', 0.5), mk('e1', 'endgame', 0.2),
  ];

  it('soma as perdas por tipo; a abertura separa-se pelo nome', () => {
    const top = topPatterns(list);
    expect(top.map((p) => [p.category, p.opening, p.count])).toEqual([
      ['opening', 'Siciliana', 2], ['tactic', undefined, 2], ['hanging', undefined, 1],
    ]);
    expect(patternTitle(top[0])).toBe('Abertura: Siciliana');
    expect(patternTitle({ category: 'opening' })).toBe(CATEGORY.opening); // o tipo inteiro (Erros por tipo)
  });

  it('um lance raro para o teu nível pesa menos', () => {
    const easy = { ...mk('h2', 'hanging', 0.5), hard: false };
    expect(topPatterns([mk('t1', 'tactic', 1), easy])[0].category).toBe('hanging'); // 1 × 0,3 < 0,5
    expect(mistakeQueue([mk('t1', 'tactic', 1), easy], now, 1).map((m) => m.key)).toEqual(['h2']);
  });

  it('tendência: erros por 10 partidas, as mais recentes contra as anteriores', () => {
    const games = Array.from({ length: 31 }, (_, i) => ({ url: `g${i}`, endTime: 1000 - i })); // g0 é a mais recente
    const at = (key: string, url: string) => ({ ...mk(key, 'tactic', 0.5), gameUrl: url });
    const list = [at('a', 'g1'), at('b', 'g16'), at('c', 'g17'), at('d', 'g18'), at('e', 'g30'), { ...at('f', 'g2'), category: 'endgame' as const }];
    const t = patternTrend(list, games, { category: 'tactic' })!;
    expect(t).toEqual({ before: 2, after: 10 / 15, games: 15 }); // g30 fica de fora (só 15 de cada lado)
    expect(trendText(t)).toBe('2,0 → 0,7 por 10 partidas');
    expect(trendDir(t)).toBe(1);
    expect(patternTrend(list, games.slice(0, 19), { category: 'tactic' })).toBeUndefined();
  });

  it('treinar um padrão: só esse padrão, vencidos e novos primeiro', () => {
    const later = mk('t3', 'tactic', 0.9, new Date('2026-12-01'));
    expect(patternQueue([...list, later], { category: 'tactic' }, now).map((m) => m.key)).toEqual(['t1', 't2', 't3']);
    expect(patternQueue(list, { category: 'opening', opening: 'Siciliana' }, now).map((m) => m.key)).toEqual(['o2', 'o3']);
  });

  it('memorizados: estabilidade FSRS de pelo menos 21 dias; desce se esqueceres', () => {
    const st = (key: string, stability?: number, category: Mistake['category'] = 'tactic'): Mistake =>
      ({ ...mk(key, category, 1), card: stability === undefined ? createEmptyCard(now) : { ...createEmptyCard(now), state: State.Review, stability, reps: 3 } });
    const mine = [st('a', 30), st('b', 21), st('c', 10), st('d'), st('h', 40, 'hanging')];
    expect(patternMemory(mine, { category: 'tactic' })).toEqual({ memorized: 2, total: 4 });
    mine[0] = st('a', 3); // falhou: a memória encolheu
    expect(patternMemory(mine, { category: 'tactic' })).toEqual({ memorized: 1, total: 4 });
    expect(patternMemory(mine, { category: 'endgame' })).toEqual({ memorized: 0, total: 0 });
  });
});
