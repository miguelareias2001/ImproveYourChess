import { legalUcis } from './fen';

/**
 * Entrada e saída do Maia-2 rapid (modelo que prevê o lance de um humano de certo rating).
 * O modelo vê sempre o tabuleiro do lado de quem joga: com as pretas a jogar, espelha as filas e troca as cores.
 * Tabuleiro: 18 planos de 8×8 (índice plano*64 + fila*8 + coluna): P N B R Q K p n b r q k, vez (sempre 1),
 * roques K Q k q, casa de en passant.
 * Lances: para cada casa a1, b1, …, h8, os destinos de uma dama e depois de um cavalo nessa casa (da casa mais alta
 * para a mais baixa); no fim as promoções das brancas, coluna a coluna (em frente, à esquerda, à direita; q r b n).
 */

const PIECES = 'PNBRQKpnbrqk';
const PROMOS = 'qrbn';
const QUEEN = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];

const name = (s: number) => String.fromCharCode(97 + (s % 8)) + (Math.floor(s / 8) + 1);

function targets(from: number, steps: number[][], slide: boolean): number[] {
  const out: number[] = [];
  for (const [df, dr] of steps) {
    for (let f = (from % 8) + df, r = Math.floor(from / 8) + dr; f >= 0 && f < 8 && r >= 0 && r < 8; f += df, r += dr) {
      out.push(r * 8 + f);
      if (!slide) break;
    }
  }
  return out.sort((a, b) => b - a);
}

const MOVES: string[] = [];
for (let from = 0; from < 64; from++) {
  for (const to of [...targets(from, QUEEN, true), ...targets(from, KNIGHT, false)]) MOVES.push(name(from) + name(to));
}
for (let f = 0; f < 8; f++) {
  for (const t of [f, f - 1, f + 1]) if (t >= 0 && t < 8) for (const p of PROMOS) MOVES.push(`${name(48 + f)}${name(56 + t)}${p}`);
}

/** Número de saídas do modelo (1880). */
export const MOVE_COUNT = MOVES.length;
const INDEX = new Map(MOVES.map((m, i) => [m, i]));

/** Categoria de rating do Maia-2: <1100, 1100–1199, …, 1900–1999, ≥2000 (0..10). */
export function eloCategory(elo: number): number {
  return Math.min(10, Math.max(0, Math.floor((elo - 1000) / 100)));
}

/** Tabuleiro [18×8×8] da posição, do ponto de vista de quem joga. */
export function encode(fen: string): Float32Array {
  const [placement, turn, castling, ep] = fen.split(' ');
  const black = turn === 'b';
  const swap = (ch: string) => (black ? (ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase()) : ch);
  const t = new Float32Array(18 * 64);
  placement.split('/').forEach((row, i) => {
    const rank = black ? i : 7 - i;
    let file = 0;
    for (const ch of row) {
      const n = Number(ch);
      if (n) { file += n; continue; }
      t[PIECES.indexOf(swap(ch)) * 64 + rank * 8 + file] = 1;
      file++;
    }
  });
  t.fill(1, 12 * 64, 13 * 64);
  [...'KQkq'].forEach((c, i) => { if (castling.includes(swap(c))) t.fill(1, (13 + i) * 64, (14 + i) * 64); });
  if (ep && ep !== '-') t[17 * 64 + (black ? 8 - Number(ep[1]) : Number(ep[1]) - 1) * 8 + ep.charCodeAt(0) - 97] = 1;
  return t;
}

/** Índice do lance (UCI standard, roque e1g1) na saída do modelo; com as pretas a jogar, espelhado. */
export function moveIndex(uci: string, black: boolean): number {
  const m = black ? uci.replace(/\d/g, (r) => String(9 - Number(r))) : uci;
  return INDEX.get(m) ?? -1;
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

/** Probabilidade de ganhar de quem joga, a partir do valor do modelo (-1 perde, 1 ganha). */
export function winProb(value: number): number {
  return Math.min(1, Math.max(0, value / 2 + 0.5));
}
