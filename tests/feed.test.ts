import { createEmptyCard } from 'ts-fsrs';
import { describe, expect, it } from 'vitest';
import { buildFeed, FEED_SIZE, itemKey } from '../src/lib/feed';
import { pastSelf, revenge } from '../src/lib/hooks';
import { parsePack, pickPuzzle, PuzzleSession, type Pack, type PackSkill, type Puzzle, type Skill } from '../src/lib/puzzles';
import { placementRating, skillSheet, SKILLS, timeLimit, weakestFirst, type SkillRating } from '../src/lib/skills';
import type { ChessComGameRecord, Mistake, PuzzleRecord } from '../src/lib/types';

const NOW = new Date('2026-10-05T12:00:00Z').getTime();
const DAY = 86_400_000;

const puzzle = (id: string, skill: PackSkill, rating: number): Puzzle => ({ id, fen: '', moves: [], rating, skill, motif: '' });
const pack = (): Pack => new Map((['tactic', 'calc', 'endgame', 'opening', 'safety'] as PackSkill[]).map((s) => [s, Array.from({ length: 30 }, (_, i) => puzzle(`${s}${i}`, s, 600 + i * 50))]));
const rec = (id: string, skill: Skill, rating: number, ok: boolean, ts: number, extra: Partial<PuzzleRecord> = {}): PuzzleRecord => ({ id, skill, rating, ok, ts, ...extra });
const mk = (key: string, gameUrl: string, loss: number, category: Mistake['category'] = 'tactic'): Mistake => ({
  key, fen: '', lastMove: '', played: '', best: [], pv: [], reply: [], category, loss, hard: false,
  gameUrl, ply: 20, endTime: 0, opening: 'Italiana', color: 'white', card: createEmptyCard(new Date(NOW)), errors: 0,
});
const flat = (r: number) => new Map<Skill, SkillRating>(SKILLS.map((s) => [s, { rating: r, delta: 0, n: 10 }]));

describe('problemas', () => {
  it('preserva a ordem dos problemas quando as competências estão intercaladas', () => {
    const p = parsePack('a\tfen\te2e4\t1200\ttactic\tfork\nb\tfen\td2d4\t900\tendgame\t\nc\tfen\tg1f3\t1500\ttactic\t\n');
    expect(p.get('tactic')!.map((p) => p.id)).toEqual(['a', 'c']);
    expect(p.get('endgame')!.map((p) => p.id)).toEqual(['b']);
  });
  it('lê o pack e escolhe um por ver perto do alvo', () => {
    const p = parsePack('a\tfen\te2e4 e7e5\t1500\ttactic\tfork\nb\tfen\td2d4 d7d5\t900\tendgame\t\n');
    expect(p.get('tactic')![0]).toMatchObject({ id: 'a', moves: ['e2e4', 'e7e5'], rating: 1500, motif: 'fork' });
    expect(p.get('endgame')![0].motif).toBe('');
    const big = pack();
    const got = pickPuzzle(big, 'calc', 1000, new Set(['calc8']), () => 0)!;
    expect(Math.abs(got.rating - 1000)).toBeLessThanOrEqual(75);
    expect(got.id).not.toBe('calc8');
    expect(pickPuzzle(big, 'calc', 5000, new Set())!.rating).toBe(600 + 29 * 50); // nada perto: o mais próximo
  });

  it('o lance do adversário joga-se sozinho; o teu é pergunta; aceita outro mate no último lance', async () => {
    const s = new PuzzleSession({ id: 'x', fen: '6k1/8/p3P1p1/8/8/2P3PP/1r5r/R3RK2 w - - 0 46', moves: ['e6e7', 'h2h1'], rating: 1592, skill: 'endgame', motif: 'mateIn1' });
    expect(s.color).toBe('black');
    const auto = s.step();
    expect(auto.type).toBe('auto');
    if (auto.type === 'auto') s.play(auto.edge);
    expect(s.step().type).toBe('quiz');
    expect((await s.answer('h2h1')).kind).toBe('correct');
    expect(s.done).toBe(true);
    expect(s.failed).toBe(false);
  });
});

describe('ficha', () => {
  it('só a primeira tentativa a problemas novos conta; a mudança é contra há 30 dias', () => {
    const records = [
      rec('a', 'tactic', 1200, true, NOW - 40 * DAY),
      rec('b', 'tactic', 1200, true, NOW - DAY),
      rec('c', 'endgame', 900, false, NOW - DAY),
      rec('p', 'calc', 2000, true, NOW - DAY, { placement: true }),
    ];
    const sheet = skillSheet(records, 1000, NOW);
    const tactic = sheet.get('tactic')!;
    expect(tactic.rating).toBeGreaterThan(1000);
    expect(tactic.n).toBe(2);
    expect(tactic.delta).toBeGreaterThan(0);
    expect(tactic.delta).toBeLessThan(tactic.rating - 1000);
    expect(sheet.get('endgame')!.rating).toBeLessThan(1000);
    expect(sheet.get('calc')).toEqual({ rating: 1000, delta: 0, n: 0 });
  });

  it('as por medir vêm primeiro, depois as mais fracas', () => {
    const sheet = flat(1200);
    sheet.set('endgame', { rating: 900, delta: 0, n: 10 });
    sheet.set('time', { rating: 1500, delta: 0, n: 2 });
    expect(weakestFirst(sheet).slice(0, 2)).toEqual(['time', 'endgame']);
  });

  it('teste de nível: cada resposta mexe o alvo cada vez menos', () => {
    expect(placementRating(1300, [])).toBe(1300);
    expect(placementRating(1300, [true, false, true])).toBe(1300 + 400 - 300 + 220);
    expect(timeLimit(2)).toBe(25);
  });
});

describe('feed', () => {
  const base = { puzzles: [], dueLines: 0, sheet: flat(1200), pack: pack(), now: new Date(NOW), rnd: () => 0 };

  it('primeiro a última partida, depois o resto alternado; completa com problemas novos até 10', () => {
    const items = buildFeed({ ...base, lastGame: [mk('l1', 'g0', 2), mk('l2', 'g0', 1)], mistakes: [mk('l1', 'g0', 2), mk('m1', 'g1', 1), mk('m2', 'g2', 1)], dueLines: 2 });
    expect(items).toHaveLength(FEED_SIZE);
    expect(items.slice(0, 2).map(itemKey)).toEqual(['l1', 'l2']);
    expect(items.filter((i) => i.kind === 'mistake')).toHaveLength(4); // l1 não se repete
    expect(items.filter((i) => i.kind === 'line')).toHaveLength(2);
    expect(items[2].kind).not.toBe(items[3].kind);
  });

  it('sem pack só entram as partidas e as linhas; nada se repete na ronda seguinte', () => {
    expect(buildFeed({ ...base, pack: null, lastGame: [], mistakes: [mk('m1', 'g1', 1)], dueLines: 1 }).map((i) => i.kind)).toEqual(['mistake', 'line']);
    const first = buildFeed({ ...base, lastGame: [], mistakes: [] });
    expect(first).toHaveLength(FEED_SIZE);
    expect(first.filter((i) => i.kind === 'puzzle' && i.skill === 'time')).toHaveLength(1); // um só com relógio por ronda
    const again = buildFeed({ ...base, lastGame: [], mistakes: [], exclude: new Set(first.map(itemKey)) });
    expect(again.some((i) => first.map(itemKey).includes(itemKey(i)))).toBe(false);
  });

  it('os problemas falhados que venceram voltam', () => {
    const due = rec('tactic3', 'tactic', 750, false, NOW - 5 * DAY, { card: createEmptyCard(new Date(NOW - DAY)) });
    const items = buildFeed({ ...base, puzzles: [due], lastGame: [], mistakes: [] });
    expect(items.find((i) => i.kind === 'puzzle' && i.review)).toMatchObject({ p: { id: 'tactic3' } });
  });
});

describe('desafios', () => {
  const g = (url: string, daysAgo: number, extra: Partial<ChessComGameRecord> = {}): ChessComGameRecord => ({
    url, endTime: NOW - daysAgo * DAY, color: 'white', result: 'loss', opening: 'Italiana', lastBookLine: '', moves: [], rating: 1200, oppRating: 1300, ...extra,
  });

  it('vingança: a derrota mais recente por vingar com um erro que não é de relógio, no pior erro', () => {
    const games = [g('a', 1), g('b', 2), g('c', 20), g('d', 0.5, { result: 'win' })];
    const mistakes = [mk('a1', 'a', 3, 'time'), mk('b1', 'b', 1), mk('b2', 'b', 2), mk('c1', 'c', 1)];
    expect(revenge(games, mistakes, new Set(), NOW)).toMatchObject({ game: { url: 'b' }, m: { key: 'b2' }, rating: 1300 });
    expect(revenge(games, mistakes, new Set(['b']), NOW)).toBeNull();
    expect(revenge([g('l', 1, { site: 'lichess', oppRating: 1800 })], [mk('l1', 'l', 1)], new Set(), NOW)!.rating).toBeLessThan(1800);
  });

  it('tu de há 3 meses: a partida mais perto de há 90 dias, com pelo menos 60', () => {
    expect(pastSelf([g('a', 30), g('b', 85, { rating: 1050 }), g('c', 200, { rating: 900 })], NOW)).toEqual({ rating: 1050, months: 3 });
    expect(pastSelf([g('a', 30)], NOW)).toBeNull();
  });
});
