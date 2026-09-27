import { Chess } from 'chess.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export type Color = 'white' | 'black';

/**
 * FEN normalizada (RF-03): colocação, vez, roques e casa de en passant
 * (só quando há captura en passant legal — o chess.js já o garante),
 * sem os contadores de meio-lance e de lances. Transposições coincidem.
 */
export function normalizeFen(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) throw new Error(`FEN inválida: ${fen}`);
  // Passa pelo chess.js para limpar casas de en passant sem captura possível.
  const chess = new Chess(parts.length >= 6 ? fen : `${parts.slice(0, 4).join(' ')} 0 1`);
  return chess.fen().split(' ').slice(0, 4).join(' ');
}

/** FEN completa (com contadores fictícios) a partir de uma normalizada. */
export function fullFen(nfen: string): string {
  return nfen.split(' ').length === 4 ? `${nfen} 0 1` : nfen;
}

export function turnOf(fen: string): Color {
  return fen.split(' ')[1] === 'w' ? 'white' : 'black';
}

export const START = normalizeFen(START_FEN);

export function uciOf(m: { from: string; to: string; promotion?: string }): string {
  return m.from + m.to + (m.promotion ?? '');
}

/** Converte UCI para SAN numa posição; null se ilegal. */
export function uciToSan(fen: string, uci: string): string | null {
  const chess = new Chess(fullFen(fen));
  try {
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return null;
  }
}

/** Aplica um lance (SAN ou UCI) e devolve {san, uci, toFen normalizada}; null se ilegal. */
export function applyMove(fen: string, move: string): { san: string; uci: string; toFen: string } | null {
  const chess = new Chess(fullFen(fen));
  try {
    const isUci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move);
    const m = isUci
      ? chess.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })
      : chess.move(move, { strict: false });
    return { san: m.san, uci: uciOf(m), toFen: normalizeFen(m.after) };
  } catch {
    return null;
  }
}

/** Mapa origem -> destinos legais, no formato do chessground. */
export function legalDests(fen: string): Map<string, string[]> {
  const chess = new Chess(fullFen(fen));
  const dests = new Map<string, string[]>();
  for (const m of chess.moves({ verbose: true })) {
    const arr = dests.get(m.from);
    if (arr) arr.push(m.to);
    else dests.set(m.from, [m.to]);
  }
  return dests;
}

export function isPromotion(fen: string, from: string, to: string): boolean {
  const chess = new Chess(fullFen(fen));
  return chess.moves({ verbose: true }).some((m) => m.from === from && m.to === to && !!m.promotion);
}

export function inCheck(fen: string): boolean {
  return new Chess(fullFen(fen)).inCheck();
}
