import { CATEGORY } from './mistakeExplain';
import { isNew, worth } from './srs';
import type { Mistake, MistakeCategory } from './types';

/** Um padrão de erro: um tipo de erro; os de abertura separados pelo nome da abertura. */
export interface PatternFilter { category: MistakeCategory; opening?: string }
export interface Pattern extends PatternFilter { count: number; cost: number } // cost: soma do valor de treino (`worth`)

const openingOf = (m: Mistake) => m.opening ?? '';

export const inPattern = (m: Mistake, p: PatternFilter) =>
  m.category === p.category && (p.opening === undefined || openingOf(m) === p.opening);

/** Os `n` padrões que mais vale treinar: o que te custaram, com menos peso nos lances raros para o teu nível. */
export function topPatterns(mistakes: Mistake[], n = 3): Pattern[] {
  const groups = new Map<string, Pattern>();
  for (const m of mistakes) {
    const opening = m.category === 'opening' ? openingOf(m) : undefined;
    const k = `${m.category}|${opening ?? ''}`;
    const g = groups.get(k) ?? { category: m.category, ...(opening !== undefined && { opening }), count: 0, cost: 0 };
    g.count++;
    g.cost += worth(m);
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => b.cost - a.cost).slice(0, n);
}

/** Exercícios de um padrão para treinar já: primeiro os vencidos e novos (os mais caros primeiro), depois os outros. */
export function patternQueue(mistakes: Mistake[], p: PatternFilter, now: Date, n = 10): Mistake[] {
  const ready = (m: Mistake) => +(isNew(m) || new Date(m.card.due) <= now);
  return mistakes.filter((m) => inPattern(m, p)).sort((a, b) => ready(b) - ready(a) || worth(b) - worth(a)).slice(0, n);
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

const num = (x: number) => x.toLocaleString('pt-PT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** "3,1 → 1,8 por 10 partidas" */
export const trendText = (t: Trend, unit = true) => `${num(t.before)} → ${num(t.after)}${unit ? ' por 10 partidas' : ''}`;

/** Melhorou (menos erros), piorou ou ficou igual, arredondado à décima que se mostra. */
export const trendDir = (t: Trend) => Math.sign(Math.round(t.before * 10) - Math.round(t.after * 10));

const DETAIL: Record<MistakeCategory, string> = {
  tactic: 'o melhor lance ganhava material ou dava mate',
  hanging: 'o adversário podia ganhar material logo a seguir',
  time: 'com menos de 30 segundos no relógio',
  endgame: 'com poucas peças no tabuleiro',
  middlegame: 'perdeste vantagem sem uma tática à vista',
  opening: 'nos primeiros 12 lances',
};

export function patternTitle(p: PatternFilter): string {
  return p.category === 'opening' ? `Abertura: ${p.opening || 'sem nome'}` : CATEGORY[p.category];
}

/** Uma frase em português simples: quantas vezes e o que aconteceu. */
export function patternDetail(p: Pattern): string {
  return `${p.count === 1 ? '1 erro' : `${p.count} erros`}: ${DETAIL[p.category]}.`;
}
