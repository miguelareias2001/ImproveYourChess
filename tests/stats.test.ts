import { describe, expect, it } from 'vitest';
import { applyMove, START } from '../src/lib/fen';
import type { Lesson } from '../src/lib/lessons';
import { cardKey } from '../src/lib/repertoire';
import { newSrsCard, State } from '../src/lib/srs';
import {
  activity, bestStreak, departures, lineErrorRates, matchRepertoire, moveLabel, plyCount, ratingSeries,
  repertoireProgress, resultsByColor, score, trainingImpact, trainingWeeks, weeklyAccuracy,
} from '../src/lib/stats';
import type { ChessComGameRecord, Repertoire, ReviewLogEntry, SrsCard } from '../src/lib/types';

const DAY = 86_400_000;
const now = new Date(2026, 9, 2, 15); // sexta-feira, 2 out 2026
const at = (daysAgo: number, h = 12) => new Date(2026, 9, 2 - daysAgo, h).getTime();
const log = (daysAgo: number, correct = true, wasNew = false, cardKey = 'k'): ReviewLogEntry => ({ cardKey, ts: at(daysAgo), correct, wasNew });

const game = (p: Partial<ChessComGameRecord>): ChessComGameRecord => ({ url: Math.random().toString(), endTime: at(1), color: 'white', result: 'win', opening: 'Italian Game', lastBookLine: '', ...p });

describe('estatísticas de treino', () => {
  it('atividade: conta respostas por dia nos últimos 90 dias, hoje no fim', () => {
    const a = activity([log(0), log(0), log(3), log(200)], 90, now);
    expect(a).toHaveLength(90);
    expect(a[89].n).toBe(2);
    expect(a[86].n).toBe(1);
    expect(a.reduce((s, d) => s + d.n, 0)).toBe(3);
  });

  it('maior sequência de dias seguidos em todo o histórico', () => {
    expect(bestStreak([])).toBe(0);
    expect(bestStreak([log(0), log(1), log(5), log(6), log(7), log(8), log(8)])).toBe(4);
  });

  it('precisão por semana: só revisões, semanas a começar à segunda', () => {
    const w = weeklyAccuracy([log(0), log(0, false), log(0, false, true), log(3), log(5, false), log(100)], 4, now);
    expect(w).toHaveLength(4);
    expect(new Date(w[3].start).getDay()).toBe(1);
    expect(w[3]).toMatchObject({ answers: 3, correct: 2 }); // seg 28 set até hoje (o novo não conta)
    expect(w[2]).toMatchObject({ answers: 1, correct: 0 }); // 5 dias atrás = domingo da semana anterior
    expect(w[0].answers).toBe(0);
  });

  it('minutos por semana e tipo (pausas contam no máximo 2 min) e o rating no fim de cada semana', () => {
    const t = (daysAgo: number, min: number, kind?: ReviewLogEntry['kind']): ReviewLogEntry => ({ cardKey: 'k', ts: at(daysAgo) + min * 60_000, correct: true, wasNew: false, kind });
    const logs = [t(0, 0), t(0, 1), t(0, 1.5, 'mistake'), t(0, 30, 'play'), t(0, 31, 'play'), t(8, 0), t(8, 2, 'mistake')];
    const w = trainingWeeks(logs, [{ t: at(20), r: 1100 }, { t: at(9), r: 1150 }, { t: at(1), r: 1200 }], 3, now);
    expect(w.map((x) => [x.opening, x.mistake, x.play, x.rating])).toEqual([[0, 0, 0, 1100], [0, 2, 0, 1150], [3, 0.5, 3, 1200]]); // a 1.ª resposta de cada sessão conta 2 min
  });

  it('progresso: aprendidos, por aprender e dias que faltam ao ritmo das últimas 2 semanas', () => {
    const mk = (state: State, introducedAt?: number): SrsCard => ({ ...newSrsCard(START, Math.random().toString()), card: { ...newSrsCard(START, 'x').card, state }, introducedAt });
    const cards = [
      ...Array.from({ length: 7 }, () => mk(State.Review, now.getTime() - 3 * DAY)),
      mk(State.Learning, now.getTime() - DAY),
      mk(State.Review, now.getTime() - 60 * DAY),
      ...Array.from({ length: 10 }, () => mk(State.New)),
    ];
    const p = repertoireProgress(cards, now);
    expect(p).toMatchObject({ total: 19, learned: 8, learning: 1, fresh: 10, pace: 8 / 14 });
    expect(p.daysLeft).toBe(Math.ceil(10 / (8 / 14)));
    expect(repertoireProgress([mk(State.New)], now).daysLeft).toBeNull();
    expect(repertoireProgress([mk(State.Review)], now).daysLeft).toBe(0);
  });

  it('taxa de erro por linha: conta as revisões aos lances que a linha ensina', () => {
    const lesson = (id: string, newKeys: string[]) => ({ id, newKeys } as Lesson);
    const logs = [
      ...Array.from({ length: 6 }, (_, i) => log(i, i < 3, false, 'a')), // 50% erro
      ...Array.from({ length: 5 }, (_, i) => log(i, true, false, 'b')), // 0% erro
      log(0, false, true, 'b'), // novo: não conta
      log(0, false, false, 'c'), // poucas respostas
    ];
    const r = lineErrorRates([
      { repId: 'r', repName: 'Italiana', lesson: lesson('1', ['a']) },
      { repId: 'r', repName: 'Italiana', lesson: lesson('2', ['b']) },
      { repId: 'r', repName: 'Italiana', lesson: lesson('3', ['c']) },
    ], logs);
    expect(r.map((x) => [x.lesson.id, x.rate])).toEqual([['1', 0.5], ['2', 0]]);
  });
});

describe('estatísticas das partidas', () => {
  it('resultados por cor e pontuação', () => {
    const r = resultsByColor([game({ result: 'win' }), game({ result: 'draw' }), game({ result: 'loss', color: 'black' })]);
    expect(r.white).toEqual({ n: 2, w: 1, d: 1, l: 0 });
    expect(score(r.white)).toBe(0.75);
    expect(score(r.black)).toBe(0);
  });

  it('lances: contagem de meios-lances e etiqueta', () => {
    expect(plyCount('1. e4 e5 2. Nf3')).toBe(3);
    expect(plyCount('')).toBe(0);
    expect(moveLabel(6, 'c5')).toBe('3...c5');
    expect(moveLabel(7, 'Bb5')).toBe('4.Bb5');
  });

  it('onde sais da teoria: teu desvio, do adversário ou fim do repertório', () => {
    const e4 = applyMove(START, 'e4')!.toFen;
    const gap = { fen: e4, played: 'c5', line: '1. e4 c5' };
    const d = departures([
      game({ gap, result: 'loss' }),
      game({ gap, result: 'loss' }),
      game({ gap, result: 'win' }),
      game({ deviation: { fen: START, played: 'd4', expected: ['e4'], line: '' }, result: 'draw' }),
      game({}),
    ]);
    expect(d).toMatchObject({ mine: 1, opp: 3, end: 1, avgMine: 1, avgOpp: 1 });
    expect(d.groups[0]).toMatchObject({ played: 'c5', mine: false, ply: 2, n: 3, l: 2, line: '1. e4' });
    expect(d.groups[1]).toMatchObject({ played: 'd4', mine: true, ply: 1, expected: ['e4'], d: 1 });
  });

  it('treino × resultados: linhas aprendidas antes da partida contra as outras', () => {
    const e4 = cardKey(START, 'e2e4');
    const afterE5 = applyMove(applyMove(START, 'e4')!.toFen, 'e5')!.toFen;
    const nf3 = cardKey(afterE5, 'g1f3');
    const cards: SrsCard[] = [{ ...newSrsCard(START, 'e2e4'), introducedAt: at(10) }, { ...newSrsCard(afterE5, 'g1f3'), introducedAt: at(5) }];
    expect(cards.map((c) => c.key)).toEqual([e4, nf3]);
    const r = trainingImpact([
      game({ lastBookLine: '1. e4 e5 2. Nf3', endTime: at(1), result: 'win' }), // tudo aprendido antes
      game({ lastBookLine: '1. e4 e5 2. Nf3', endTime: at(7), result: 'loss' }), // Nf3 aprendido depois
      game({ lastBookLine: '1. e4', endTime: at(1), result: 'draw' }), // e4 aprendido
      game({ lastBookLine: '1. e4 e5', endTime: at(1), deviation: { fen: afterE5, played: 'Bc4', expected: ['Nf3'], line: '1. e4 e5' }, result: 'loss' }), // conta o lance esperado
      game({ lastBookLine: '1. d4', color: 'black', result: 'loss' }), // sem lances teus: não conta
    ], cards);
    expect(r.trained).toEqual({ n: 3, w: 1, d: 1, l: 1 });
    expect(r.untrained).toEqual({ n: 1, w: 0, d: 0, l: 1 });
  });

  it('rating por ritmo: último de cada dia e variação em 90 dias', () => {
    const s = ratingSeries([
      game({ timeClass: 'blitz', rating: 1000, endTime: at(120) }),
      game({ timeClass: 'blitz', rating: 1050, endTime: at(100) }),
      game({ timeClass: 'blitz', rating: 1100, endTime: at(2, 10) }),
      game({ timeClass: 'blitz', rating: 1120, endTime: at(2, 20) }),
      game({ timeClass: 'rapid', rating: 1500, endTime: at(3) }),
      game({ timeClass: 'rapid', endTime: at(3) }), // sem rating (importada antes): ignorada
    ], now.getTime());
    expect(s.map((x) => x.timeClass)).toEqual(['blitz', 'rapid']);
    expect(s[0].points.map((p) => p.r)).toEqual([1000, 1050, 1120]);
    expect(s[0].change90).toBe(70);
    expect(s[1]).toMatchObject({ games: 1, change90: 0 });
  });

  it('associa a abertura do Chess.com ao repertório da mesma cor', () => {
    const rep = (name: string, color: 'white' | 'black') => ({ id: name, name, color } as Repertoire);
    const reps = [rep('Sicilian Defense', 'black'), rep("King's Pawn Game", 'white'), rep('Italian Game', 'white')];
    expect(matchRepertoire('Sicilian Defense Alapin Variation', 'black', reps)?.id).toBe('Sicilian Defense');
    expect(matchRepertoire('Sicilian Defense', 'white', reps)).toBeUndefined();
    expect(matchRepertoire('Kings Pawn Game Wayward Queen', 'white', reps)?.id).toBe("King's Pawn Game");
  });
});
