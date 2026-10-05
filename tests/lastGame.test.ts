import { createEmptyCard } from 'ts-fsrs';
import { describe, expect, it } from 'vitest';
import { DIAGNOSIS_V } from '../src/lib/diagnose';
import { LAST_GAME_DAYS, lastGame } from '../src/lib/lastGame';
import type { ChessComGameRecord, Mistake } from '../src/lib/types';

const NOW = new Date('2026-10-05T12:00:00Z').getTime();
const HOUR = 3_600_000;

// g0 é a mais recente (há 1 hora); as outras, uma por hora antes dessa
const game = (i: number, extra: Partial<ChessComGameRecord> = {}): ChessComGameRecord => ({
  url: `g${i}`, endTime: NOW - (i + 1) * HOUR, color: 'white', result: 'loss', opening: 'Italiana', lastBookLine: '',
  moves: ['e2e4'], analysed: DIAGNOSIS_V, ...extra,
});
const games = Array.from({ length: 20 }, (_, i) => game(i));

const mk = (key: string, gameUrl: string, category: Mistake['category'], loss: number, ply = 20, reps = 0): Mistake => ({
  key, fen: '', lastMove: '', played: '', best: [], pv: [], reply: [], category, loss, hard: false,
  gameUrl, ply, endTime: 0, opening: 'Italiana', color: 'white', card: { ...createEmptyCard(new Date(NOW)), reps }, errors: 0,
});

describe('última partida', () => {
  it('pior erro (o relógio só se não houver outro), por refazer pela ordem dos lances, e a tendência desse padrão', () => {
    const mistakes = [
      mk('a', 'g0', 'time', 3, 50), mk('b', 'g0', 'tactic', 0.8, 30), mk('c', 'g0', 'hanging', 1.5, 12),
      mk('h1', 'g12', 'hanging', 1), mk('h2', 'g15', 'hanging', 1), mk('h3', 'g18', 'hanging', 1),
    ];
    const r = lastGame(games, mistakes, NOW)!;
    expect(r.game.url).toBe('g0');
    expect(r.analysed).toBe(true);
    expect(r.main?.key).toBe('c');
    expect(r.todo.map((m) => m.key)).toEqual(['c', 'b', 'a']);
    expect(r.progress).toEqual({ p: { category: 'hanging' }, tr: { before: 3, after: 1, games: 10 } });
  });

  it('ainda por analisar: aparece sem erros (o cartão mostra que está a procurar)', () => {
    const r = lastGame([game(0, { analysed: undefined }), ...games.slice(1)], [], NOW)!;
    expect(r).toMatchObject({ analysed: false, todo: [], main: undefined, progress: undefined });
  });

  it('partida limpa: mostra o padrão em que mais melhoraste', () => {
    const mistakes = [
      mk('t1', 'g12', 'tactic', 1), mk('t2', 'g13', 'tactic', 1), mk('t3', 'g14', 'tactic', 1), mk('t4', 'g5', 'tactic', 1),
      mk('h1', 'g12', 'hanging', 1), mk('h2', 'g3', 'hanging', 1),
      mk('x1', 'g11', 'time', 1), mk('x2', 'g12', 'time', 1), mk('x3', 'g13', 'time', 1), mk('x4', 'g14', 'time', 1),
    ];
    const r = lastGame(games, mistakes, NOW)!;
    expect(r.main).toBeUndefined();
    expect(r.progress).toMatchObject({ p: { category: 'tactic' }, tr: { before: 3, after: 1, games: 10 } });
  });

  it('nada a mostrar: partida antiga, já refeita, ou sem lances', () => {
    expect(lastGame([game(0, { endTime: NOW - LAST_GAME_DAYS * 86_400_000 - 1 })], [], NOW)).toBeNull();
    expect(lastGame(games, [mk('a', 'g0', 'tactic', 1, 20, 1)], NOW)).toBeNull();
    expect(lastGame([game(0, { moves: undefined })], [], NOW)).toBeNull();
    expect(lastGame([], [], NOW)).toBeNull();
  });
});
