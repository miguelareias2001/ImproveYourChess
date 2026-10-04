import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { bookPolicy, parseBook } from '../src/lib/book';
import { normalizeFen, START_FEN } from '../src/lib/fen';
import { humanPolicy } from '../src/lib/play';
import type { Settings } from '../src/lib/types';

vi.mock('../src/lib/lichess', () => ({ bucketsForChessCom: () => [], explorer: async () => null }));
vi.mock('../src/lib/maiaClient', () => ({ maia: async () => ({ policy: [{ uci: 'maia', p: 1 }] }) }));

const text = readFileSync('public/opening-book.txt', 'utf8');
const book = parseBook(text);
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const top = (fen: string, rating: number, n = 2) => bookPolicy(book, fen, rating).slice(0, n).map((m) => m.uci).sort();

describe('livro de aberturas', () => {
  it('posições com a mesma normalização da app', () => {
    for (const epd of book.keys()) expect(normalizeFen(`${epd} 0 1`)).toBe(epd);
  });

  it('no início dominam 1.e4 e 1.d4; depois de 1.e4, ...e5 e ...c5 (abaixo de 1400 o ...d5 passa o ...c5)', () => {
    expect(top(AFTER_E4, 2200)).toEqual(['c7c5', 'e7e5']);
    for (const r of [1000, 1600, 2200]) {
      expect(top(START_FEN, r)).toEqual(['d2d4', 'e2e4']);
      expect(top(AFTER_E4, r, 3)).toEqual(expect.arrayContaining(['c7c5', 'e7e5']));
      const p = bookPolicy(book, START_FEN, r);
      expect(p.reduce((a, m) => a + m.p, 0)).toBeGreaterThan(0.9);
      expect(p.every((m) => m.p >= 0.02)).toBe(true);
    }
  });

  it('posição fora do livro: vazio', () => {
    expect(bookPolicy(book, '4k3/8/8/8/8/8/8/4K2R w K - 0 1', 1500)).toEqual([]);
  });
});

describe('humanPolicy sem Explorer', () => {
  vi.stubGlobal('document', { baseURI: 'http://localhost/' });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(text)));
  const s = {} as Settings;

  it('livro nos meios-lances 0..9; Maia depois, ou com a posição fora do livro', async () => {
    expect((await humanPolicy(START_FEN, 0, 1200, 1200, s))[0].uci).toMatch(/^(e2e4|d2d4)$/);
    expect(await humanPolicy(START_FEN, 10, 1200, 1200, s)).toEqual([{ uci: 'maia', p: 1 }]);
    expect(await humanPolicy('4k3/8/8/8/8/8/8/4K2R w K - 0 1', 4, 1200, 1200, s)).toEqual([{ uci: 'maia', p: 1 }]);
  });
});
