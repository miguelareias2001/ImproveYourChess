import { namedOpening } from './chesscom';
import { num, t } from './i18n';
import { CATEGORY } from './mistakeExplain';
import { isReady, worth } from './srs';
import type { Mistake, MistakeCategory } from './types';

/** Um padrão de erro: um tipo de erro; os de abertura separados pelo nome da abertura. */
export interface PatternFilter { category: MistakeCategory; opening?: string }
export interface Pattern extends PatternFilter { count: number; cost: number } // cost: soma do valor de treino (`worth`)

const openingOf = (m: Mistake) => namedOpening(m.opening);

/** Identifica o padrão. */
const patternKey = (p: PatternFilter) => `${p.category}|${p.opening ?? ''}`;

/** O padrão de um erro. */
export const patternOf = (m: Mistake): PatternFilter => (m.category === 'opening' ? { category: m.category, opening: openingOf(m) } : { category: m.category });

export const inPattern = (m: Mistake, p: PatternFilter) =>
  m.category === p.category && (p.opening === undefined || openingOf(m) === p.opening);

/** Os `n` padrões que mais vale treinar: o que te custaram, com menos peso nos lances raros para o teu nível. */
export function topPatterns(mistakes: Mistake[], n = 3): Pattern[] {
  const groups = new Map<string, Pattern>();
  for (const m of mistakes) {
    const p = patternOf(m);
    const k = patternKey(p);
    const g = groups.get(k) ?? { ...p, count: 0, cost: 0 };
    g.count++;
    g.cost += worth(m);
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => b.cost - a.cost).slice(0, n);
}

/** Exercícios de um padrão para treinar já: primeiro os vencidos e novos (os mais caros primeiro), depois os outros. */
export function patternQueue(mistakes: Mistake[], p: PatternFilter, now: Date, n = 10): Mistake[] {
  const ready = (m: Mistake) => +isReady(m, now);
  return mistakes.filter((m) => inPattern(m, p)).sort((a, b) => ready(b) - ready(a) || worth(b) - worth(a)).slice(0, n);
}

/** Um exercício está memorizado quando o FSRS prevê que o lembras durante pelo menos 21 dias (estabilidade). */
const MEMORIZED_DAYS = 21;

/** Quantos exercícios do padrão já sabes de cor (`memorized`) de todos os que há (`total`). Desce se esqueceres. */
export function patternMemory(mistakes: Mistake[], p: PatternFilter): { memorized: number; total: number } {
  const mine = mistakes.filter((m) => inPattern(m, p));
  return { memorized: mine.filter((m) => m.card.stability >= MEMORIZED_DAYS).length, total: mine.length };
}

export interface Trend { before: number; after: number; games: number } // erros por 10 partidas; `games` em cada metade

/**
 * Estás a errar menos? Erros do padrão por 10 partidas nas `games` partidas analisadas mais recentes,
 * contra as `games` anteriores (no máximo `max` de cada lado). Com menos de 10 de cada lado não há comparação.
 */
export function patternTrend(mistakes: Mistake[], analysed: { url: string; endTime: number }[], p: PatternFilter, max = 50): Trend | undefined {
  const order = [...analysed].sort((a, b) => b.endTime - a.endTime);
  const games = Math.min(max, Math.floor(order.length / 2));
  if (games < 10) return undefined;
  const recent = new Map(order.slice(0, 2 * games).map((g, i) => [g.url, i < games]));
  let before = 0;
  let after = 0;
  for (const m of mistakes) {
    const r = recent.get(m.gameUrl);
    if (r === undefined || !inPattern(m, p)) continue;
    if (r) after++;
    else before++;
  }
  return { before: (before * 10) / games, after: (after * 10) / games, games };
}

const dec = (x: number) => num(x, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** "3,1 → 1,8 por 10 partidas" */
export function trendText(tr: Trend, unit = true): string {
  const p = { before: dec(tr.before), after: dec(tr.after) };
  return unit ? t('patterns.trend', p) : `${p.before} → ${p.after}`;
}

/** Melhorou (menos erros), piorou ou ficou igual, arredondado à décima que se mostra. */
export const trendDir = (t: Trend) => Math.sign(Math.round(t.before * 10) - Math.round(t.after * 10));

export function patternTitle(p: PatternFilter): string {
  // sem `opening` é o tipo inteiro (botão Treinar de "Erros por tipo"), não uma abertura sem nome
  return p.category === 'opening' && p.opening !== undefined ? t('patterns.opening', { name: p.opening || t('patterns.unnamed') }) : CATEGORY[p.category];
}
