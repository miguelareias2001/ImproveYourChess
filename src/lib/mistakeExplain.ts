import { materialSwing } from './diagnose';
import { explain } from './explain';
import { applyMove, uciToSan } from './fen';
import { san, t } from './i18n';
import type { Mistake, MistakeCategory } from './types';

/** Nome de cada tipo de erro, em linguagem simples (getters: o texto sai na língua ativa quando é lido). */
export const CATEGORY: Record<MistakeCategory, string> = {
  get tactic() { return t('mistakeExplain.cat.tactic'); },
  get hanging() { return t('mistakeExplain.cat.hanging'); },
  get opening() { return t('mistakeExplain.cat.opening'); },
  get endgame() { return t('mistakeExplain.cat.endgame'); },
  get time() { return t('mistakeExplain.cat.time'); },
  get middlegame() { return t('mistakeExplain.cat.middlegame'); },
};

const amount = (n: number) => (n === 1 || n === 2 || n === 3 || n === 5 || n === 9 ? t(`mistakeExplain.amount.${n}` as const) : t('mistakeExplain.amount.other', { pts: n }));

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
  const move = (uci: string) => san(uciToSan(m.fen, uci) ?? uci); // na notação da língua ativa
  const played = move(m.played);
  const best = move(m.best[0]);
  const parts: string[] = [];
  const answer = applyMove(m.fen, m.played);
  const reply = answer && m.reply[0] ? uciToSan(answer.toFen, m.reply[0]) : null;
  const replySan = reply && san(reply);
  const lost = -materialSwing(m.fen, [m.played, ...m.reply], m.color);
  if (mates(m.fen, [m.played, ...m.reply])) parts.push(replySan ? t('mistakeExplain.matedFrom', { played, reply: replySan }) : t('mistakeExplain.mated', { played }));
  else if (lost >= 1 && replySan) parts.push(t('mistakeExplain.lost', { played, reply: replySan, amount: amount(lost) }));
  else parts.push(t('mistakeExplain.dropped', { played, pts: Math.round(m.loss * 50) }));
  const won = materialSwing(m.fen, m.pv, m.color);
  const idea = explain(m.fen, m.best[0]);
  if (mates(m.fen, m.pv)) parts.push(t('mistakeExplain.bestMates', { best }));
  else if (won >= 1) parts.push(t('mistakeExplain.bestWins', { best, amount: amount(won) }));
  else parts.push(idea ? `${best}: ${idea}` : t('mistakeExplain.bestMove', { best }));
  if (m.category === 'time') parts.push(t('mistakeExplain.time'));
  if (m.hard) parts.push(t('mistakeExplain.hard'));
  return parts.join(' ');
}
