import { CATEGORY } from './mistakeExplain';
import { isNew } from './srs';
import type { Mistake, MistakeCategory } from './types';

/** Um padrão de erro: um tipo de erro; os de abertura separados pelo nome da abertura. */
export interface PatternFilter { category: MistakeCategory; opening?: string }
export interface Pattern extends PatternFilter { count: number; loss: number }

const openingOf = (m: Mistake) => m.opening ?? '';

export const inPattern = (m: Mistake, p: PatternFilter) =>
  m.category === p.category && (p.opening === undefined || openingOf(m) === p.opening);

/** Os `n` padrões que mais probabilidade de ganhar te custaram (soma das perdas). */
export function topPatterns(mistakes: Mistake[], n = 3): Pattern[] {
  const groups = new Map<string, Pattern>();
  for (const m of mistakes) {
    const opening = m.category === 'opening' ? openingOf(m) : undefined;
    const k = `${m.category}|${opening ?? ''}`;
    const g = groups.get(k) ?? { category: m.category, ...(opening !== undefined && { opening }), count: 0, loss: 0 };
    g.count++;
    g.loss += m.loss;
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => b.loss - a.loss).slice(0, n);
}

/** Exercícios de um padrão para treinar já: primeiro os vencidos e novos (os mais caros primeiro), depois os outros. */
export function patternQueue(mistakes: Mistake[], p: PatternFilter, now: Date, n = 10): Mistake[] {
  const ready = (m: Mistake) => +(isNew(m) || new Date(m.card.due) <= now);
  return mistakes.filter((m) => inPattern(m, p)).sort((a, b) => ready(b) - ready(a) || b.loss - a.loss).slice(0, n);
}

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
