import type { PieceSymbol, Square } from 'chess.js';
import { parseMove, posFromFen, type Position } from './fen';
import { t, type Key } from './i18n';

const ROLE: Record<PieceSymbol, 'pawn' | 'knight' | 'bishop' | 'rook' | 'queen' | 'king'> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const MINOR = new Set<PieceSymbol>(['n', 'b']);
const CENTER = new Set(['d4', 'e4', 'd5', 'e5']);
const HOME: Record<string, PieceSymbol> = { b1: 'n', g1: 'n', c1: 'b', f1: 'b', b8: 'n', g8: 'n', c8: 'b', f8: 'b' };
// casa do peão do fianqueto → [casa do bispo em casa, casa do fianqueto]
const FIANCHETTO: Record<string, [string, string]> = { g3: ['f1', 'g2'], b3: ['c1', 'b2'], g6: ['f8', 'g7'], b6: ['c8', 'b7'] };

/** Casa a (df, dr) de `sq`, ou undefined fora do tabuleiro. */
const shift = (sq: string, df: number, dr: number): Square | undefined => {
  const f = sq.charCodeAt(0) - 97 + df;
  const r = Number(sq[1]) + dr;
  return f >= 0 && f < 8 && r >= 1 && r <= 8 ? (String.fromCharCode(97 + f) + r) as Square : undefined;
};

/** Quantas casas ataca um bispo em `sq` (até à primeira peça de cada diagonal, inclusive). */
function bishopReach(pos: Position, sq: string): number {
  let n = 0;
  for (const [df, dr] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    for (let s = shift(sq, df, dr); s; s = shift(s, df, dr)) {
      n++;
      if (pos.get(s)) break;
    }
  }
  return n;
}

/**
 * Uma frase sobre a ideia do lance `uci` na posição `fen`: o comentário do PGN se houver,
 * senão regras simples (roque, captura, xeque, fianqueto, desenvolvimento, centro). '' se nada se aplica.
 */
export function explain(fen: string, uci: string, comment = ''): string {
  if (comment) return comment;
  let pos;
  try { pos = posFromFen(fen); } catch { return ''; }
  const move = parseMove(pos, uci);
  if (!move) return '';
  if (move.isKingsideCastle() || move.isQueensideCastle()) return t('explain.castle');
  const me = move.color;
  const piece = move.piece;
  const { from, to } = move;
  const check = /[+#]$/.test(move.san);
  const victim = move.captured; // en passant incluído
  if (victim) {
    if (piece === victim ? piece !== 'p' : MINOR.has(piece) && MINOR.has(victim)) {
      return t(`explain.trade.${ROLE[piece]}.${ROLE[victim]}` as Key);
    }
    return t(check ? 'explain.captureCheck' : 'explain.capture', { piece: t(`explain.the.${ROLE[victim]}` as const) });
  }
  if (check) return t('explain.check');
  const f = FIANCHETTO[to];
  if (piece === 'p' && f && pos.get(f[0] as Square)?.type === 'b') return t('explain.prepFianchetto', { sq: f[1] });
  if (piece === 'b' && Object.values(FIANCHETTO).some(([h, s]) => h === from && s === to)) return t('explain.fianchetto');
  if (HOME[from] === piece && from[1] === (me === 'w' ? '1' : '8')) {
    return t(piece === 'n' ? 'explain.devKnight' : 'explain.devBishop');
  }
  if (piece !== 'p') return '';
  const dr = me === 'w' ? 1 : -1;
  if ([shift(to, -1, dr), shift(to, 1, dr)].some((s) => s && CENTER.has(s) && pos.get(s)?.type === 'p' && pos.get(s)?.color !== me)) {
    return t('explain.challenge');
  }
  if (CENTER.has(to)) return t('explain.centre');
  // peão que abre caminho a um bispo ainda em casa
  const bishops = pos.findPiece({ type: 'b', color: me }).filter((s) => HOME[s] === 'b');
  const before = bishops.map((s) => bishopReach(pos, s));
  pos.move(move);
  if (bishops.some((s, i) => bishopReach(pos, s) > before[i])) return t('explain.openBishop');
  return '';
}
