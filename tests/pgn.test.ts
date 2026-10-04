import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { parsePgn } from '../src/lib/pgn';
import { gamesToMoves, findConflicts, RepGraph, exportPgn } from '../src/lib/repertoire';
import { START, normalizeFen } from '../src/lib/fen';

const PGN = `[Event "Italiana"]
[White "Eu"]

1. e4 {Centro} e5 2. Nf3 Nc6 (2... d6 {Philidor} 3. d4) 3. Bc4 {Ideia: f7} Bc5 (3... Nf6 $2 {Dois cavalos} 4. Ng5) 4. c3 *

[Event "Transposição"]
1. Nf3 Nc6 2. e4 e5 3. Bc4 *
`;

describe('parsePgn', () => {
  it('lê vários jogos, variantes, comentários e NAGs', () => {
    const games = parsePgn(PGN);
    expect(games).toHaveLength(2);
    const g = games[0];
    expect(g.errors).toEqual([]);
    const sans = g.moves.map((m) => m.san);
    expect(sans).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'd6', 'd4', 'Bc4', 'Bc5', 'Nf6', 'Ng5', 'c3']);
    expect(g.moves[0].comment).toBe('Centro');
    const nf6 = g.moves.find((m) => m.san === 'Nf6')!;
    expect(nf6.nags).toEqual([2]);
    expect(nf6.comment).toBe('Dois cavalos');
    expect(nf6.main).toBe(false);
    expect(nf6.line).toBe('1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6');
    const d6 = g.moves.find((m) => m.san === 'd6')!;
    expect(d6.line).toBe('1. e4 e5 2. Nf3 d6');
  });

  it('transposições partilham o nó', () => {
    const games = parsePgn(PGN);
    const moves = gamesToMoves(games, 'r1', 'white');
    const g = new RepGraph('white', moves);
    const bc4 = moves.filter((m) => m.san === 'Bc4');
    expect(new Set(bc4.map((m) => m.key)).size).toBe(1); // mesma aresta nos dois jogos
    expect(g.pathTo(bc4[0].fen)!.map((e) => e.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
  });

  it('deteta conflitos de respostas próprias', () => {
    const games = parsePgn('1. e4 e5 2. Nf3 (2. Bc4) Nc6 *');
    const moves = gamesToMoves(games, 'r1', 'white');
    const c = findConflicts(moves);
    expect(c).toHaveLength(1);
    expect(c[0].moves.map((m) => m.san).sort()).toEqual(['Bc4', 'Nf3']);
    expect(c[0].line).toBe('1. e4 e5');
    // do lado das pretas, as mesmas duas jogadas do adversário não são conflito
    expect(findConflicts(gamesToMoves(games, 'r1', 'black'))).toHaveLength(0);
  });

  it('reporta lances ilegais e continua', () => {
    const [g] = parsePgn('1. e4 e5 2. Ke3 Nc6 (2... Nf6) *');
    expect(g.errors.length).toBe(1);
    expect(g.moves.map((m) => m.san)).toEqual(['e4', 'e5']);
  });

  it('suporta FEN inicial, peso [%w] e comentários ;', () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const [g] = parsePgn(`[SetUp "1"]\n[FEN "${fen}"]\n\n2. Nf3 {x [%w 7] [%clk 0:01:00]} Nc6 ; linha\n3. Bb5 *`);
    expect(g.rootFen).toBe(normalizeFen(fen));
    expect(g.moves[0].weight).toBe(7);
    expect(g.moves[0].comment).toBe('x');
    expect(g.moves[1].comment).toBe('linha');
  });

  it('normaliza FEN sem en passant inútil', () => {
    expect(normalizeFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1')).toBe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -');
  });

  it('exporta PGN que volta a ser lido igual', () => {
    const moves = gamesToMoves(parsePgn(PGN), 'r1', 'white');
    const out = exportPgn(moves, { Event: 'x' }, START);
    const again = gamesToMoves(parsePgn(out), 'r1', 'white');
    const k = (ms: typeof moves) => ms.map((m) => m.key).sort();
    expect(k(again)).toEqual(k(moves));
    expect(again.find((m) => m.san === 'Nf6')!.comment).toBe('Dois cavalos');
  });

  it('aguenta ~2000 posições depressa', () => {
    // gera ~2000 posições com passeios aleatórios determinísticos
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const lines: string[] = [];
    for (let i = 0; i < 160; i++) {
      const c = new Chess();
      for (let p = 0; p < 14; p++) {
        const ms = c.moves();
        if (!ms.length) break;
        c.move(ms[Math.floor(rnd() * Math.min(ms.length, 4))]);
      }
      lines.push(c.pgn());
    }
    const text = lines.map((l) => `[Event "x"]\n\n${l} *`).join('\n\n');
    const t0 = performance.now();
    const games = parsePgn(text);
    const moves = gamesToMoves(games, 'r', 'white');
    const g = new RepGraph('white', moves);
    const dt = performance.now() - t0;
    expect(g.size).toBeGreaterThan(1000);
    expect(dt).toBeLessThan(3000);
  });
});

describe('regras (fen.ts)', () => {
  it('roque em UCI standard, 0-0 tolerado, promoção', async () => {
    const { applyMove, legalDests, isPromotion } = await import('../src/lib/fen');
    const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq -';
    expect(applyMove(fen, 'O-O')).toMatchObject({ uci: 'e1g1', san: 'O-O' });
    expect(applyMove(fen, '0-0-0')).toMatchObject({ uci: 'e1c1', san: 'O-O-O' });
    expect(applyMove(fen, 'e1g1')?.san).toBe('O-O');
    expect(applyMove(fen, 'e1h1')?.uci).toBe('e1g1'); // arrastar rei para a torre
    expect(legalDests(fen).get('e1')).toContain('g1');
    const p = '8/4P3/8/8/8/8/k7/4K3 w - -';
    expect(isPromotion(p, 'e7', 'e8')).toBe(true);
    expect(applyMove(p, 'e7e8n')?.san).toBe('e8=N');
    expect(applyMove(p, 'e8=Q+')?.uci).toBe('e7e8q');
    expect(applyMove(START, 'e5')).toBeNull();
  });

  it('SAN tolerante e lances inválidos', async () => {
    const { applyMove } = await import('../src/lib/fen');
    expect(applyMove(START, 'Pe4')?.uci).toBe('e2e4');
    expect(applyMove(START, 'Nf3+!?')?.san).toBe('Nf3');
    expect(applyMove(START, 'e2e4q')).toBeNull(); // promoção num lance que não promove
    expect(applyMove(START, '--')).toBeNull();
    expect(applyMove(START, 'xyz e4')).toBeNull();
    const knights = 'k7/8/8/8/8/8/8/1N2KN2 w - -'; // Nd2 ambíguo
    expect(applyMove(knights, 'Nd2')).toBeNull();
    expect(applyMove(knights, 'Nbd2')?.uci).toBe('b1d2');
    expect(applyMove(knights, 'b1d2')?.san).toBe('Nbd2');
  });

  it('legalUcis: roque e1g1 e promoções expandidas', async () => {
    const { legalUcis, legalDests } = await import('../src/lib/fen');
    expect(legalUcis(START)).toHaveLength(20);
    const castle = legalUcis('r3k2r/8/8/8/8/8/8/R3K2R w KQkq -');
    expect(castle).toContain('e1g1');
    expect(castle).toContain('e1c1');
    expect(castle).not.toContain('e1h1');
    expect(legalUcis('8/4P3/8/8/8/8/k7/4K3 w - -').filter((u) => u.startsWith('e7')).sort()).toEqual(['e7e8b', 'e7e8n', 'e7e8q', 'e7e8r']);
    expect(legalDests('r3k2r/8/8/8/8/8/8/R3K2R w KQkq -').get('e1')).toEqual(expect.arrayContaining(['g1', 'h1', 'c1', 'a1']));
  });

  it('FEN: roques sem torre caem, en passant só com captura legal, posições ilegais lançam', async () => {
    const { normalizeFen, posFromFen } = await import('../src/lib/fen');
    expect(normalizeFen('4k3/8/8/8/8/8/8/4K2R w KQkq - 0 1')).toBe('4k3/8/8/8/8/8/8/4K2R w K -');
    expect(normalizeFen('rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1')).toBe('rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3');
    expect(() => posFromFen('lixo')).toThrow(/FEN|Invalid/);
    expect(() => posFromFen('8/8/8/8/8/8/8/4K3 w - -')).toThrow(); // sem rei preto
    expect(() => posFromFen('4k3/8/8/8/8/8/8/4RK2 w - -')).toThrow(); // o rei de quem não joga em xeque
  });
});
