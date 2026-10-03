import { materialSwing } from './diagnose';
import { explain } from './explain';
import { applyMove, uciToSan } from './fen';
import type { Mistake, MistakeCategory } from './types';

/** Nome de cada tipo de erro, em português simples. */
export const CATEGORY: Record<MistakeCategory, string> = {
  tactic: 'Tática falhada',
  hanging: 'Peça pendurada',
  opening: 'Abertura',
  endgame: 'Final',
  time: 'Pouco tempo',
  middlegame: 'Meio-jogo',
};

const AMOUNT: Record<number, string> = { 1: 'um peão', 2: 'dois peões', 3: 'uma peça', 5: 'uma torre', 9: 'a dama' };
const amount = (n: number) => AMOUNT[n] ?? `${n} pontos de material`;

/** A linha acaba em mate? */
function mates(fen: string, line: string[]): boolean {
  let f = fen;
  let san = '';
  for (const uci of line) {
    const m = applyMove(f, uci);
    if (!m) return false;
    f = m.toFen;
    san = m.san;
  }
  return san.endsWith('#');
}

/** Explicação depois de responderes: o que o teu lance da partida deixava e o que o melhor lance fazia (factos do motor). */
export function explainMistake(m: Mistake): string {
  const san = (uci: string) => uciToSan(m.fen, uci) ?? uci;
  const played = san(m.played);
  const best = san(m.best[0]);
  const parts: string[] = [];
  const answer = applyMove(m.fen, m.played);
  const replySan = answer && m.reply[0] ? uciToSan(answer.toFen, m.reply[0]) : null;
  const lost = -materialSwing(m.fen, [m.played, ...m.reply], m.color);
  if (mates(m.fen, [m.played, ...m.reply])) parts.push(`Na partida jogaste ${played} e o adversário tinha mate${replySan ? `, a começar por ${replySan}` : ''}.`);
  else if (lost >= 1 && replySan) parts.push(`Na partida jogaste ${played}: depois de ${replySan} perdias ${amount(lost)}.`);
  else parts.push(`Na partida jogaste ${played} e as tuas hipóteses de ganhar caíram ${Math.round(m.loss * 50)} pontos em 100.`);
  const won = materialSwing(m.fen, m.pv, m.color);
  const idea = explain(m.fen, m.best[0]);
  if (mates(m.fen, m.pv)) parts.push(`${best} dava mate.`);
  else if (won >= 1) parts.push(`${best} ganhava ${amount(won)}.`);
  else parts.push(idea ? `${best}: ${idea}` : `${best} era o melhor lance.`);
  if (m.category === 'time') parts.push('Tinhas pouco tempo no relógio.');
  if (m.hard) parts.push('Difícil para o teu nível: poucos jogadores do teu rating encontram este lance.');
  return parts.join(' ');
}
