import { applyMove, START, turnOf, type Color } from './fen';
import type { Lesson } from './lessons';
import { cardKey, lineBefore, type Edge, type RepGraph } from './repertoire';
import { activeCardKeys, buildQueue, State } from './srs';
import type { ChessComGameRecord, Repertoire, ReviewLogEntry, SrsCard } from './types';

export interface ColorSummary {
  due: number;
  fresh: number; // novos disponíveis hoje
  newAvailable: number; // novos por introduzir (total)
  learning: number;
  learned: number;
  positions: number;
}

/** Contadores por cor (RF-30). Puro: recebe grafos e cartões. */
export function summarize(graphs: Record<Color, RepGraph>, cards: SrsCard[], newLeft: number, now = new Date()): Record<Color, ColorSummary> {
  const out = {} as Record<Color, ColorSummary>;
  for (const c of ['white', 'black'] as Color[]) {
    const act = activeCardKeys(graphs[c]);
    const mine = cards.filter((k) => act.has(k.key));
    const q = buildQueue(mine, now, newLeft, () => 0);
    out[c] = {
      due: q.due.length,
      fresh: q.fresh.length,
      newAvailable: q.newAvailable,
      learning: mine.filter((k) => k.card.state === State.Learning || k.card.state === State.Relearning).length,
      learned: q.learnedCount,
      positions: graphs[c].size,
    };
  }
  return out;
}

/** Posições com mais erros (RF-31). */
export function worstPositions(graphs: Record<Color, RepGraph>, cards: SrsCard[], limit = 25): { card: SrsCard; edge?: Edge }[] {
  const active = new Set([...activeCardKeys(graphs.white), ...activeCardKeys(graphs.black)]);
  return cards
    .filter((c) => active.has(c.key) && (c.errors > 0 || c.card.lapses > 0))
    .sort((a, b) => b.errors - a.errors || b.card.lapses - a.card.lapses)
    .slice(0, limit)
    .map((card) => ({ card, edge: graphs[turnOf(card.fen)].edges(card.fen).find((e) => e.uci === card.uci) }));
}

const dayKey = (ts: number) => new Date(ts).toDateString();

/** Sequência de dias com treino (a de hoje conta se ainda não treinaste hoje mas treinaste ontem) e os últimos 7 dias. */
export function streak(logs: ReviewLogEntry[], now = new Date()): { days: number; today: boolean; week: boolean[] } {
  const days = new Set(logs.map((l) => dayKey(l.ts)));
  const d = new Date(now);
  const week: boolean[] = [];
  for (let i = 6; i >= 0; i--) week.push(days.has(dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i).getTime())));
  const today = days.has(dayKey(d.getTime()));
  if (!today) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(dayKey(d.getTime()))) { n++; d.setDate(d.getDate() - 1); }
  return { days: n, today, week };
}

// ---------- Treino ----------

const DAY = 86_400_000;

/** Início do dia (hora local) de `ts`, `back` dias para trás (negativo: para a frente). */
function startOfDay(ts: number, back = 0): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - back);
  return d.getTime();
}

/** Respostas por dia nos últimos `days` dias, do mais antigo a hoje. */
export function activity(logs: ReviewLogEntry[], days = 90, now = new Date()): { day: number; n: number }[] {
  const counts = new Map<number, number>();
  for (const l of logs) { const k = startOfDay(l.ts); counts.set(k, (counts.get(k) ?? 0) + 1); }
  const out: { day: number; n: number }[] = [];
  for (let i = days - 1; i >= 0; i--) { const day = startOfDay(now.getTime(), i); out.push({ day, n: counts.get(day) ?? 0 }); }
  return out;
}

/** Maior sequência de dias seguidos com treino, em todo o histórico. */
export function bestStreak(logs: ReviewLogEntry[]): number {
  const days = [...new Set(logs.map((l) => startOfDay(l.ts)))].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  for (let i = 0; i < days.length; i++) {
    run = i && days[i] === startOfDay(days[i - 1], -1) ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

/** Segunda-feira (00:00) da semana de `ts`. */
function weekStart(ts: number): number {
  const d = new Date(startOfDay(ts));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** Início das últimas `weeks` semanas, da mais antiga a esta. */
function lastWeeks(weeks: number, now: Date): number[] {
  const first = weekStart(now.getTime());
  const out: number[] = [];
  for (let i = weeks - 1; i >= 0; i--) { const d = new Date(first); d.setDate(d.getDate() - 7 * i); out.push(d.getTime()); }
  return out;
}

export interface WeekAccuracy { start: number; answers: number; correct: number }

/** Respostas certas por semana (só revisões: os lances novos aparecem com a solução), das últimas `weeks` semanas. */
export function weeklyAccuracy(logs: ReviewLogEntry[], weeks = 12, now = new Date()): WeekAccuracy[] {
  const out: WeekAccuracy[] = lastWeeks(weeks, now).map((start) => ({ start, answers: 0, correct: 0 }));
  const byStart = new Map(out.map((w) => [w.start, w]));
  for (const l of logs) {
    if (l.wasNew) continue;
    const w = byStart.get(weekStart(l.ts));
    if (!w) continue;
    w.answers++;
    if (l.correct) w.correct++;
  }
  return out;
}

export type TrainingKind = 'opening' | 'mistake' | 'play' | 'puzzle';
export interface TrainingWeek extends Record<TrainingKind, number> { start: number; rating?: number }

const GAP_CAP = 2 * 60_000; // uma pausa maior não conta como treino

/**
 * Minutos de treino por semana e por tipo (o intervalo até à resposta anterior, no máximo 2 min) e o rating no fim
 * de cada semana (`points` por ordem de data), das últimas `weeks` semanas.
 */
export function trainingWeeks(logs: ReviewLogEntry[], points: { t: number; r: number }[], weeks = 12, now = new Date()): TrainingWeek[] {
  const out: TrainingWeek[] = lastWeeks(weeks, now).map((start) => ({ start, opening: 0, mistake: 0, play: 0, puzzle: 0 }));
  const byStart = new Map(out.map((w) => [w.start, w]));
  const sorted = [...logs].sort((a, b) => a.ts - b.ts);
  for (let i = 1; i < sorted.length; i++) {
    const w = byStart.get(weekStart(sorted[i].ts));
    if (w) w[sorted[i].kind ?? 'opening'] += Math.min(sorted[i].ts - sorted[i - 1].ts, GAP_CAP) / 60_000;
  }
  let j = 0;
  let rating: number | undefined;
  for (let i = 0; i < out.length; i++) {
    const end = i + 1 < out.length ? out[i + 1].start : Infinity;
    while (j < points.length && points[j].t < end) rating = points[j++].r;
    out[i].rating = rating;
  }
  return out;
}

export interface Progress {
  total: number;
  learned: number; // em revisão de longo prazo
  learning: number;
  fresh: number; // ainda por aprender
  pace: number; // lances novos por dia (últimos 14 dias)
  daysLeft: number | null; // dias até não haver lances por aprender, ao ritmo atual (null: ritmo 0)
}

const PACE_DAYS = 14;

/** Progresso do repertório: recebe só os cartões ativos. */
export function repertoireProgress(cards: SrsCard[], now = new Date()): Progress {
  const since = now.getTime() - PACE_DAYS * DAY;
  const learned = cards.filter((c) => c.card.state === State.Review).length;
  const fresh = cards.filter((c) => c.card.state === State.New).length;
  const pace = cards.filter((c) => (c.introducedAt ?? 0) >= since).length / PACE_DAYS;
  return { total: cards.length, learned, learning: cards.length - learned - fresh, fresh, pace, daysLeft: !fresh ? 0 : pace ? Math.ceil(fresh / pace) : null };
}

export interface LineStat { repId: string; repName: string; lesson: Lesson; answers: number; errors: number; rate: number }

/** Taxa de erro por linha (lição): respostas de revisão aos lances que essa lição ensina. Só linhas com ≥ `min` respostas. */
export function lineErrorRates(lines: { repId: string; repName: string; lesson: Lesson }[], logs: ReviewLogEntry[], min = 5): LineStat[] {
  const byCard = new Map<string, { a: number; e: number }>();
  for (const l of logs) {
    if (l.wasNew) continue;
    const c = byCard.get(l.cardKey) ?? { a: 0, e: 0 };
    c.a++;
    if (!l.correct) c.e++;
    byCard.set(l.cardKey, c);
  }
  const out: LineStat[] = [];
  for (const x of lines) {
    let answers = 0;
    let errors = 0;
    for (const k of x.lesson.newKeys) { const c = byCard.get(k); if (c) { answers += c.a; errors += c.e; } }
    if (answers >= min) out.push({ ...x, answers, errors, rate: errors / answers });
  }
  return out.sort((a, b) => b.rate - a.rate || b.answers - a.answers);
}

// ---------- Partidas ----------

export interface Tally { n: number; w: number; d: number; l: number }
export const emptyTally = (): Tally => ({ n: 0, w: 0, d: 0, l: 0 });
export function addResult(t: Tally, r: ChessComGameRecord['result']) {
  t.n++;
  if (r === 'win') t.w++;
  else if (r === 'draw') t.d++;
  else t.l++;
}
/** Pontos (vitória 1, empate ½) de 0 a 1. */
export const score = (t: Tally) => (t.n ? (t.w + t.d / 2) / t.n : 0);

export function resultsByColor(games: ChessComGameRecord[]): Record<Color, Tally> {
  const out = { white: emptyTally(), black: emptyTally() };
  for (const g of games) addResult(out[g.color], g.result);
  return out;
}

/** Meios-lances numa linha "1. e4 e5 2. Nf3". */
export const plyCount = (line: string) => line.split(/\s+/).filter((t) => t && !/^\d+\.+$/.test(t)).length;
/** "3...c5" / "4.Bb5" para o meio-lance `ply` (1 = primeiro lance das brancas). */
export const moveLabel = (ply: number, san: string) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '...'}${san}`;

export interface Departure extends Tally {
  fen: string; // posição antes do lance que sai da teoria
  played: string;
  expected?: string[]; // só quando és tu a sair
  line: string; // até à posição
  color: Color;
  mine: boolean;
  ply: number;
}

export interface Departures {
  mine: number; // partidas em que saíste tu do repertório
  opp: number; // ... em que saiu o adversário
  end: number; // chegaram ao fim do repertório
  avgMine: number; // lance médio (número de lance) em que sais tu
  avgOpp: number;
  groups: Departure[]; // por posição e lance, mais frequentes primeiro
}

/** Onde as partidas saem da teoria (o teu desvio ou um lance do adversário que o repertório não cobre). */
export function departures(games: ChessComGameRecord[]): Departures {
  const groups = new Map<string, Departure>();
  const out: Departures = { mine: 0, opp: 0, end: 0, avgMine: 0, avgOpp: 0, groups: [] };
  for (const g of games) {
    const mine = !!g.deviation;
    const dv = g.deviation ?? g.gap;
    if (!dv) { out.end++; continue; }
    const line = g.deviation ? g.deviation.line : lineBefore(dv.line);
    const ply = plyCount(line) + 1;
    if (mine) { out.mine++; out.avgMine += Math.ceil(ply / 2); } else { out.opp++; out.avgOpp += Math.ceil(ply / 2); }
    const k = `${g.color}|${dv.fen}|${dv.played}`;
    const e = groups.get(k) ?? { ...emptyTally(), fen: dv.fen, played: dv.played, expected: g.deviation?.expected, line, color: g.color, mine, ply };
    addResult(e, g.result);
    groups.set(k, e);
  }
  out.avgMine = out.mine ? out.avgMine / out.mine : 0;
  out.avgOpp = out.opp ? out.avgOpp / out.opp : 0;
  out.groups = [...groups.values()].sort((a, b) => b.n - a.n);
  return out;
}

/** Os teus cartões ao longo da teoria jogada numa partida (e, se saíste tu, o lance que devias ter jogado). */
function bookKeys(g: ChessComGameRecord, memo: Map<string, string[]>): string[] {
  const k = `${g.color}|${g.lastBookLine}|${g.deviation?.expected[0] ?? ''}`;
  let keys = memo.get(k); // milhares de partidas repetem as mesmas linhas
  if (keys) return keys;
  keys = [];
  let fen = START;
  for (const san of g.lastBookLine.split(/\s+/).filter((t) => t && !/^\d+\.+$/.test(t))) {
    const m = applyMove(fen, san);
    if (!m) break;
    if (turnOf(fen) === g.color) keys.push(cardKey(fen, m.uci));
    fen = m.toFen;
  }
  const exp = g.deviation && applyMove(g.deviation.fen, g.deviation.expected[0]);
  if (exp) keys.push(cardKey(g.deviation!.fen, exp.uci));
  memo.set(k, keys);
  return keys;
}

/**
 * Treino × resultados: partidas em linhas que já tinhas treinado (todos os teus lances da teoria jogada
 * aprendidos antes da partida) contra as outras. Partidas sem nenhum lance teu de teoria não contam.
 */
export function trainingImpact(games: ChessComGameRecord[], cards: SrsCard[]): { trained: Tally; untrained: Tally } {
  const intro = new Map(cards.map((c) => [c.key, c.introducedAt]));
  const out = { trained: emptyTally(), untrained: emptyTally() };
  const memo = new Map<string, string[]>();
  for (const g of games) {
    const keys = bookKeys(g, memo);
    if (!keys.length) continue;
    const ok = keys.every((k) => { const t = intro.get(k); return t !== undefined && t <= g.endTime; });
    addResult(ok ? out.trained : out.untrained, g.result);
  }
  return out;
}

export interface RatingSeries { timeClass: string; site?: 'lichess'; points: { t: number; r: number }[]; games: number; change90: number }

/** Rating por ritmo de jogo ao longo do tempo (o último de cada dia). Só partidas importadas com rating. */
export function ratingSeries(games: ChessComGameRecord[], now = Date.now()): RatingSeries[] {
  const by = new Map<string, ChessComGameRecord[]>();
  for (const g of games) {
    if (g.rating === undefined || !g.timeClass) continue;
    const k = `${g.site ?? ''}|${g.timeClass}`; // ratings do Lichess e do Chess.com são de escalas diferentes
    const a = by.get(k) ?? [];
    a.push(g);
    by.set(k, a);
  }
  const out: RatingSeries[] = [];
  for (const gs of by.values()) {
    const { timeClass, site } = gs[0];
    gs.sort((a, b) => a.endTime - b.endTime);
    const daily = new Map<number, { t: number; r: number }>();
    for (const g of gs) daily.set(startOfDay(g.endTime), { t: g.endTime, r: g.rating! });
    const points = [...daily.values()];
    const last = points[points.length - 1].r;
    const from = [...points].reverse().find((p) => p.t <= now - 90 * DAY) ?? points[0];
    out.push({ timeClass: timeClass!, site, points, games: gs.length, change90: last - from.r });
  }
  return out.sort((a, b) => b.games - a.games);
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');

/** O repertório (da mesma cor) cujo nome é o início do nome da abertura do Chess.com — para o botão "treinar". */
export function matchRepertoire(opening: string, color: Color, reps: Repertoire[]): Repertoire | undefined {
  const o = norm(opening);
  return reps.filter((r) => r.color === color && norm(r.name) && o.startsWith(norm(r.name))).sort((a, b) => b.name.length - a.name.length)[0];
}
