import { fullFen, posFromFen, stdUci } from './fen';
import { makeSquare } from 'chessops/util';

/**
 * Entrada e saída do Maia-3 (modelo que prevê o lance de um humano de certo rating).
 * O modelo vê sempre o tabuleiro do lado de quem joga: com as pretas a jogar, espelha as filas e troca as cores.
 * Peças: P N B R Q K p n b r q k → canais 0..11; casa = fila*8 + coluna (a1 = 0).
 * Lances: origem*64 + destino; promoções 4096 + (colunaOrigem*8 + colunaDestino)*4 + {q,r,b,n}.
 */

export const MOVES = 4352;
const PIECES = 'PNBRQKpnbrqk';
const PROMOS = 'qrbn';

/** Tokens [64×12] da posição, do ponto de vista de quem joga. */
export function encode(fen: string): Float32Array {
  const [placement, turn] = fen.split(' ');
  const black = turn === 'b';
  const t = new Float32Array(64 * 12);
  placement.split('/').forEach((row, i) => {
    const rank = black ? i : 7 - i;
    let file = 0;
    for (const ch of row) {
      const n = Number(ch);
      if (n) { file += n; continue; }
      const swapped = black ? (ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase()) : ch;
      t[(rank * 8 + file) * 12 + PIECES.indexOf(swapped)] = 1;
      file++;
    }
  });
  return t;
}

const sq = (s: string, black: boolean) => (s.charCodeAt(0) - 97) + (black ? 8 - Number(s[1]) : Number(s[1]) - 1) * 8;

/** Índice do lance (UCI standard, roque e1g1) na saída do modelo. */
export function moveIndex(uci: string, black: boolean): number {
  if (uci.length > 4) return 4096 + ((uci.charCodeAt(0) - 97) * 8 + (uci.charCodeAt(2) - 97)) * 4 + PROMOS.indexOf(uci[4]);
  return sq(uci.slice(0, 2), black) * 64 + sq(uci.slice(2, 4), black);
}

/** Lances legais em UCI standard (roque como e1g1). */
export function legalUcis(fen: string): string[] {
  const pos = posFromFen(fullFen(fen));
  const out = new Set<string>();
  for (const [from, dests] of pos.allDests()) {
    for (const to of dests) {
      const uci = stdUci(pos, { from, to });
      const rank = makeSquare(to)[1];
      if (pos.board.get(from)?.role === 'pawn' && (rank === '8' || rank === '1')) for (const p of PROMOS) out.add(uci + p);
      else out.add(uci);
    }
  }
  return [...out];
}

/** Probabilidade de cada lance legal (softmax só sobre os legais), por ordem decrescente. */
export function decode(logits: ArrayLike<number>, fen: string): { uci: string; p: number }[] {
  const black = fen.split(' ')[1] === 'b';
  const moves = legalUcis(fen);
  const ls = moves.map((m) => logits[moveIndex(m, black)]);
  const max = Math.max(...ls);
  const ex = ls.map((l) => Math.exp(l - max));
  const sum = ex.reduce((a, b) => a + b, 0);
  return moves.map((uci, i) => ({ uci, p: ex[i] / sum })).sort((a, b) => b.p - a.p);
}

/** Probabilidade de ganhar de quem joga (vitória + ½ empate), a partir dos logits [derrota, empate, vitória]. */
export function winProb(v: ArrayLike<number>): number {
  const max = Math.max(v[0], v[1], v[2]);
  const [l, d, w] = [0, 1, 2].map((i) => Math.exp(v[i] - max));
  return (w + d / 2) / (l + d + w);
}
