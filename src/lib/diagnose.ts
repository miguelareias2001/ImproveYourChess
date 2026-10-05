import { applyMove, inCheck, START, turnOf, type Color } from './fen';
import type { ChessComGameRecord, Mistake, MistakeCategory } from './types';
import type { EngineLine } from './uci';

/**
 * Diagnóstico de uma partida: encontra os teus lances que deitaram fora a vantagem e diz de que tipo é o erro.
 * O motor entra por parâmetro (`Evaluate`), para se poder testar com avaliações falsas.
 */

export type Evaluate = (fen: string, nodes: number, multiPv?: number) => Promise<EngineLine[]>;
/** O lance certo (`accepted`) é raro para o teu nível? undefined se não houver como saber. */
export type IsHard = (fen: string, accepted: string[], ply: number) => Promise<boolean | undefined>;

/** Versão do diagnóstico gravada em cada partida: subir para reanalisar tudo. */
export const DIAGNOSIS_V = 1;
const SHALLOW = 20_000;
const DEEP = 200_000;
const MISTAKE = 0.2; // perda mínima de probabilidade de ganhar (escala −1..1 do Lichess)
const ACCEPT = 0.1; // lances quase tão bons como o melhor também contam como certos
const SKIP_PLIES = 8; // os primeiros lances são teoria
const LOST = -0.8; // já perdido antes do lance: não interessa
const STILL_WON = 0.6; // continua ganho depois do lance: não interessa
export const HARD_SHARE = 0.1;

/** Probabilidade de ganhar em −1..1 a partir de centipeões (fórmula do Lichess). */
export const winChances = (cp: number) => 2 / (1 + Math.exp(-0.00368208 * cp)) - 1;

/** Linha principal do motor; sem lances: mate (perdeu quem joga) ou afogamento (empate). */
const top = (lines: EngineLine[], fen: string): EngineLine => lines[0] ?? { cp: inCheck(fen) ? -10000 : 0, pv: [] };

const VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

/** Material de `color` menos o do adversário. */
export function material(fen: string, color: Color): number {
  let sum = 0;
  for (const ch of fen.split(' ')[0]) {
    const v = VALUES[ch.toLowerCase()];
    if (v) sum += (ch === ch.toUpperCase()) === (color === 'white') ? v : -v;
  }
  return sum;
}

/** Ganho de material de `color` ao longo de `line` (até 6 meios-lances, contado depois de pares completos). */
export function materialSwing(fen: string, line: string[], color: Color): number {
  let k = Math.min(6, line.length);
  if (k % 2 && k > 1) k--;
  let f = fen;
  for (const uci of line.slice(0, k)) {
    const m = applyMove(f, uci);
    if (!m) break;
    f = m.toFen;
  }
  return material(f, color) - material(fen, color);
}

/** Peças (sem peões nem reis) no tabuleiro. */
const pieces = (fen: string) => [...fen.split(' ')[0]].filter((c) => /[nbrq]/i.test(c)).length;

export interface Classify {
  fen: string;
  ply: number;
  color: Color;
  played: string;
  best: EngineLine;
  reply: string[];
  clock?: number; // segundos que tinhas antes do lance
  baseTime?: number;
}

/** Tipo do erro: a primeira regra que se aplica. */
export function classify(c: Classify): MistakeCategory {
  if (c.clock !== undefined && c.baseTime && c.clock < Math.min(30, 0.1 * c.baseTime)) return 'time';
  if (materialSwing(c.fen, [c.played, ...c.reply], c.color) <= -2) return 'hanging';
  if ((c.best.mate ?? 0) > 0 || materialSwing(c.fen, c.best.pv, c.color) >= 2) return 'tactic';
  if (c.ply < 24) return 'opening';
  if (pieces(c.fen) <= 6) return 'endgame';
  return 'middlegame';
}

/** Fração (0..1) das jogadas humanas que escolhem um dos lances certos. */
export const acceptedShare = (moves: { uci: string; p: number }[], accepted: string[]) =>
  moves.filter((m) => accepted.includes(m.uci)).reduce((a, m) => a + m.p, 0);

export type Found = Omit<Mistake, 'card' | 'errors'>;

/**
 * Erros teus numa partida. Primeiro uma passagem rápida por todas as posições; cada candidato é confirmado
 * com uma análise mais funda (3 melhores lances) antes de contar.
 */
export async function analyseGame(rec: ChessComGameRecord, evaluate: Evaluate, isHard: IsHard): Promise<Found[]> {
  const moves = rec.moves ?? [];
  const fens = [START];
  for (const uci of moves) {
    const m = applyMove(fens[fens.length - 1], uci);
    if (!m) break;
    fens.push(m.toFen);
  }
  const wc = new Map<number, number>(); // probabilidade de ganhar de quem joga em fens[i]
  const shallow = async (i: number) => {
    if (!wc.has(i)) wc.set(i, winChances(top(await evaluate(fens[i], SHALLOW), fens[i]).cp));
    return wc.get(i)!;
  };
  const out: Found[] = [];
  const hard: Promise<boolean | undefined>[] = []; // Explorer/Maia ao mesmo tempo que o Stockfish segue
  for (let i = SKIP_PLIES; i < fens.length - 1; i++) {
    if (turnOf(fens[i]) !== rec.color) continue;
    const before = await shallow(i);
    const after = -(await shallow(i + 1));
    if (before < LOST || after > STILL_WON || before - after < MISTAKE) continue;

    const lines = await evaluate(fens[i], DEEP, 3);
    if (!lines.length) continue;
    const bestWc = winChances(lines[0].cp);
    const accepted = lines.filter((l) => winChances(l.cp) >= bestWc - ACCEPT).map((l) => l.pv[0]);
    const played = moves[i];
    if (accepted.includes(played)) continue;
    const next = top(await evaluate(fens[i + 1], DEEP), fens[i + 1]);
    const afterWc = -winChances(next.cp);
    if (bestWc < LOST || afterWc > STILL_WON || bestWc - afterWc < MISTAKE) continue;

    const clock = !rec.clocks ? undefined : i >= 2 ? rec.clocks[i - 2] : rec.baseTime;
    out.push({
      key: `${rec.url}|${i}`,
      fen: fens[i],
      lastMove: moves[i - 1],
      played,
      best: accepted,
      pv: lines[0].pv,
      reply: next.pv,
      category: classify({ fen: fens[i], ply: i, color: rec.color, played, best: lines[0], reply: next.pv, clock, baseTime: rec.baseTime }),
      loss: bestWc - afterWc,
      hard: undefined,
      gameUrl: rec.url,
      ply: i,
      endTime: rec.endTime,
      opening: rec.opening,
      color: rec.color,
    });
    hard.push(isHard(fens[i], accepted, i));
  }
  const h = await Promise.all(hard);
  return out.map((f, j) => ({ ...f, hard: h[j] }));
}
