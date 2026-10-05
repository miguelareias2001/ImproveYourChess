import { winChances } from './diagnose';
import { inPattern, patternKey, patternTrend, topPatterns, trendDir, type Pattern, type PatternFilter, type Trend } from './patterns';
import { isReady } from './srs';
import type { Mistake, ReviewLogEntry } from './types';

/**
 * Chefes: os padrões de erro que mais te custam. A vida é o que ainda não sabes de cor; feres com os
 * exercícios do padrão, dás o golpe final num duelo contra o Maia e o troféu só fica dourado quando
 * as partidas reais mostram menos erros.
 */

/** Um exercício está memorizado quando o FSRS prevê que o lembras durante pelo menos 21 dias (estabilidade). */
export const MEMORIZED_DAYS = 21;
/** Abaixo desta vida abre o duelo. */
export const DUEL_LIFE = 0.2;
export const DUEL_POSITIONS = 3;
export const DUEL_WINS = 2;
/** Meios-lances de cada partida do duelo antes da avaliação final. */
export const DUEL_PLIES = 20;
/** Quanto a probabilidade de ganhar (escala `loss`) pode cair face ao melhor lance para a posição contar como ganha. */
export const DUEL_MAX_DROP = 0.15;
/** Um chefe derrotado volta se a vida passar disto. */
export const RETURN_LIFE = 0.5;
const BOSSES = 3;
/** Quedas de probabilidade de ganhar (escala `winChances`) a partir das quais um lance conta como bom ou mau para o chefe reagir. */
const GOOD_MOVE = -0.03;
const BAD_MOVE = -0.08;
/** Na barra do duelo, onde fica o limite de derrota (queda de DUEL_MAX_DROP) e quanto vale cada extremo. */
const DUEL_SPAN = 4 * DUEL_MAX_DROP;
export const DUEL_LIMIT = 0.5 + DUEL_MAX_DROP / DUEL_SPAN;

export interface BossState {
  key: string; // `patternKey` do padrão
  duel: boolean[]; // resultado de cada posição do duelo, pela ordem de `duelPositions`
  defeatedAt?: number;
  gold?: boolean; // confirmado nas partidas reais
  returned?: boolean; // voltou depois de derrotado
  slot?: number; // lugar no caminho, fixo desde que o padrão entra (os novos entram no fim)
  updatedAt: number;
}

export const newBoss = (key: string): BossState => ({ key, duel: [], updatedAt: 0 });

const own = (mistakes: Mistake[], p: PatternFilter) => mistakes.filter((m) => inPattern(m, p));

/** Vida (0..1): parte dos exercícios do padrão que ainda não sabes de cor. Sobe se esqueceres. */
export function bossLife(mistakes: Mistake[], p: PatternFilter): number {
  const l = own(mistakes, p);
  return l.length ? l.filter((m) => m.card.stability < MEMORIZED_DAYS).length / l.length : 0;
}

/** Golpes de hoje: exercícios do padrão novos ou vencidos. Os outros esperam pelo dia deles. */
export const hitsToday = (mistakes: Mistake[], p: PatternFilter, now = new Date()) => own(mistakes, p).filter((m) => isReady(m, now)).length;

export interface Armour { total: number; left: number }

/**
 * Armadura de hoje: um escudo por exercício do padrão que estava pronto ao começar o dia (os que estão prontos agora
 * mais os que já treinaste hoje). Cada acerto à primeira parte um. Amanhã renova com os que vencem; treinar mais não dá escudos.
 */
export function armour(mistakes: Mistake[], p: PatternFilter, todayLogs: ReviewLogEntry[], now = new Date()): Armour {
  const mine = own(mistakes, p);
  const keys = new Set(mine.map((m) => m.key));
  const last = new Map<string, boolean>();
  for (const l of [...todayLogs].sort((a, b) => a.ts - b.ts)) if (l.kind === 'mistake' && keys.has(l.cardKey)) last.set(l.cardKey, l.correct);
  const shields = new Set([...mine.filter((m) => isReady(m, now)).map((m) => m.key), ...last.keys()]);
  const broken = [...last.values()].filter(Boolean).length;
  return { total: shields.size, left: shields.size - broken };
}

/** O golpe final abre quando a vida baixa dos 20%. */
export const duelReady = (life: number) => life < DUEL_LIFE;

/** Posições do duelo: as dos erros que mais te custaram neste padrão. */
export const duelPositions = (mistakes: Mistake[], p: PatternFilter) => own(mistakes, p).sort((a, b) => b.loss - a.loss).slice(0, DUEL_POSITIONS);

/** Vitórias precisas (padrões com menos de 3 posições pedem todas as que há, até 2). */
export const winsNeeded = (positions: number) => Math.min(DUEL_WINS, positions);

export function duelStatus(results: boolean[], positions: number): 'won' | 'lost' | 'playing' {
  const wins = results.filter(Boolean).length;
  if (wins >= winsNeeded(positions)) return 'won';
  return results.length - wins > positions - winsNeeded(positions) ? 'lost' : 'playing';
}

/** Posição ganha? A probabilidade de ganhar no fim não caiu mais de 0,15 face à do melhor lance no início (centipeões, para ti). */
export const duelWon = (startCp: number, endCp: number) => winChances(startCp) - winChances(endCp) <= DUEL_MAX_DROP;

/** Vida do chefe no duelo (0..1): sobe quando a tua probabilidade de ganhar cai face à do início, desce quando sobe. `DUEL_LIMIT` é o ponto em que perdes a posição. */
export const duelLife = (startCp: number, nowCp: number) =>
  Math.min(1, Math.max(0, 0.5 + (winChances(startCp) - winChances(nowCp)) / DUEL_SPAN));

/** Como o chefe reage a um lance teu: avaliação (centipeões, para ti) antes e depois. */
export function duelReaction(beforeCp: number, afterCp: number): 'good' | 'bad' | 'even' {
  const d = winChances(afterCp) - winChances(beforeCp);
  return d >= GOOD_MOVE ? 'good' : d <= BAD_MOVE ? 'bad' : 'even';
}

/** Junta o resultado de uma posição; com vitórias suficientes, o chefe fica derrotado (troféu cinzento). */
export function afterDuel(s: BossState, won: boolean, positions: number, now = Date.now()): BossState {
  const duel = [...s.duel, won];
  return duelStatus(duel, positions) === 'won' ? { key: s.key, duel, defeatedAt: now, updatedAt: now, slot: s.slot } : { ...s, duel, updatedAt: now };
}

/**
 * Erros do padrão por 10 partidas: as jogadas depois de `since` contra o mesmo número de partidas anteriores.
 * Sem pelo menos 10 de cada lado não há comparação.
 */
export function trendSince(mistakes: Mistake[], analysed: { url: string; endTime: number }[], p: PatternFilter, since: number): Trend | undefined {
  const desc = (a: { endTime: number }, b: { endTime: number }) => b.endTime - a.endTime;
  const after = analysed.filter((g) => g.endTime > since).sort(desc);
  const before = analysed.filter((g) => g.endTime <= since).sort(desc);
  const n = Math.min(after.length, before.length);
  return patternTrend(mistakes, [...after.slice(0, n), ...before.slice(0, n)], p, n);
}

/** O que a memória e as partidas mostram agora: troféu dourado, ou o chefe volta (com a vida que a memória justifica). */
export function reconcile(s: BossState, mistakes: Mistake[], analysed: { url: string; endTime: number }[], p: PatternFilter, now = Date.now()): BossState {
  if (s.defeatedAt === undefined) return s;
  const tr = trendSince(mistakes, analysed, p, s.defeatedAt);
  if (bossLife(mistakes, p) > RETURN_LIFE || (tr && trendDir(tr) < 0)) return { key: s.key, duel: [], returned: true, updatedAt: now, slot: s.slot };
  if (!s.gold && tr && trendDir(tr) > 0) return { ...s, gold: true, updatedAt: now };
  return s;
}

export interface BossRow { p: Pattern; s: BossState; life: number; hits: number; armour: Armour; trend?: Trend; played: number } // played: partidas analisadas desde a derrota

/**
 * Ecrã dos chefes: o caminho. Os 3 ativos seguem a ordem em que entraram (`slot`), sem se reordenarem quando as partidas mudam o custo dos padrões;
 * os que faltam entram no fim, do mais caro para o menos (sem os de tempo, que não se treinam com exercícios). Mais os derrotados e os próximos, ainda bloqueados.
 */
export function bossBoard(mistakes: Mistake[], analysed: { url: string; endTime: number }[], states: Map<string, BossState>, now = new Date(), todayLogs: ReviewLogEntry[] = []) {
  const groups = new Map<string, Mistake[]>(); // os erros de cada padrão, separados uma vez
  for (const m of mistakes) {
    const k = patternKey({ category: m.category, opening: m.category === 'opening' ? m.opening ?? '' : undefined });
    const g = groups.get(k);
    if (g) g.push(m);
    else groups.set(k, [m]);
  }
  const rows: BossRow[] = topPatterns(mistakes.filter((m) => m.category !== 'time'), Infinity).map((p) => {
    const k = patternKey(p);
    const mine = groups.get(k)!;
    const s = reconcile(states.get(k) ?? newBoss(k), mine, analysed, p, +now);
    const since = s.defeatedAt;
    return {
      p, s, life: bossLife(mine, p), hits: hitsToday(mine, p, now), armour: armour(mine, p, todayLogs, now),
      trend: since === undefined ? undefined : trendSince(mine, analysed, p, since),
      played: since === undefined ? 0 : analysed.filter((g) => g.endTime > since).length,
    };
  });
  const waiting = rows.filter((r) => r.s.defeatedAt === undefined);
  const slotted = waiting.filter((r) => r.s.slot !== undefined).sort((a, b) => a.s.slot! - b.s.slot! || (a.s.key < b.s.key ? -1 : 1));
  const fresh = waiting.filter((r) => r.s.slot === undefined);
  let next = Math.max(-1, ...[...states.values()].map((s) => s.slot ?? -1)) + 1;
  const entering = fresh.slice(0, Math.max(0, BOSSES - slotted.length)).map((r) => ({ ...r, s: { ...r.s, slot: next++, updatedAt: +now } }));
  return {
    active: [...slotted, ...entering].slice(0, BOSSES),
    upcoming: fresh.slice(entering.length),
    defeated: rows.filter((r) => r.s.defeatedAt !== undefined).sort((a, b) => b.s.defeatedAt! - a.s.defeatedAt!),
  };
}
