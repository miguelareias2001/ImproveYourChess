import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { buildTree, type Lookup } from '../src/lib/autorep';
import { applyMove, START } from '../src/lib/fen';
import { buildLessons, lessonStatuses, nextLesson, recapLessons } from '../src/lib/lessons';
import { parsePgn } from '../src/lib/pgn';
import { cardKey, gamesToMoves, RepGraph } from '../src/lib/repertoire';
import { LineSession } from '../src/lib/session';
import { gradeCard, isNew, newSrsCard } from '../src/lib/srs';
import { streak } from '../src/lib/stats';
import type { SrsCard } from '../src/lib/types';

const after = (...sans: string[]) => sans.reduce((f, s) => applyMove(f, s)!.toFen, START);

function rep(pgn: string) {
  const moves = gamesToMoves(parsePgn(pgn), 'r', 'white');
  const graph = new RepGraph('white', moves);
  const cards = moves.filter((m) => m.mine).map((m) => newSrsCard(m.fen, m.uci));
  return { graph, cards };
}

describe('lições (caminho)', () => {
  // 1...e5 é a linha principal (peso 3); 1...c5 e 1...d5 são variantes (peso 1)
  const PGN = '1. e4 e5 (1... c5 2. Nf3 d6 3. d4) (1... d5 2. exd5 Qxd5 3. Nc3) 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O 7. Re1 *';

  it('ordena por frequência, ensina cada lance uma vez e corta linhas longas em blocos de 4', () => {
    const { graph, cards } = rep(PGN);
    const lessons = buildLessons(graph, START);
    expect(lessons[0].name).toBe('Linha principal');
    expect(lessons[0].newKeys).toHaveLength(4); // e4 Nf3 Bc4 c3
    expect(lessons[0].edges[lessons[0].edges.length - 1].san).toBe('c3');
    expect(lessons[1].name).toBe('Linha principal (continuação)'); // d3 O-O Re1
    expect(lessons.slice(2).map((l) => l.name).sort()).toEqual(['Contra 1...c5', 'Contra 1...d5']);
    const taught = lessons.flatMap((l) => l.newKeys);
    expect(new Set(taught).size).toBe(taught.length);
    expect(taught.length).toBe(cards.length);
  });

  it('estado: a primeira por aprender é a atual, as seguintes ficam bloqueadas', () => {
    const { graph, cards } = rep(PGN);
    const lessons = buildLessons(graph, START);
    const map = new Map(cards.map((c) => [c.key, c]));
    expect(lessonStatuses(lessons, map)).toEqual(['current', 'locked', 'locked', 'locked']);
    for (const k of lessons[0].newKeys) map.set(k, { ...map.get(k)!, card: { ...map.get(k)!.card, state: 1 } });
    expect(lessonStatuses(lessons, map)[0]).toBe('done');
    expect(nextLesson(lessons, map)).toBe(lessons[1]);
  });

  it('nomes do Explorer têm prioridade', () => {
    const { graph } = rep(PGN);
    const lessons = buildLessons(graph, START, [{ fen: after('e4', 'c5'), name: 'Sicilian Defense', line: '1. e4 c5' }]);
    expect(lessons.map((l) => l.name)).toContain('Sicilian Defense');
  });

  it('recapitular: só lições aprendidas, a mais frágil primeiro, sem blocos repetidos nem a lição atual', () => {
    const { graph, cards } = rep(PGN);
    const lessons = buildLessons(graph, START);
    const [main, cont] = lessons;
    const c5 = lessons.find((l) => l.name === 'Contra 1...c5')!;
    const d5 = lessons.find((l) => l.name === 'Contra 1...d5')!;
    const now = new Date('2026-10-01T12:00:00Z');
    const map = new Map(cards.map((c) => [c.key, newSrsCard(c.fen, c.uci, new Date(+now - 30 * 86_400_000))]));
    const learn = (l: typeof main, ago: number) => { for (const k of l.keys) map.set(k, gradeCard(map.get(k)!, true, 0.9, new Date(+now - ago))); };
    learn(c5, 20 * 86_400_000);
    learn(cont, 3_600_000); // inclui os lances do primeiro bloco
    expect(recapLessons(lessons, d5, map, 0.9, now, 3).map((l) => l.id).sort()).toEqual([cont.id, c5.id].sort());
    expect(recapLessons(lessons, d5, map, 0.9, now, 1)).toEqual([c5]);
    expect(recapLessons(lessons, cont, map, 0.9, now, 3)).toEqual([c5]);
  });
});

describe('LineSession (lição guiada / de memória)', () => {
  it('guiada mostra a solução nos novos; erro conta e obriga a jogar o certo; de memória volta a avaliar', async () => {
    const { graph, cards } = rep('1. e4 e5 2. Nf3 Nc6 3. Bc4 *');
    const [lesson] = buildLessons(graph, START);
    const saved: { key: string; correct: boolean }[] = [];
    const save = (c: SrsCard, correct: boolean) => { saved.push({ key: c.key, correct }); };
    const g = new LineSession({ cards, retention: 0.9, save }, lesson.edges, 'guided');
    expect(g.startLine()).toBe(true);
    const plays: string[] = [];
    for (;;) {
      const st = g.step();
      if (st.type === 'end') break;
      if (st.type === 'opponent') { g.play(g.pickOpponent(st.options)); continue; }
      if (st.type !== 'quiz') throw new Error(st.type);
      expect(g.quiz!.isNew).toBe(true);
      if (plays.length === 1) expect((await g.answer('d2d4')).kind).toBe('wrong'); // falha o 2.º
      const r = await g.answer(st.expected[0].uci);
      expect(r.kind).toBe('correct');
      plays.push(st.expected[0].san);
    }
    expect(plays).toEqual(['e4', 'Nf3', 'Bc4']);
    expect(g.startLine()).toBe(false);
    expect(saved.map((s) => s.correct)).toEqual([true, false, true]); // o certo depois do erro não volta a contar
    expect([...g.cards.values()].every((c) => !isNew(c))).toBe(true);

    const r = new LineSession({ cards: [...g.cards.values()], retention: 0.9, save }, lesson.edges, 'recall');
    r.startLine();
    r.step();
    expect(r.quiz!.isNew).toBe(false);
    expect((await r.answer('e2e4')).kind).toBe('correct');
    expect(saved).toHaveLength(4); // cartão em aprendizagem: avaliado outra vez
  });

  it('cartão em revisão que ainda não venceu só conta se errares', async () => {
    const { graph, cards } = rep('1. e4 e5 2. Nf3 *');
    const [lesson] = buildLessons(graph, START);
    const future = new Date(Date.now() + 864e5 * 10);
    const known = cards.map((c) => ({ ...c, card: { ...c.card, state: 2, due: future } })) as SrsCard[];
    const saved: boolean[] = [];
    const s = new LineSession({ cards: known, retention: 0.9, save: (_c, ok) => { saved.push(ok); } }, lesson.edges, 'recall');
    s.startLine();
    s.step();
    await s.answer('e2e4');
    s.step();
    s.play(s.pickOpponent([lesson.edges[1]]));
    s.step();
    await s.answer('b1c3');
    expect(saved).toEqual([false]);
    expect(s.cards.get(cardKey(after('e4', 'e5'), 'g1f3'))!.errors).toBe(1);
  });
});

describe('catálogo (buildTree com prefixo e preferências)', () => {
  const lookup: Lookup = async (fen) => {
    if (fen === after('d4', 'd5')) return { best: 'c2c4', scores: new Map([['c2c4', 40], ['g1f3', 30], ['c1f4', 15]]), moves: [] };
    if (fen === after('d4', 'Nf6')) return { best: 'c2c4', scores: new Map([['c2c4', 30], ['c1f4', -60]]), moves: [] };
    if (fen === after('d4')) return { moves: [{ uci: 'd7d5', games: 600 }, { uci: 'g8f6', games: 400 }] };
    return { moves: [] };
  };

  it('prefixo forçado; lance preferido só se estiver a ≤ 60 cp do melhor', async () => {
    const tree = await buildTree('white', new Map(), 1000, lookup, undefined, { prefix: ['d4'], prefs: ['Bf4'], min: 40, maxPly: 3 });
    const lines = tree.moves.map((m) => m.line);
    expect(lines).toContain('1. d4 d5 2. Bf4'); // 25 cp pior que c4: aceite
    expect(lines).toContain('1. d4 Nf6 2. c4'); // Bf4 a 90 cp: fica o melhor
  });
});

describe('sequência de dias', () => {
  it('conta dias seguidos até hoje (ou ontem, se ainda não treinaste hoje)', () => {
    const now = new Date(2026, 9, 2, 12);
    const day = (d: number) => ({ cardKey: 'k', ts: new Date(2026, 9, d, 10).getTime(), correct: true, wasNew: false });
    expect(streak([day(2), day(1), day(-5)], now).days).toBe(2);
    const s = streak([day(1), day(0)], now);
    expect(s.days).toBe(2);
    expect(s.today).toBe(false);
    expect(s.week).toEqual([false, false, false, false, true, true, false]);
    expect(streak([day(-10)], now).days).toBe(0);
  });
});

describe('teoria que cresce (níveis)', () => {
  let best: Record<string, string> = {};
  const lookup: Lookup = async (fen) => {
    if (fen === after('d4')) return { moves: [{ uci: 'd7d5', games: 600 }, { uci: 'g8f6', games: 380 }, { uci: 'e7e6', games: 20 }] };
    if (fen === after('d4', 'd5')) return { best: 'c2c4', scores: new Map([['c2c4', 40], ['c1f4', 25]]), moves: [] };
    if (fen === after('d4', 'Nf6')) return { best: best[fen], scores: new Map([['g2g3', 50], ['c2c4', 30], ['c1f4', -60]]), moves: [] };
    return { best: best[fen], moves: [] };
  };

  it('o nível seguinte junta respostas mais raras, mantém os teus lances e as lições novas vêm no fim', async () => {
    const { CATALOG, buildCatalogRepertoire } = await import('../src/lib/catalog');
    const { canDeepen, deepenRepertoire } = await import('../src/lib/deepen');
    const { getRepMoves } = await import('../src/lib/store');
    const london = CATALOG.find((e) => e.id === 'london')!;
    best = { [after('d4', 'Nf6')]: 'c2c4' };
    const rep = await buildCatalogRepertoire(london, lookup);
    const level0 = await getRepMoves(rep.id);
    expect(level0.some((m) => m.line === '1. d4 e6')).toBe(false); // 2% < 4%

    best[after('d4', 'Nf6')] = 'g2g3'; // a cloud eval mudou de ideias: o teu 2.c4 fica
    expect(canDeepen(rep)).toBe(true);
    expect(await deepenRepertoire(rep, lookup)).toBe(1);
    const moves = await getRepMoves(rep.id);
    expect(moves.find((m) => m.line === '1. d4 e6')?.level).toBe(1);
    expect(moves.some((m) => m.line === '1. d4 Nf6 2. g3')).toBe(false);
    expect(moves.filter((m) => m.level === undefined)).toHaveLength(level0.length);

    const lessons = buildLessons(new RepGraph('white', moves), START);
    expect(lessons.map((l) => l.level)).toEqual([0, 0, 1]);
    expect(lessons[2].newKeys).toEqual([cardKey(after('d4', 'e6'), 'c1f4')]);
    expect(lessons.slice(0, 2).map((l) => l.id)).toEqual(buildLessons(new RepGraph('white', level0), START).map((l) => l.id));
  });
});
