import { Chess, type Move, type Square } from 'chess.js';
import { t } from './i18n';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export type Color = 'white' | 'black';
export type Position = Chess;

/** Posição a partir de FEN (completa ou sem contadores). Lança erro se inválida. */
export function posFromFen(fen: string): Position {
  let pos: Position;
  try {
    pos = new Chess(fen.trim());
  } catch (e) {
    throw new Error(t(/king|pawns/.test(String(e)) ? 'fen.illegal' : 'fen.invalid', { fen }));
  }
  pos.setCastlingRights('w', {}); // tira roques sem rei e torre nas casas iniciais (das duas cores)
  const me = pos.turn();
  if (pos.isAttacked(pos.findPiece({ type: 'k', color: me === 'w' ? 'b' : 'w' })[0], me)) throw new Error(t('fen.illegal', { fen }));
  return pos;
}

/**
 * FEN normalizada (RF-03) de uma posição: colocação, vez, roques e en passant
 * (só quando há captura legal), sem contadores. Transposições coincidem.
 */
export function epd(pos: Position): string {
  return stripCounters(pos.fen());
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

const UCI_RE = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;
const SAN_RE = /^(?:P?[NBRQK]?[a-h]?[1-8]?[-x]?[a-h][1-8](?:=?[NBRQnbrq])?|[O0]-[O0](?:-[O0])?)[+#]?[!?]*$/;

const promoting = (pos: Position, from: string, to: string) => pos.get(from as Square)?.type === 'p' && (to[1] === '8' || to[1] === '1');

/**
 * Joga em `pos` (muta) um lance em SAN (tolerante: 0-0, sufixos, P inicial) ou UCI; undefined (e `pos` intacta) se ilegal.
 * O lance devolvido traz `san`, `lan` (UCI standard, roque como e1g1) e as FEN `before`/`after`.
 */
export function playMove(pos: Position, move: string): Move | undefined {
  const u = UCI_RE.exec(move);
  let m: string | { from: string; to: string; promotion?: string };
  if (u) {
    const [, from, dest, promotion] = u;
    if (!!promotion !== promoting(pos, from, dest)) return undefined;
    const piece = pos.get(from as Square);
    const target = pos.get(dest as Square);
    // rei para a torre (arrastar o rei para a torre) → roque standard
    const to = piece?.type === 'k' && target?.type === 'r' && target.color === piece.color ? (dest[0] > from[0] ? 'g' : 'c') + from[1] : dest;
    m = { from, to, promotion };
  } else if (SAN_RE.test(move)) {
    m = move.replace(/0/g, 'O').replace(/^P/, '');
  } else return undefined;
  try {
    return pos.move(m);
  } catch {
    return undefined;
  }
}

/** Como `playMove`, mas sem mexer em `pos`. */
export function parseMove(pos: Position, move: string): Move | undefined {
  const m = playMove(pos, move);
  if (m) pos.undo();
  return m;
}

/** Aplica um lance (SAN ou UCI) e devolve {san, uci, toFen normalizada}; null se ilegal. */
export function applyMove(fen: string, move: string): { san: string; uci: string; toFen: string } | null {
  let pos: Position;
  try {
    pos = posFromFen(fen);
  } catch {
    return null;
  }
  const m = playMove(pos, move);
  return m ? { san: m.san, uci: m.lan, toFen: stripCounters(m.after) } : null;
}

export function uciToSan(fen: string, uci: string): string | null {
  return applyMove(fen, uci)?.san ?? null;
}

/** Lances legais em UCI standard (roque como e1g1, promoções em q, r, b e n). */
export function legalUcis(fen: string): string[] {
  return posFromFen(fen).moves({ verbose: true }).map((m) => m.lan);
}

/** Mapa origem -> destinos legais, para o tabuleiro (o roque também como rei para a torre). */
export function legalDests(fen: string): Map<string, string[]> {
  const dests = new Map<string, string[]>();
  for (const m of posFromFen(fen).moves({ verbose: true })) {
    let d = dests.get(m.from);
    if (!d) dests.set(m.from, (d = []));
    if (!d.includes(m.to)) d.push(m.to);
    if (m.isKingsideCastle()) d.push('h' + m.from[1]);
    else if (m.isQueensideCastle()) d.push('a' + m.from[1]);
  }
  return dests;
}

export function isPromotion(fen: string, from: string, to: string): boolean {
  return promoting(posFromFen(fen), from, to);
}

export function inCheck(fen: string): boolean {
  return posFromFen(fen).isCheck();
}
