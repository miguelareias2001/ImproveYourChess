import { bishopAttacks, pawnAttacks } from 'chessops/attacks';
import { makeSan } from 'chessops/san';
import type { NormalMove, Role } from 'chessops/types';
import { makeSquare, parseSquare } from 'chessops/util';
import { fullFen, parseMove, posFromFen } from './fen';

const NAMES: Record<Role, [string, 'o' | 'a']> = {
  pawn: ['peão', 'o'], knight: ['cavalo', 'o'], bishop: ['bispo', 'o'], rook: ['torre', 'a'], queen: ['dama', 'a'], king: ['rei', 'o'],
};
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
  if (san.startsWith('O-O')) return 'Põe o rei em segurança e liga as torres.';
  const me = pos.turn;
  const piece = pos.board.get(move.from)!;
  const from = makeSquare(move.from);
  const to = makeSquare(move.to);
  const check = /[+#]$/.test(san);
  const victim = pos.board.get(move.to)?.role ?? (san.includes('x') ? 'pawn' : undefined); // en passant: casa vazia
  if (victim) {
    const [m, ma] = NAMES[piece.role];
    const [c, ca] = NAMES[victim];
    if (piece.role === victim ? piece.role !== 'pawn' : MINOR.has(piece.role) && MINOR.has(victim)) {
      return `Troca ${ma} ${m} pel${ca} ${c} adversári${ca}.`;
    }
    return `Captura ${ca} ${c}${check ? ' com xeque' : ''}.`;
  }
  if (check) return 'Dá xeque e obriga o rei adversário a reagir.';
  const f = FIANCHETTO[to];
  if (piece.role === 'pawn' && f && pos.board.get(parseSquare(f[0])!)?.role === 'bishop') return `Prepara o fianqueto: o bispo vai para ${f[1]}.`;
  if (piece.role === 'bishop' && Object.values(FIANCHETTO).some(([h, s]) => h === from && s === to)) return 'Fianqueto: o bispo domina a grande diagonal.';
  if (HOME[from] === piece.role && from[1] === (me === 'white' ? '1' : '8')) {
    return piece.role === 'knight' ? 'Desenvolve o cavalo e aponta ao centro.' : 'Desenvolve o bispo para uma diagonal ativa.';
  }
  if (piece.role !== 'pawn') return '';
  if (Array.from(pawnAttacks(me, move.to)).some((s) => CENTER.has(makeSquare(s)) && pos.board.get(s)?.role === 'pawn' && pos.board.get(s)?.color !== me)) {
    return 'Desafia o peão central do adversário.';
  }
  if (CENTER.has(to)) return 'Ocupa o centro com o peão.';
  // peão que abre caminho a um bispo ainda em casa
  const after = pos.clone();
  after.play(move);
  const reach = (occ: typeof pos.board.occupied, sq: number) => bishopAttacks(sq, occ).size();
  const bishops = Array.from(pos.board.pieces(me, 'bishop')).filter((s) => HOME[makeSquare(s)] === 'bishop');
  if (bishops.some((s) => reach(after.board.occupied, s) > reach(pos.board.occupied, s))) return 'Abre caminho ao bispo.';
  return '';
}
