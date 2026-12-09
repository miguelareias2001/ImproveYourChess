import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parsePgn } from '../src/lib/pgn';
import { gamesToMoves, RepGraph, cardKey } from '../src/lib/repertoire';
import { DrillSession } from '../src/lib/session';
import { newSrsCard } from '../src/lib/srs';
import { summarize, worstPositions } from '../src/lib/stats';
import { START, applyMove } from '../src/lib/fen';
import type { SrsCard } from '../src/lib/types';
import { importPgn, allCards, loadGraph } from '../src/lib/store';
import { fetchAllGames, importChessComGames, loadGameStats, readGames, winRateByOpening } from '../src/lib/chesscom';
import { analyzePosition } from '../src/lib/analysis';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import { db } from '../src/lib/db';
import { explorer } from '../src/lib/lichess';
import { importLookup, syncGames } from '../src/lib/autorep';

afterEach(() => vi.unstubAllGlobals());

function setup(pgn: string, color: 'white' | 'black' = 'white') {
  const moves = gamesToMoves(parsePgn(pgn), 'r', color);
  const g = new RepGraph(color, moves);
  const other = new RepGraph(color === 'white' ? 'black' : 'white', []);
  const cards: SrsCard[] = moves.filter((m) => m.mine).map((m) => newSrsCard(m.fen, m.uci));
  const graphs = color === 'white' ? { white: g, black: other } : { white: other, black: g };
  return { graphs, cards };
}

/** Joga uma sessão inteira respondendo com `answerFn`; devolve o registo. */
async function playSession(s: DrillSession, answerFn: (expected: string[]) => string, maxSteps = 500) {
  const log: string[] = [];
  let lines = 0;
  while (s.startLine() && lines++ < 50) {
    for (let i = 0; i < maxSteps; i++) {
      const st = s.step();
      if (st.type === 'end') break;
      if (st.type === 'quiz') {
        const exp = st.expected.map((e) => e.uci);
        let r = await s.answer(answerFn(exp));
        if (r.kind === 'wrong') { log.push('wrong'); r = await s.answer(exp[0]); }
        log.push(`quiz:${r.kind === 'correct' ? r.edge.san : '?'}`);
        continue;
      }
      s.play(st.type === 'auto' ? st.edge : s.pickOpponent(st.options, undefined, () => 0));
    }
  }
  return log;
}

describe('DrillSession (sem UI)', () => {
  it('sessão completa: aprende todos os novos e termina', async () => {
    const { graphs, cards } = setup('1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6 3. Bb5 *');
    const saved: string[] = [];
    let t = Date.now();
    const s = new DrillSession({ graphs, cards, newToday: 0, newPerDay: 10, retention: 0.9, now: () => new Date(t), save: (c) => { saved.push(c.key); } }, { colors: ['white'] });
    const log = await playSession(s, (exp) => exp[0]);
    expect(log.filter((l) => l.startsWith('quiz')).length).toBeGreaterThanOrEqual(3);
    expect(new Set(saved).size).toBe(4); // e4, Nf3 (após e5), Nf3 (após c5), Bb5
    expect(s.startLine()).toBe(false);
    t += 1;
  });

  it('respeita o limite diário de novos', async () => {
    const { graphs, cards } = setup('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 *');
    const s = new DrillSession({ graphs, cards, newToday: 0, newPerDay: 2, retention: 0.9, learnAheadMs: 0 }, { colors: ['white'] });
    await playSession(s, (exp) => exp[0]);
    expect([...s.cards.values()].filter((c) => c.card.reps > 0)).toHaveLength(2);
  });

  it('erro: reagenda (Again), conta o erro e obriga a jogar o correto', async () => {
    const { graphs, cards } = setup('1. e4 e5 2. Nf3 *');
    const now = new Date();
    // e4 já aprendido e em atraso
    const e4 = cards.find((c) => c.fen === START)!;
    e4.card = { ...e4.card, state: 2, reps: 3, stability: 10, difficulty: 5, due: new Date(now.getTime() - 1000), last_review: new Date(now.getTime() - 10 * 864e5) };
    const s = new DrillSession({ graphs, cards: [e4], newToday: 0, newPerDay: 0, retention: 0.9, learnAheadMs: 0 }, { colors: ['white'] });
    expect(s.startLine()).toBe(true);
    expect(s.step().type).toBe('quiz');
    const r1 = await s.answer('d2d4');
    expect(r1).toMatchObject({ kind: 'wrong', graded: true });
    const r2 = await s.answer('g1f3'); // ainda errado: não volta a penalizar
    expect(r2).toMatchObject({ kind: 'wrong', graded: false });
    const r3 = await s.answer('e2e4');
    expect(r3).toMatchObject({ kind: 'correct', graded: false });
    const after = s.cards.get(e4.key)!;
    expect(after.errors).toBe(1);
    expect(after.card.lapses).toBe(1);
  });

  it('avisa para punir um lance do adversário marcado com ?', async () => {
    const { graphs, cards } = setup('1. e4 f6? 2. d4 *');
    const s = new DrillSession({ graphs, cards, newToday: 0, newPerDay: 10, retention: 0.9 }, { colors: ['white'] });
    s.startLine();
    s.step();
    await s.answer('e2e4');
    const st = s.step();
    expect(st.type).toBe('opponent');
    if (st.type === 'opponent') s.play(st.options[0]);
    expect(s.step().type).toBe('quiz');
    expect(s.quiz?.opponentBlunder?.san).toBe('f6');
  });

  it('treino de um ramo (RF-16) só inclui cartões abaixo dele', () => {
    const { graphs, cards } = setup('1. e4 e5 (1... c5 2. Nf3 d6 3. d4) 2. Nf3 *');
    const afterC5 = applyMove(applyMove(START, 'e4')!.toFen, 'c5')!.toFen;
    const s = new DrillSession({ graphs, cards, newToday: 0, newPerDay: 10, retention: 0.9 }, { colors: ['white'], rootFen: afterC5 });
    expect(s.queue().fresh.map((c) => c.fen).sort()).toEqual([afterC5, applyMove(applyMove(afterC5, 'Nf3')!.toFen, 'd6')!.toFen].sort());
  });

  it('adversário com pesos da frequência real', () => {
    const { graphs, cards } = setup('1. e4 e5 (1... c5) *');
    const s = new DrillSession({ graphs, cards, newToday: 0, newPerDay: 10, retention: 0.9 }, { colors: ['white'] });
    const opts = graphs.white.opponentEdges(applyMove(START, 'e4')!.toFen);
    const games = new Map([['e7e5', 0], ['c7c5', 1000]]);
    expect(s.pickOpponent(opts, games, () => 0.5).san).toBe('c5');
  });
});

describe('estatísticas', () => {
  it('contadores e piores posições', () => {
    const { graphs, cards } = setup('1. e4 e5 2. Nf3 *');
    cards[0].errors = 3;
    const sum = summarize(graphs, cards, 1);
    expect(sum.white).toMatchObject({ due: 0, fresh: 1, newAvailable: 2, learned: 0 });
    expect(worstPositions(graphs, cards)[0].edge?.san).toBe('e4');
  });
});

describe('Chess.com → fila de treino', () => {
  it('desvios dão prioridade aos cartões; lacunas ficam registadas; não conta duas vezes', async () => {
    await importPgn({ text: '1. e4 e5 2. Nf3 *', name: 'x', color: 'white' });
    const pgnDev = '1. e4 e5 2. Bc4 *';
    const pgnGap = '1. e4 d5 2. exd5 *';
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/archives')
      ? { archives: ['https://api.chess.com/pub/player/eu/games/2021/01'] }
      : { games: [
        { url: 'g1', pgn: pgnDev, end_time: 1, rules: 'chess', white: { username: 'Eu', result: 'win' }, black: { username: 'o', result: 'resigned' } },
        { url: 'g2', pgn: pgnGap, end_time: 2, rules: 'chess', white: { username: 'Eu', result: 'win' }, black: { username: 'o', result: 'resigned' } },
      ] }), { status: 200 })));
    const graphs = { white: await loadGraph('white'), black: await loadGraph('black') };
    const r = await importChessComGames(await readGames(await fetchAllGames('eu'), 'eu'), graphs, 5000);
    expect(r).toMatchObject({ fetched: 2, fresh: 2, deviations: 1, gaps: 1 });
    const afterE5 = applyMove(applyMove(START, 'e4')!.toFen, 'e5')!.toFen;
    const nf3 = (await allCards()).find((c) => c.key === cardKey(afterE5, 'g1f3'))!;
    expect(nf3.priority).toBe(1);
    expect((await (await db()).getAll('gaps')).map((g) => g.san)).toEqual(['d5']);
    const stats = await loadGameStats(); // resumo para o treino: lances do adversário e erros habituais
    expect(Object.fromEntries(stats.opp.get(applyMove(START, 'e4')!.toFen)!)).toEqual({ e7e5: 1, d7d5: 1 });
    expect(stats.habits.get(afterE5)).toBe('Bc4');
    expect((await (await db()).getAll('games')).every((g) => !g.oppMoves)).toBe(true);
    const again = await importChessComGames(await readGames(await fetchAllGames('eu'), 'eu'), graphs, 5000);
    expect(again).toMatchObject({ fresh: 0, deviations: 0, gaps: 0 });
    expect((await allCards()).find((c) => c.key === nf3.key)!.priority).toBe(1);
  });

  it('abertura que o Chess.com não reconhece: nome do catálogo se a partida o segue, senão fica sem nome e fora da taxa por abertura', async () => {
    const g = (url: string, eco: string, pgn = '1. e4 e5 *') => ({ url, pgn, end_time: 1, eco, rules: 'chess', white: { username: 'Eu4', result: 'win' }, black: { username: 'o', result: 'resigned' } });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/archives')
      ? { archives: ['https://api.chess.com/pub/player/eu4/games/2021/01'] }
      : { games: [
        g('u1', 'https://www.chess.com/openings/Undefined', '[ECO "A00"]\n\n1. b3 e5 *'),
        g('u2', 'https://www.chess.com/openings/Kings-Pawn-Opening-2...e5'),
        g('u3', 'https://www.chess.com/openings/Undefined', '[ECO "C60"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *'),
      ] }), { status: 200 })));
    const read = await readGames(await fetchAllGames('eu4'), 'eu4');
    expect(read.map((r) => r.rec.opening)).toEqual(['?', 'Kings Pawn Opening', 'Ruy Lopez']);
    const old = { ...read[1].rec, url: 'u4', opening: 'A00' }; // importada antes: só o código ECO
    expect(winRateByOpening([...read.map((r) => r.rec), old]).map((o) => o.opening)).toEqual(['Kings Pawn Opening', 'Ruy Lopez']);
  });

  it('partidas importadas antes do repertório contam quando se reimporta', async () => {
    const pgn = '1. d4 d5 2. Bf4 *';
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/archives')
      ? { archives: ['https://api.chess.com/pub/player/eu2/games/2021/01'] }
      : { games: [{ url: 'h1', pgn, end_time: 1, rules: 'chess', white: { username: 'Eu2', result: 'win' }, black: { username: 'o', result: 'resigned' } }] }), { status: 200 })));
    const empty = { white: await loadGraph('white', 'none'), black: await loadGraph('black', 'none') };
    expect(await importChessComGames(await readGames(await fetchAllGames('eu2'), 'eu2'), empty, 5000)).toMatchObject({ fresh: 1, deviations: 0 });
    await importPgn({ text: '1. d4 d5 2. c4 *', name: 'QG2', color: 'white' });
    const graphs = { white: await loadGraph('white'), black: await loadGraph('black') };
    expect(await importChessComGames(await readGames(await fetchAllGames('eu2'), 'eu2'), graphs, 5000)).toMatchObject({ fresh: 0, deviations: 1 });
    const afterD5 = applyMove(applyMove(START, 'd4')!.toFen, 'd5')!.toFen;
    expect((await allCards()).find((c) => c.key === cardKey(afterD5, 'c2c4'))!.priority).toBe(1);
  });

  it('sem Lichess, importar à mão só lê as partidas (sem pedidos ao Lichess) e deixa-as prontas para a procura de erros', async () => {
    const hosts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      hosts.push(new URL(url).host);
      return new Response(JSON.stringify(url.endsWith('/archives')
        ? { archives: ['https://api.chess.com/pub/player/eu5/games/2021/01'] }
        : { games: [{ url: 'n1', pgn: '1. e4 e5 2. Nf3 *', end_time: 1, rules: 'chess', white: { username: 'Eu5', result: 'win' }, black: { username: 'o', result: 'resigned' } }] }), { status: 200 });
    }));
    const s = { ...DEFAULT_SETTINGS, chesscomUsername: 'eu5' };
    expect(importLookup(s)).toBeNull();
    expect(importLookup({ ...s, lichessToken: 'lip_x' })).not.toBeNull();
    expect(await syncGames(s, importLookup(s), () => undefined)).toMatchObject({ fetched: 1, repertoires: 0 });
    expect(hosts.every((h) => h === 'api.chess.com')).toBe(true);
    expect((await (await db()).get('games', 'n1'))?.moves).toBeTruthy(); // o que a procura de erros lê
  });

  it('sincronização automática lê só as partidas novas; repertório mudado relê tudo', async () => {
    const game = (url: string, pgn: string, end: number) => ({ url, pgn, end_time: end, rules: 'chess', white: { username: 'Eu3', result: 'win' }, black: { username: 'o', result: 'resigned' } });
    const archive = 'https://api.chess.com/pub/player/eu3/games/2021/01';
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/archives')
      ? { archives: [archive] }
      : { games: [game('i1', '1. c4 e5 *', 1)] }), { status: 200 })));
    const s = { ...DEFAULT_SETTINGS, chesscomUsername: 'eu3' };
    const c4 = applyMove(START, 'c4')!.toFen;
    const opp = async () => Object.fromEntries((await loadGameStats()).opp.get(c4) ?? []);
    expect(await syncGames(s, null, () => undefined)).toMatchObject({ fetched: 1, fresh: 1 });
    expect(await syncGames(s, null, () => undefined)).toMatchObject({ fetched: 0 });
    expect(await opp()).toEqual({ e7e5: 1 });
    // um mês já em cache com uma partida nova: só essa é lida e soma ao resumo
    const d = await db();
    const month = (await d.get('cache', `cc|${archive}`))!;
    await d.put('cache', { ...month, data: { ...(month.data as object), games: [game('i1', '1. c4 e5 *', 1), game('i2', '1. c4 c5 *', 2)] } });
    expect(await syncGames(s, null, () => undefined)).toMatchObject({ fetched: 1, fresh: 1 });
    expect(await opp()).toEqual({ e7e5: 1, c7c5: 1 });
    await importPgn({ text: '1. c4 e5 2. Nc3 *', name: 'English', color: 'white' });
    expect(await syncGames(s, null, () => undefined)).toMatchObject({ fetched: 2, fresh: 0 });
    expect(await opp()).toEqual({ e7e5: 1, c7c5: 1 });
  });
});

describe('análise de candidatos', () => {
  it('pede eval das posições seguintes em série e marca o lance prático', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      const u = new URL(url);
      if (u.host === 'explorer.lichess.ovh') return new Response(JSON.stringify({ white: 0, draws: 0, black: 0, moves: [
        { uci: 'e2e4', san: 'e4', white: 500, draws: 100, black: 400 },
        { uci: 'b2b3', san: 'b3', white: 400, draws: 50, black: 250 },
      ] }));
      if (u.searchParams.get('multiPv') === '5') return new Response(JSON.stringify({ depth: 30, pvs: [{ moves: 'e2e4 e7e5', cp: 30 }] }));
      return new Response(JSON.stringify({ depth: 30, pvs: [{ moves: 'e7e5', cp: 10 }] }));
    }));
    const s = { ...DEFAULT_SETTINGS, lichessToken: 'lip_x', practicalMaxLossCp: 30, practicalMinGames: 200 };
    const res = await analyzePosition('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -', s, true);
    expect(res!.find((c) => c.practical)?.san).toBe('b3'); // 20cp pior mas pontua 60%
    expect(calls).toHaveLength(3);
  });

  it('sem Lichess ligado o Explorer não é pedido (dava 401) e serve só a cache', async () => {
    const fetch = vi.fn(async () => new Response('{}', { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    expect(await explorer('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -', DEFAULT_SETTINGS)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });
});
