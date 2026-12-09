import { DICTS, type Key } from './i18n';
import type { Color } from './fen';

/**
 * Catálogo de aberturas populares. Cada uma monta-se como os repertórios automáticos:
 * `prefix` forçado, depois os teus lances = `prefs` (se legais e bons) ou o melhor da cloud eval,
 * e as respostas do adversário = as mais jogadas no Explorer do Lichess.
 */
export interface CatalogEntry {
  id: string; // nome e descrição: chaves `catalog.<id>` e `catalog.<id>.blurb` (i18n)
  color: Color;
  prefix: string[];
  prefs?: string[];
  show?: string[]; // lances para o tabuleiro de apresentação (por omissão, o `prefix`)
}

export const CATALOG: CatalogEntry[] = [
  { id: 'italian', color: 'white', prefix: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] },
  { id: 'ruy-lopez', color: 'white', prefix: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'] },
  { id: 'scotch', color: 'white', prefix: ['e4', 'e5', 'Nf3', 'Nc6', 'd4'] },
  { id: 'vienna', color: 'white', prefix: ['e4', 'e5', 'Nc3'] },
  { id: 'alapin', color: 'white', prefix: ['e4', 'c5', 'c3'] },
  { id: 'london', color: 'white', prefix: ['d4'], prefs: ['Bf4', 'e3', 'Nf3', 'c3', 'Nbd2', 'Bd3'], show: ['d4', 'd5', 'Bf4'] },
  { id: 'queens-gambit', color: 'white', prefix: ['d4', 'd5', 'c4'] },
  { id: 'catalan', color: 'white', prefix: ['d4', 'Nf6', 'c4', 'e6', 'g3'] },
  { id: 'english', color: 'white', prefix: ['c4'] },
  { id: 'sicilian', color: 'black', prefix: ['e4'], prefs: ['c5'], show: ['e4', 'c5'] },
  { id: 'najdorf', color: 'black', prefix: ['e4'], prefs: ['c5', 'd6', 'cxd4', 'Nf6', 'a6'], show: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'] },
  { id: 'caro-kann', color: 'black', prefix: ['e4'], prefs: ['c6', 'd5'], show: ['e4', 'c6', 'd4', 'd5'] },
  { id: 'french', color: 'black', prefix: ['e4'], prefs: ['e6', 'd5'], show: ['e4', 'e6', 'd4', 'd5'] },
  { id: 'scandinavian', color: 'black', prefix: ['e4', 'd5'] },
  { id: 'open-game', color: 'black', prefix: ['e4', 'e5'] },
  { id: 'qgd', color: 'black', prefix: ['d4', 'd5', 'c4', 'e6'] },
  { id: 'slav', color: 'black', prefix: ['d4', 'd5', 'c4', 'c6'] },
  { id: 'kings-indian', color: 'black', prefix: ['d4'], prefs: ['Nf6', 'g6', 'Bg7', 'd6', 'O-O'], show: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7'] },
  { id: 'nimzo', color: 'black', prefix: ['d4'], prefs: ['Nf6', 'e6', 'Bb4', 'd5'], show: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'] },
  { id: 'dutch', color: 'black', prefix: ['d4'], prefs: ['f5'], show: ['d4', 'f5'] },
];

/**
 * Nome (em inglês, como os do Chess.com) da abertura do catálogo que a partida segue, para as partidas que o site
 * não sabe nomear; a mais específica ganha. '' se não segue nenhuma.
 */
export function catalogOpening(sans: string[]): string {
  let best: CatalogEntry | undefined;
  let bestLen = 0;
  for (const e of CATALOG) {
    const line = e.show ?? e.prefix;
    if (line.length > bestLen && line.every((m, i) => sans[i] === m)) { best = e; bestLen = line.length; }
  }
  return best ? DICTS.en[`catalog.${best.id}` as Key].replace(/\s*\(.*\)|[’']/g, '') : '';
}
