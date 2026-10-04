import { bishopAttacks, pawnAttacks } from 'chessops/attacks';
import { makeSan } from 'chessops/san';
import type { NormalMove, Role } from 'chessops/types';
import { makeSquare, parseSquare } from 'chessops/util';
import { fullFen, parseMove, posFromFen } from './fen';
import { t, type Key } from './i18n';

const MINOR = new Set<Role>(['knight', 'bishop']);
const CENTER = new Set(['d4', 'e4', 'd5', 'e5']);
const HOME: Record<string, string> = { b1: 'knight', g1: 'knight', c1: 'bishop', f1: 'bishop', b8: 'knight', g8: 'knight', c8: 'bishop', f8: 'bishop' };
// casa do peão do fianqueto → [casa do bispo em casa, casa do fianqueto]
const FIANCHETTO: Record<string, [string, string]> = { g3: ['f1', 'g2'], b3: ['c1', 'b2'], g6: ['f8', 'g7'], b6: ['c8', 'b7'] };

/**
 * Uma frase sobre a ideia do lance `uci` na posição `fen`: o comentário do PGN se houver,
 * senão regras simples (roque, captura, xeque, fianqueto, desenvolvimento, centro). '' se nada se aplica.
 */
export function explain(fen: string, uci: string, comment = ''): string {
  if (comment) return comment;
  let pos;
  try { pos = posFromFen(fullFen(fen)); } catch { return ''; }
  const move = parseMove(pos, uci) as NormalMove | undefined;
  if (!move) return '';
  const san = makeSan(pos, move);
  if (san.startsWith('O-O')) return t('explain.castle');
  const me = pos.turn;
  const piece = pos.board.get(move.from)!;
  const from = makeSquare(move.from);
  const to = makeSquare(move.to);
  const check = /[+#]$/.test(san);
  const victim = pos.board.get(move.to)?.role ?? (san.includes('x') ? 'pawn' : undefined); // en passant: casa vazia
  if (victim) {
    if (piece.role === victim ? piece.role !== 'pawn' : MINOR.has(piece.role) && MINOR.has(victim)) {
      return t(`explain.trade.${piece.role}.${victim}` as Key);
    }
    return t(check ? 'explain.captureCheck' : 'explain.capture', { piece: t(`explain.the.${victim}` as const) });
  }
  if (check) return t('explain.check');
  const f = FIANCHETTO[to];
  if (piece.role === 'pawn' && f && pos.board.get(parseSquare(f[0])!)?.role === 'bishop') return t('explain.prepFianchetto', { sq: f[1] });
  if (piece.role === 'bishop' && Object.values(FIANCHETTO).some(([h, s]) => h === from && s === to)) return t('explain.fianchetto');
  if (HOME[from] === piece.role && from[1] === (me === 'white' ? '1' : '8')) {
    return t(piece.role === 'knight' ? 'explain.devKnight' : 'explain.devBishop');
  }
  if (piece.role !== 'pawn') return '';
  if (Array.from(pawnAttacks(me, move.to)).some((s) => CENTER.has(makeSquare(s)) && pos.board.get(s)?.role === 'pawn' && pos.board.get(s)?.color !== me)) {
    return t('explain.challenge');
  }
  if (CENTER.has(to)) return t('explain.centre');
  // peão que abre caminho a um bispo ainda em casa
  const after = pos.clone();
  after.play(move);
  const reach = (occ: typeof pos.board.occupied, sq: number) => bishopAttacks(sq, occ).size();
  const bishops = Array.from(pos.board.pieces(me, 'bishop')).filter((s) => HOME[makeSquare(s)] === 'bishop');
  if (bishops.some((s) => reach(after.board.occupied, s) > reach(pos.board.occupied, s))) return t('explain.openBishop');
  return '';
}
