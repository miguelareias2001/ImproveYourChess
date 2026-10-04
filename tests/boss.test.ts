import { createEmptyCard, State } from 'ts-fsrs';
import { describe, expect, it } from 'vitest';
import {
  afterDuel, bossBoard, bossLife, duelPositions, duelReady, duelStatus, duelWon, hitsToday, MEMORIZED_DAYS, newBoss, reconcile, trendSince, type BossState,
} from '../src/lib/boss';
import type { Mistake } from '../src/lib/types';

const now = new Date('2026-10-04T12:00:00Z');
const T = now.getTime();
const DAY = 86400000;

/** Exercício; `stability` em dias (sem ela: novo); vencido se `due` já passou. */
const mk = (key: string, category: Mistake['category'], loss: number, stability?: number, due = new Date(T + 30 * DAY), gameUrl = 'g'): Mistake => ({
  key, fen: '8/8/8/8/8/8/8/K6k w - - 0 1', played: 'a1a2', best: ['a1b1'], pv: [], reply: [], category, loss,
  gameUrl, ply: 20, endTime: T, opening: 'Italiana', color: 'white', errors: 0,
  card: stability === undefined ? createEmptyCard(now) : { ...createEmptyCard(now), state: State.Review, stability, due, reps: 3 },
});
const tactic = { category: 'tactic' as const };

describe('vida de um chefe', () => {
  it('é a parte dos exercícios que ainda não sabes de cor; sobe se esqueceres', () => {
    const list = [mk('a', 'tactic', 1, 30), mk('b', 'tactic', 1, MEMORIZED_DAYS), mk('c', 'tactic', 1, 10), mk('d', 'tactic', 1), mk('h', 'hanging', 1)];
    expect(bossLife(list, tactic)).toBe(0.5);
    list[0] = mk('a', 'tactic', 1, 3); // falhou: a memória encolheu
    expect(bossLife(list, tactic)).toBe(0.75);
    expect(bossLife([], tactic)).toBe(0);
  });

  it('golpes de hoje: só os novos e os vencidos', () => {
    const list = [mk('n', 'tactic', 1), mk('v', 'tactic', 1, 5, new Date(T - DAY)), mk('f', 'tactic', 1, 5), mk('h', 'hanging', 1)];
    expect(hitsToday(list, tactic, now)).toBe(2);
  });

  it('chefes: os 3 padrões mais caros sem os de tempo; vencido um, entra o seguinte', () => {
    const list = [mk('t', 'time', 9), mk('a', 'tactic', 4), mk('b', 'hanging', 3), mk('c', 'endgame', 2), mk('d', 'middlegame', 1)];
    const b = bossBoard(list, [], new Map(), now);
    expect(b.active.map((r) => r.p.category)).toEqual(['tactic', 'hanging', 'endgame']);
    const won = new Map([['tactic|', { ...newBoss('tactic|'), defeatedAt: T - DAY, updatedAt: T - DAY }]]);
    const b2 = bossBoard(list.map((m) => (m.category === 'tactic' ? { ...m, card: { ...m.card, stability: 40 } } : m)), [], won, now);
    expect(b2.active.map((r) => r.p.category)).toEqual(['hanging', 'endgame', 'middlegame']);
    expect(b2.defeated.map((r) => r.p.category)).toEqual(['tactic']);
  });
});

describe('duelo', () => {
  it('abre abaixo de 20% de vida, com as 3 posições que mais custaram', () => {
    expect(duelReady(0.19)).toBe(true);
    expect(duelReady(0.2)).toBe(false);
    const list = [mk('a', 'tactic', 0.3), mk('b', 'tactic', 1.5), mk('c', 'tactic', 0.9), mk('d', 'tactic', 1.1), mk('h', 'hanging', 2)];
    expect(duelPositions(list, tactic).map((m) => m.key)).toEqual(['b', 'd', 'c']);
  });

  it('posição ganha se a probabilidade de ganhar não cair mais de 0,15 face ao melhor lance', () => {
    expect(duelWon(0, -80)).toBe(true);
    expect(duelWon(0, -90)).toBe(false);
    expect(duelWon(300, 250)).toBe(true);
    expect(duelWon(300, 10000)).toBe(true); // deu mate
    expect(duelWon(0, -10000)).toBe(false); // levou mate
  });

  it('ganhar 2 de 3 derrota o chefe; perder 2 acaba o duelo', () => {
    expect(duelStatus([true, false], 3)).toBe('playing');
    expect(duelStatus([true, false, true], 3)).toBe('won');
    expect(duelStatus([false, false], 3)).toBe('lost');
    expect(duelStatus([false], 1)).toBe('lost'); // padrão com uma só posição: tem de a ganhar
    let s: BossState = { ...newBoss('tactic|'), returned: true };
    s = afterDuel(s, true, 3, T);
    expect(s.defeatedAt).toBeUndefined();
    s = afterDuel(s, true, 3, T);
    expect(s).toEqual({ key: 'tactic|', duel: [true, true], defeatedAt: T, updatedAt: T });
  });
});

describe('confirmação e regresso', () => {
  // 10 partidas antes da derrota (5 erros táticos) e `after` depois (com `errs` erros)
  const setup = (after: number, errs: number) => {
    const games = [
      ...Array.from({ length: 10 }, (_, i) => ({ url: `b${i}`, endTime: T - (i + 1) * DAY })),
      ...Array.from({ length: after }, (_, i) => ({ url: `a${i}`, endTime: T + (i + 1) * DAY })),
    ];
    const list = [
      ...Array.from({ length: 5 }, (_, i) => mk(`b${i}`, 'tactic', 1, 40, undefined, `b${i}`)),
      ...Array.from({ length: errs }, (_, i) => mk(`a${i}`, 'tactic', 1, 40, undefined, `a${i}`)),
    ];
    return { games, list, s: { ...newBoss('tactic|'), duel: [true, true], defeatedAt: T, updatedAt: T } as BossState };
  };

  it('troféu dourado: menos erros em pelo menos 10 partidas jogadas depois da derrota', () => {
    const { games, list, s } = setup(10, 1);
    expect(trendSince(list, games, tactic, T)).toEqual({ before: 5, after: 1, games: 10 });
    expect(reconcile(s, list, games, tactic, T + 20 * DAY)).toMatchObject({ gold: true, defeatedAt: T });
    const few = setup(9, 0);
    expect(reconcile(few.s, few.list, few.games, tactic)).toBe(few.s); // ainda não há 10 partidas
    const same = setup(10, 5);
    expect(reconcile(same.s, same.list, same.games, tactic)).toBe(same.s); // igual: fica cinzento
  });

  it('volta se a memória se perder (vida acima de 50%) ou se errares mais nas partidas', () => {
    const { games, list, s } = setup(0, 0);
    expect(reconcile(s, list, games, tactic)).toBe(s);
    const forgot = list.map((m, i) => (i < 3 ? { ...m, card: { ...m.card, stability: 2 } } : m)); // 3 de 5 esquecidos
    expect(reconcile(s, forgot, games, tactic, T + DAY)).toEqual({ key: 'tactic|', duel: [], returned: true, updatedAt: T + DAY });
    const half = list.map((m, i) => (i < 2 ? { ...m, card: { ...m.card, stability: 2 } } : m)); // 2 de 5: ainda não
    expect(reconcile(s, half, games, tactic)).toBe(s);
    const worse = setup(10, 8);
    expect(reconcile({ ...worse.s, gold: true }, worse.list, worse.games, tactic, T + DAY)).toEqual({ key: 'tactic|', duel: [], returned: true, updatedAt: T + DAY });
    // fica com a vida que a memória justifica
    expect(bossBoard(forgot, games, new Map([['tactic|', s]]), now).active[0]).toMatchObject({ life: 0.6, s: { returned: true } });
  });
});
