import { Chess } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { makeFen, parseFen } from 'chessops/fen';
import { makeSanAndPlay, parseSan } from 'chessops/san';
import type { Move, NormalMove } from 'chessops/types';
import { makeSquare, parseUci, squareFile, squareRank } from 'chessops/util';
import { normalizeMove } from 'chessops/chess';
import { t } from './i18n';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export type Color = 'white' | 'black';
export type Position = Chess;

/** Posição a partir de FEN (completa ou sem contadores). Lança erro se inválida. */
export function posFromFen(fen: string): Position {
  const setup = parseFen(fen.trim());
  if (setup.isErr) throw new Error(t('fen.invalid', { fen }));
  const pos = Chess.fromSetup(setup.value);
  if (pos.isErr) throw new Error(t('fen.illegal', { fen }));
  return pos.value;
}

/**
 * FEN normalizada (RF-03) de uma posição: colocação, vez, roques e en passant
 * (só quando há captura legal), sem contadores. Transposições coincidem.
 */
export function epd(pos: Position): string {
  return makeFen(pos.toSetup(), { epd: true });
}

export function normalizeFen(fen: string): string {
  return epd(posFromFen(fen));
}

/** Corta os contadores de uma FEN já normalizada noutros aspetos. */
export function stripCounters(fen: string): string {
  let spaces = 0;
  for (let i = 0; i < fen.length; i++) {
    if (fen.charCodeAt(i) === 32 && ++spaces === 4) return fen.slice(0, i);
  }
  return fen;
}

/** FEN completa (com contadores fictícios) a partir de uma normalizada. */
export function fullFen(nfen: string): string {
  return nfen.split(' ').length === 4 ? `${nfen} 0 1` : nfen;
}

export function turnOf(fen: string): Color {
  return fen.split(' ')[1] === 'w' ? 'white' : 'black';
}

export const START = normalizeFen(START_FEN);

/** UCI standard (roque como e1g1, não rei-para-torre como no chessops). */
export function stdUci(pos: Position, move: Move): string {
  const m = move as NormalMove;
  const piece = pos.board.get(m.from);
  const target = pos.board.get(m.to);
  let to = m.to;
  if (piece?.role === 'king' && target?.role === 'rook' && target.color === piece.color) {
    to = squareRank(m.from) * 8 + (squareFile(m.to) > squareFile(m.from) ? 6 : 2);
  }
  return makeSquare(m.from) + makeSquare(to) + (m.promotion ? m.promotion === 'knight' ? 'n' : m.promotion[0] : '');
}

const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

/** Interpreta um lance em SAN (tolerante: 0-0, sufixos) ou UCI; undefined se ilegal. */
export function parseMove(pos: Position, move: string): Move | undefined {
  if (UCI_RE.test(move)) {
    const m = parseUci(move);
    if (!m) return undefined;
    const n = normalizeMove(pos, m);
    return pos.isLegal(n) ? n : undefined;
  }
  const m = parseSan(pos, move);
  if (m) return m;
  const cleaned = move.replace(/0/g, 'O').replace(/[+#!?]+$/, '').replace(/^P(?=[a-h])/, '');
  return cleaned !== move ? parseSan(pos, cleaned) : undefined;
}

/** Aplica o lance a `pos` (muta) e devolve SAN + UCI standard. */
export function playMove(pos: Position, move: Move): { san: string; uci: string } {
  const uci = stdUci(pos, move);
  const san = makeSanAndPlay(pos, move);
  return { san, uci };
}

/** Aplica um lance (SAN ou UCI) e devolve {san, uci, toFen normalizada}; null se ilegal. */
export function applyMove(fen: string, move: string): { san: string; uci: string; toFen: string } | null {
  let pos: Position;
  try {
    pos = posFromFen(fullFen(fen));
  } catch {
    return null;
  }
  const m = parseMove(pos, move);
  if (!m) return null;
  const r = playMove(pos, m);
  return { ...r, toFen: epd(pos) };
}

export function uciToSan(fen: string, uci: string): string | null {
  return applyMove(fen, uci)?.san ?? null;
}

/** Mapa origem -> destinos legais, no formato do chessground. */
export function legalDests(fen: string): Map<string, string[]> {
  return chessgroundDests(posFromFen(fullFen(fen))) as Map<string, string[]>;
}

export function isPromotion(fen: string, from: string, to: string): boolean {
  const pos = posFromFen(fullFen(fen));
  const sq = parseUci(from + to);
  if (!sq || !('from' in sq)) return false;
  const p = pos.board.get(sq.from);
  const r = squareRank(sq.to);
  return p?.role === 'pawn' && (r === 7 || r === 0);
}

export function inCheck(fen: string): boolean {
  return posFromFen(fullFen(fen)).isCheck();
}
