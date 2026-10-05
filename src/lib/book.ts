import { normalizeFen } from './fen';
import type { Policy } from './play';

/**
 * Livro de aberturas offline (`public/opening-book.txt`, gerado por `scripts/book.mjs` da base de dados do Lichess):
 * o que se joga nos meios-lances 0..9, onde o Maia-2 não foi treinado. Uma linha por posição: EPD e, por escalão
 * de rating de quem joga, "uci percentagem …" (vazio se houve menos de 150 partidas).
 */
export const BOOK_PLIES = 10;
/** Escalões de rating do Lichess (como em `scripts/book.mjs`): <1400, 1400–1799, ≥1800. */
const BANDS = [1400, 1800];

export type Book = Map<string, string[]>;

export function parseBook(text: string): Book {
  const book: Book = new Map();
  for (const line of text.split('\n')) {
    const [epd, ...bands] = line.split('\t');
    if (bands.length) book.set(epd, bands);
  }
  return book;
}

/** Lances do livro para um jogador de `rating` (Lichess); vazio se a posição não está no livro. Os lances < 2% ficam de fora. */
export function bookPolicy(book: Book, fen: string, rating: number): Policy {
  const t = book.get(normalizeFen(fen))?.[BANDS.filter((b) => rating >= b).length]?.split(' ') ?? [];
  const policy: Policy = [];
  for (let i = 0; i + 1 < t.length; i += 2) policy.push({ uci: t[i], p: Number(t[i + 1]) / 100 });
  return policy;
}

let loading: Promise<Book> | undefined;

/** O livro, descarregado no primeiro pedido (fica na cache do service worker); vazio se falhar (tenta de novo depois). */
export function openingBook(): Promise<Book> {
  return (loading ??= fetch(new URL('opening-book.txt', document.baseURI))
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    })
    .then(parseBook)
    .catch(() => {
      loading = undefined;
      return new Map();
    }));
}
