import type { PackSkill, Skill } from './puzzles';
import type { MistakeCategory, PuzzleRecord } from './types';

/** As seis competências da ficha, pela ordem em que aparecem. */
export const SKILLS: Skill[] = ['tactic', 'calc', 'endgame', 'opening', 'safety', 'time'];

/** A competência a que pertence cada tipo de erro das tuas partidas (o chefe do padrão aparece ao lado da barra). */
export const SKILL_OF: Record<MistakeCategory, Skill> = {
  tactic: 'tactic',
  middlegame: 'calc',
  endgame: 'endgame',
  opening: 'opening',
  hanging: 'safety',
  time: 'time',
};

/** Sem teste de nível nem partidas, começa-se aqui. */
export const DEFAULT_START = 1000;
/** Abaixo de tantas tentativas a barra é só uma estimativa. */
export const ESTIMATE_BELOW = 5;
/** A mudança mostrada é contra o rating de há tantos dias. */
export const DELTA_DAYS = 30;

const MIN = 500;
const MAX = 2700;
const clamp = (r: number, lo = MIN, hi = MAX) => Math.max(lo, Math.min(hi, Math.round(r)));

export interface SkillRating {
  rating: number;
  delta: number; // contra há 30 dias
  n: number; // problemas novos resolvidos ou falhados
}

/** Pontuação esperada contra um problema de `item` (Elo, como o rating dos problemas do Lichess). */
export const expected = (r: number, item: number) => 1 / (1 + 10 ** ((item - r) / 400));
/** Quanto mexe cada resultado: muito no início, depois estabiliza. */
const kFactor = (n: number) => Math.max(16, 100 / Math.sqrt(n + 1));

/**
 * A ficha: cada competência começa em `start` (o teste de nível) e mexe com cada primeira tentativa a um problema que
 * ainda não tinhas visto, pela ordem em que os fizeste. As revisões e o teste de nível não contam.
 */
export function skillSheet(records: PuzzleRecord[], start: number, now = Date.now()): Map<Skill, SkillRating> {
  const since = now - DELTA_DAYS * 86_400_000;
  const state = new Map(SKILLS.map((s) => [s, { rating: start, old: start, n: 0 }]));
  for (const p of records.filter((p) => !p.placement).sort((a, b) => a.ts - b.ts)) {
    const s = state.get(p.skill)!;
    s.rating = clamp(s.rating + kFactor(s.n) * (+p.ok - expected(s.rating, p.rating)));
    s.n++;
    if (p.ts <= since) s.old = s.rating;
  }
  return new Map([...state].map(([k, s]) => [k, { rating: s.rating, delta: s.rating - s.old, n: s.n }]));
}

/** As competências mais fracas primeiro (as estimativas contam como fracas: falta medi-las). */
export const weakestFirst = (sheet: Map<Skill, SkillRating>) =>
  [...SKILLS].sort((a, b) => +(sheet.get(b)!.n < ESTIMATE_BELOW) - +(sheet.get(a)!.n < ESTIMATE_BELOW) || sheet.get(a)!.rating - sheet.get(b)!.rating);

/** Patamares da barra (`skill.level.*`): descrevem onde estás, sem títulos. */
const LEVELS = [1000, 1400, 1800, 2200];
export const levelOf = (r: number) => LEVELS.filter((l) => r >= l).length;

/** Teste de nível: 10 problemas; cada resposta mexe o alvo cada vez menos (procura binária). */
export const PLACEMENT_STEPS = [400, 300, 220, 160, 120, 90, 70, 50, 40, 30];
const PLACEMENT_SKILLS: PackSkill[] = ['tactic', 'safety', 'endgame', 'calc', 'opening'];

/** Por onde começa o teste: um pouco acima do teu rating de partidas (os problemas do Lichess têm ratings mais altos). */
export const placementStart = (gameRating?: number) => (gameRating === undefined ? DEFAULT_START : clamp(gameRating + 300, 600, 2400));

/** O alvo depois das respostas dadas (é também o resultado do teste ao fim de 10). */
export const placementRating = (start: number, answers: boolean[]) =>
  answers.reduce((r, ok, i) => clamp(r + (ok ? 1 : -1) * PLACEMENT_STEPS[i]), start);

/** A competência do problema `i` do teste (alternam, para o nível valer para todas). */
export const placementSkill = (i: number) => PLACEMENT_SKILLS[i % PLACEMENT_SKILLS.length];

/** Gestão do tempo: problemas de tática com relógio, 15 s mais 5 s por lance teu. */
export const timeLimit = (solverMoves: number) => 15 + 5 * solverMoves;
