import { useEffect, useState } from 'preact/hooks';
import { useApp, type TrainPlan } from '../app';
import { winRateByOpening } from '../lib/chesscom';
import { db } from '../lib/db';
import { DIAGNOSIS_V } from '../lib/diagnose';
import { applyMove, turnOf, type Color } from '../lib/fen';
import { date, num, san, t, type Key } from '../lib/i18n';
import { buildLessons, lessonLearned, type Lesson } from '../lib/lessons';
import { RepGraph, type Edge } from '../lib/repertoire';
import { CATEGORY } from '../lib/mistakeExplain';
import { patternMemory, patternTrend, trendDir, trendText, type Trend } from '../lib/patterns';
import { activeCardKeys } from '../lib/srs';
import {
  departures, lineErrorRates, matchRepertoire, moveLabel, ratingSeries, repertoireProgress,
  resultsByColor, score, summarize, trainingImpact, weeklyAccuracy, worstPositions,
  type ColorSummary, type Departures, type LineStat, type Progress, type RatingSeries, type Tally, type TrainingKind, type TrainingWeek, type WeekAccuracy,
} from '../lib/stats';
import { allCards, listRepertoires, newIntroducedToday, startOfToday } from '../lib/store';
import type { Mistake, MistakeCategory, Repertoire, SrsCard } from '../lib/types';
import { loadTrainingOverview, type TrainingOverview } from '../lib/trainingOverview';
import { proAllowed } from '../lib/licence';
import { ProNote, usePlan } from './Pro';

const pct = (x: number) => Math.round(x * 100);
const side = (c: Color) => t(`stats.side.${c}`);
const TIME_CLASSES = ['bullet', 'blitz', 'rapid', 'classical', 'daily'];
const timeClass = (tc: string) => (TIME_CLASSES.includes(tc) ? t(`stats.tc.${tc}` as Key) : tc);
const seriesLabel = (x: RatingSeries) => `${timeClass(x.timeClass)}${x.site ? ' (Lichess)' : ''}`;

interface RepLessons { rep: Repertoire; lessons: Lesson[] }

/** Um tipo de erro: a tendência nas partidas (com partidas analisadas que cheguem) e quantos exercícios já sabes de cor. */
interface ErrorType { category: MistakeCategory; trend?: Trend; memory: { memorized: number; total: number } }

interface Data {
  // treino
  weeks: WeekAccuracy[];
  progress: Progress;
  lines: LineStat[];
  // partidas
  games: number;
  byColor: Record<Color, Tally>;
  openings: ReturnType<typeof winRateByOpening>;
  dep: Departures;
  impact: { trained: Tally; untrained: Tally };
  ratings: RatingSeries[];
  errors: ErrorType[];
  reps: RepLessons[];
  cards: Map<string, SrsCard>;
  // detalhes
  rows: (ColorSummary & { color: Color })[];
  worst: { card: SrsCard; edge?: Edge }[];
}

async function load(newLeft: number): Promise<Data> {
  const d = await db();
  const [logs, cardList, games, list, mistakes, repMoves] = await Promise.all([d.getAll('reviews'), allCards(), d.getAll('games'), listRepertoires(), d.getAll('mistake'), d.getAll('repMoves')]);
  const cards = new Map(cardList.map((c) => [c.key, c]));
  const moves = new Map(repMoves.map((r) => [r.repId, r.moves]));
  for (const r of list) if (!moves.has(r.id)) moves.set(r.id, []);
  const graphs = {
    white: new RepGraph('white', list.filter((r) => r.color === 'white').flatMap((r) => moves.get(r.id)!)),
    black: new RepGraph('black', list.filter((r) => r.color === 'black').flatMap((r) => moves.get(r.id)!)),
  };
  const active = new Set([...activeCardKeys(graphs.white), ...activeCardKeys(graphs.black)]);
  const reps = list.map((rep) => ({ rep, lessons: buildLessons(new RepGraph(rep.color, moves.get(rep.id)!, [rep.rootFen]), rep.rootFen, rep.variants) }));
  const openingLogs = logs.filter((l) => !l.kind); // precisão e linhas: só o treino de aberturas
  const sum = summarize(graphs, cardList, newLeft);
  const ratings = ratingSeries(games);
  return {
    weeks: weeklyAccuracy(openingLogs),
    progress: repertoireProgress(cardList.filter((c) => active.has(c.key))),
    lines: lineErrorRates(reps.flatMap(({ rep, lessons }) => lessons.map((lesson) => ({ repId: rep.id, repName: rep.name, lesson }))), openingLogs),
    games: games.length,
    byColor: resultsByColor(games),
    openings: winRateByOpening(games).filter((r) => r.n >= 3),
    dep: departures(games),
    impact: trainingImpact(games, cardList),
    ratings,
    errors: errorTypes(mistakes, games.filter((g) => (g.analysed ?? 0) >= DIAGNOSIS_V)),
    reps,
    cards,
    rows: (['white', 'black'] as Color[]).map((color) => ({ color, ...sum[color] })),
    worst: worstPositions(graphs, cardList, 10),
  };
}

/** Cada tipo de erro com exercícios: os mais frequentes agora primeiro (sem tendência, os que têm mais exercícios). */
function errorTypes(mistakes: Mistake[], analysed: { url: string; endTime: number }[]): ErrorType[] {
  return (Object.keys(CATEGORY) as MistakeCategory[])
    .map((category) => {
      const trend = patternTrend(mistakes, analysed, { category });
      return { category, trend: trend && trend.before + trend.after > 0 ? trend : undefined, memory: patternMemory(mistakes, { category }) };
    })
    .filter((r) => r.memory.total > 0)
    .sort((a, b) => (b.trend?.after ?? -1) - (a.trend?.after ?? -1) || b.memory.total - a.memory.total);
}

/** Último cálculo, partilhado pelos separadores: só se repete quando os dados, as definições ou o dia mudam. */
let last: { key: string; data: Promise<Data>; done?: Data } | undefined;

function useStats(): Data | null {
  const { settings, dataVersion } = useApp();
  const key = `${dataVersion}|${settings.newPerDay}|${startOfToday()}`;
  const [data, setData] = useState<Data | null>(last?.key === key ? last.done ?? null : null);
  useEffect(() => {
    if (last?.key !== key) {
      const l: NonNullable<typeof last> = { key, data: (async () => load(settings.newPerDay - (await newIntroducedToday())))() };
      l.data.then((x) => { l.done = x; }, () => { if (last === l) last = undefined; });
      last = l;
    }
    const l = last;
    l.data.then((x) => last === l && setData(x)); // um cálculo antigo que acabe depois do novo não o substitui
  }, [key]);
  return data;
}

const Computing = () => <div class="card job"><div class="spinner" /><span class="muted">{t('stats.computing')}</span></div>;

let trainingLast: { key: string; data: Promise<TrainingOverview>; done?: TrainingOverview } | undefined;

/** Perfil: o teu treino (dias e minutos), sem calcular as estatísticas dos outros separadores. */
export function TrainingStats() {
  const { dataVersion } = useApp();
  const key = `${dataVersion}|${startOfToday()}`;
  const [data, setData] = useState<TrainingOverview | null>(trainingLast?.key === key ? trainingLast.done ?? null : null);
  useEffect(() => {
    let active = true;
    if (trainingLast?.key !== key) {
      const entry: NonNullable<typeof trainingLast> = { key, data: loadTrainingOverview() };
      entry.data.then((x) => { entry.done = x; }, () => { if (trainingLast === entry) trainingLast = undefined; });
      trainingLast = entry;
    }
    trainingLast.data.then((x) => { if (active) setData(x); }, () => undefined);
    return () => { active = false; };
  }, [key]);
  if (!data) return <Computing />;
  return (
    <>
      <Activity d={data} />
      <Minutes weeks={data.training} timeClass={data.ratings[0] && seriesLabel(data.ratings[0])} />
    </>
  );
}

/** Aberturas: o que sabes de cor e onde falhas. */
export function OpeningStats() {
  const data = useStats();
  if (!data) return <Computing />;
  return (
    <>
      <Accuracy weeks={data.weeks} />
      <RepProgress p={data.progress} />
      <Lines lines={data.lines} />
      <Details d={data} />
    </>
  );
}

/** Partidas: resultados, erros e por onde sais da teoria (nada sem partidas importadas). */
export function GameStats() {
  const data = useStats();
  if (!data) return <Computing />;
  if (!data.games) return null;
  return (
    <>
      <Results d={data} />
      <ErrorTypes rows={data.errors} />
      <Leaving d={data} />
      <Impact impact={data.impact} />
      <Ratings series={data.ratings} />
    </>
  );
}

/** Uma linha de interpretação e, quando aponta para um problema, o botão para o treinar. */
function Insight({ text, sub, plan, action, label = t('stats.train') }: { text: string; sub?: string; plan?: TrainPlan | 'today'; action?: () => void; label?: string }) {
  const { go, tab } = useApp();
  const onClick = plan === 'today' ? () => tab({ name: 'home' }) : plan ? () => go({ name: 'train', plan }) : action;
  return (
    <div class="insight">
      <div class="grow"><p>{text}</p>{sub && <div class="san-line muted">{san(sub)}</div>}</div>
      {onClick && <button class="small-btn" onClick={onClick}>{label}</button>}
    </div>
  );
}

function Empty({ text, label, onClick }: { text: string; label?: string; onClick?: () => void }) {
  return (
    <div class="empty">
      <p class="muted">{text}</p>
      {label && <button class="small-btn" onClick={onClick}>{label}</button>}
    </div>
  );
}

// ---------- Treino ----------

function Activity({ d }: { d: TrainingOverview }) {
  const { tab } = useApp();
  const max = Math.max(1, ...d.days.map((x) => x.n));
  const pad = (new Date(d.days[0].day).getDay() + 6) % 7; // a primeira coluna começa à segunda
  const last30 = d.days.slice(-30).filter((x) => x.n).length;
  const total = d.days.reduce((a, x) => a + x.n, 0);
  return (
    <div class="card">
      <div class="stat-head"><h2>{t('stats.activity')}</h2><span class="muted small">{t('stats.last90')}</span></div>
      {!total ? <Empty text={t('stats.activityEmpty')} label={t('stats.start')} onClick={() => tab({ name: 'home' })} /> : (
        <>
          <div class="heat" role="img" aria-label={t('stats.answersIn90', { n: total })}>
            {Array.from({ length: pad }, (_, i) => <i key={`p${i}`} class="pad" />)}
            {d.days.map((x) => <i key={x.day} class={x.n ? `l${Math.ceil((4 * x.n) / max)}` : ''} title={`${date(x.day)}: ${x.n}`} />)}
          </div>
          <Insight text={t('stats.trainedOf30', { n: last30 })} />
        </>
      )}
    </div>
  );
}

const KINDS: { kind: TrainingKind; cls: string }[] = [
  { kind: 'opening', cls: 'blue' },
  { kind: 'mistake', cls: 'bad' },
  { kind: 'play', cls: 'good' },
  { kind: 'puzzle', cls: 'mid' },
];

/** Minutos de treino por semana e tipo, com a linha do rating por cima (no mesmo eixo das semanas). */
function Minutes({ weeks, timeClass: tc }: { weeks: TrainingWeek[]; timeClass?: string }) {
  const total = (w: TrainingWeek) => w.opening + w.mistake + w.play + w.puzzle;
  const max = Math.max(1, ...weeks.map(total));
  const minutes = Math.round(weeks.reduce((a, w) => a + total(w), 0));
  const rated = weeks.flatMap((w, i) => (w.rating === undefined ? [] : [{ i, r: w.rating }]));
  const rs = rated.map((p) => p.r);
  const lo = Math.min(...rs);
  const hi = Math.max(...rs);
  const y = (r: number) => (hi > lo ? 94 - ((r - lo) / (hi - lo)) * 88 : 50);
  return (
    <div class="card">
      <div class="stat-head"><h2>{t('stats.minutesTitle')}</h2><span class="muted small">{t('stats.minutesPerWeek')}</span></div>
      {!minutes ? <Empty text={t('stats.minutesEmpty')} /> : (
        <>
          <div class="tchart">
            <div class="wbars">
              {weeks.map((w) => (
                <div key={w.start} title={`${t('stats.weekOf', { date: date(w.start) })}: ${Math.round(total(w))} min${w.rating ? ` · rating ${w.rating}` : ''}`}>
                  {KINDS.map(({ kind, cls }) => w[kind] > 0 && <i key={kind} class={cls} style={{ height: `${(w[kind] / max) * 100}%` }} />)}
                </div>
              ))}
            </div>
            {rated.length > 1 && (
              <svg viewBox={`0 0 ${weeks.length} 100`} preserveAspectRatio="none" aria-hidden="true">
                <polyline points={rated.map((p) => `${p.i + 0.5},${y(p.r).toFixed(1)}`).join(' ')} />
              </svg>
            )}
          </div>
          <div class="axis small muted"><span>{t('stats.weeksAgo')}</span><span>{t('stats.thisWeek')}</span></div>
          <div class="legend small">
            {KINDS.map(({ kind, cls }) => <span key={kind}><i class={cls} />{t(`stats.kind.${kind}`)}</span>)}
            {rated.length > 1 && <span><i class="rline" />{t('stats.ratingOf', { tc: tc ?? '' })}</span>}
          </div>
          <Insight text={rated.length > 1 ? t('stats.minutesRating', { n: minutes, tc: tc ?? '', a: rs[0], b: rs[rs.length - 1] }) : t('stats.minutesTotal', { n: minutes })} />
        </>
      )}
    </div>
  );
}

function Accuracy({ weeks }: { weeks: WeekAccuracy[] }) {
  const acc = (ws: WeekAccuracy[]) => { const a = ws.reduce((s, w) => s + w.answers, 0); return a ? ws.reduce((s, w) => s + w.correct, 0) / a : null; };
  const recent = acc(weeks.slice(-4));
  const before = acc(weeks.slice(-8, -4));
  const diff = recent !== null && before !== null ? pct(recent) - pct(before) : null;
  return (
    <div class="card">
      <div class="stat-head"><h2>{t('stats.accuracy')}</h2><span class="muted small">{t('stats.accuracyHint')}</span></div>
      {!weeks.some((w) => w.answers) ? <Empty text={t('stats.accuracyEmpty')} /> : (
        <>
          <div class="wbars">
            {weeks.map((w) => {
              const p = w.answers ? pct(w.correct / w.answers) : 0;
              return (
                <div key={w.start} title={`${t('stats.weekOf', { date: date(w.start) })}: ${w.correct}/${w.answers}`}>
                  <span>{w.answers ? p : ''}</span>
                  <i class={p < 80 ? 'low' : ''} style={{ height: `${w.answers ? Math.max(4, p) : 0}%` }} />
                </div>
              );
            })}
          </div>
          <div class="axis small muted"><span>{t('stats.weeksAgo')}</span><span>{t('stats.thisWeek')}</span></div>
          {recent === null ? <Insight text={t('stats.noReviews4')} plan="today" /> : (
            <Insight
              text={`${t(diff === null ? 'stats.acc' : diff === 0 ? 'stats.accSame' : 'stats.accDiff', { p: pct(recent), diff: `${diff! > 0 ? '+' : ''}${diff}` })}${recent < 0.8 ? ` ${t('stats.accTip')}` : ''}`}
              plan={recent < 0.8 ? { kind: 'review' } : undefined}
              label={t('stats.review')}
            />
          )}
        </>
      )}
    </div>
  );
}

function RepProgress({ p }: { p: Progress }) {
  const { go } = useApp();
  if (!p.total) return <div class="card"><h2>{t('stats.repertoire')}</h2><Empty text={t('stats.noOpenings')} label={t('stats.pickOpenings')} onClick={() => go({ name: 'add' })} /></div>;
  const w = (n: number) => `${(n / p.total) * 100}%`;
  const pace = num(p.pace, { maximumFractionDigits: 1 });
  return (
    <div class="card">
      <div class="stat-head"><h2>{t('stats.repertoire')}</h2><span class="muted small">{t('stats.myMoves', { n: p.total })}</span></div>
      <div class="stack"><i class="good" style={{ width: w(p.learned) }} /><i class="mid" style={{ width: w(p.learning) }} /></div>
      <div class="legend small">
        <span><i class="good" />{t('stats.learned', { n: p.learned })}</span>
        <span><i class="mid" />{t('stats.learning', { n: p.learning })}</span>
        <span><i />{t('stats.toLearn', { n: p.fresh })}</span>
      </div>
      {!p.fresh
        ? <Insight text={t('stats.allSeen')} />
        : p.daysLeft === null
          ? <Insight text={t('stats.noPace', { n: p.fresh })} plan="today" label={t('stats.learn')} />
          : <Insight text={t('stats.pace', { pace, n: p.daysLeft })} />}
    </div>
  );
}

function Lines({ lines }: { lines: LineStat[] }) {
  const weak = lines.filter((l) => l.rate > 0).slice(0, 3);
  const strong = [...lines].reverse().filter((l) => !weak.includes(l)).slice(0, 3);
  const name = (l: LineStat) => `${l.repName} · ${l.lesson.name}`;
  const plan = (l: LineStat): TrainPlan => ({ kind: 'practice', repId: l.repId, lessonIds: [l.lesson.id], label: l.lesson.name });
  return (
    <div class="card">
      <div class="stat-head"><h2>{t('stats.lines')}</h2><span class="muted small">{t('stats.linesHint')}</span></div>
      {!lines.length ? <Empty text={t('stats.linesEmpty')} /> : (
        <>
          {weak.length > 0 && <Insight text={t('stats.lineMiss', { p: pct(weak[0].rate), name: name(weak[0]) })} plan={plan(weak[0])} />}
          {weak.length > 0 && <h3 class="mini-title">{t('stats.weakest')}</h3>}
          {weak.map((l) => <LineRow key={l.lesson.id + l.repId} l={l} plan={plan(l)} bad />)}
          {strong.length > 0 && <h3 class="mini-title">{t('stats.strongest')}</h3>}
          {strong.map((l) => <LineRow key={l.lesson.id + l.repId} l={l} />)}
        </>
      )}
    </div>
  );
}

function LineRow({ l, plan, bad }: { l: LineStat; plan?: TrainPlan; bad?: boolean }) {
  const { go } = useApp();
  return (
    <div class="line-row">
      <div class="grow">
        <div><b>{l.repName}</b> · {l.lesson.name}</div>
        <div class="san-line small muted">{san(l.lesson.tail)}</div>
      </div>
      <span class={bad ? 'bad' : 'good'}><b>{pct(l.rate)}%</b></span>
      {plan && <button class="text-btn" onClick={() => go({ name: 'train', plan })}>{t('stats.trainShort')}</button>}
    </div>
  );
}

// ---------- Partidas ----------

function Wdl({ t: x }: { t: Tally }) {
  const w = (n: number) => `${(n / x.n) * 100}%`;
  return <div class="stack wdl" title={t('stats.wdl', { w: x.w, d: x.d, l: x.l })}><i class="good" style={{ width: w(x.w) }} /><i class="draw" style={{ width: w(x.d) }} /><i class="bad" style={{ width: w(x.l) }} /></div>;
}

/** Treinar uma abertura: as linhas já aprendidas (de memória) ou, se ainda nenhuma, a próxima lição. */
function repPlan(r: RepLessons, cards: Map<string, SrsCard>): TrainPlan {
  const learned = r.lessons.filter((l) => lessonLearned(l, cards)).slice(0, 5);
  return learned.length ? { kind: 'practice', repId: r.rep.id, lessonIds: learned.map((l) => l.id), label: r.rep.name } : { kind: 'lesson', repId: r.rep.id };
}

function Results({ d }: { d: Data }) {
  const avg = { white: score(d.byColor.white), black: score(d.byColor.black) };
  // a abertura com o resultado mais abaixo da tua média dessa cor (amostra mínima: 1% das partidas dessa cor, pelo menos 5)
  const ranked = d.openings.filter((o) => o.n >= Math.max(5, d.byColor[o.color].n / 100)).map((o) => ({ ...o, diff: score(o) - avg[o.color] })).sort((a, b) => a.diff - b.diff);
  const worst = ranked[0];
  const best = ranked[ranked.length - 1];
  const rep = worst && matchRepertoire(worst.opening, worst.color, d.reps.map((r) => r.rep));
  const repL = rep && d.reps.find((r) => r.rep.id === rep.id);
  return (
    <div class="card">
      <div class="stat-head"><h2>{t('stats.results')}</h2><span class="muted small">{t('stats.gameCount', { n: d.games })}</span></div>
      {(['white', 'black'] as Color[]).filter((c) => d.byColor[c].n).map((c) => (
        <div class="res-row" key={c}>
          <div class="res-name"><span class={`side-dot ${c}`} /> <b>{t('stats.withSide', { side: side(c) })}</b></div>
          <Wdl t={d.byColor[c]} />
          <div class="res-num small"><b>{pct(avg[c])}%</b> <span class="muted">{t('stats.wdlShort', { ...d.byColor[c] })}</span></div>
        </div>
      ))}
      {worst && worst.diff < -0.05 ? (
        <Insight
          text={t('stats.worstOpening', { side: side(worst.color), opening: worst.opening, p: pct(score(worst)), avg: pct(avg[worst.color]) })}
          plan={repL ? repPlan(repL, d.cards) : undefined}
        />
      ) : best ? (
        <Insight text={t('stats.bestOpening', { opening: best.opening, side: side(best.color), p: pct(score(best)) })} />
      ) : (
        <Insight text={t('stats.scoreBySide', { w: pct(avg.white), b: pct(avg.black) })} />
      )}
      {d.openings.length > 0 && <h3 class="mini-title">{t('stats.byOpening')}</h3>}
      {d.openings.slice(0, 10).map((o) => (
        <div class="res-row" key={o.color + o.opening}>
          <div class="res-name"><span class={`side-dot ${o.color}`} /> {o.opening}</div>
          <Wdl t={o} />
          <div class="res-num small"><b>{pct(score(o))}%</b> <span class="muted">{t('stats.gamesN', { n: o.n })}</span></div>
        </div>
      ))}
    </div>
  );
}

function Leaving({ d }: { d: Data }) {
  const { go } = useApp();
  const { dep } = d;
  const total = dep.mine + dep.opp + dep.end;
  const w = (n: number) => `${(n / total) * 100}%`;
  // as saídas da teoria que mais te custam (amostra mínima: 0,2% das partidas, pelo menos 3), mais derrotas primeiro
  const costly = dep.groups.filter((g) => g.n >= Math.max(3, total / 500) && g.l / g.n >= 0.5).sort((a, b) => b.l / b.n - a.l / a.n || b.n - a.n).slice(0, 3);
  // os teus desvios mais frequentes que não estão já acima: o treino começa por estas posições
  const habits = dep.groups.filter((g) => g.mine && !costly.includes(g)).slice(0, 5);
  const avg = (x: number) => num(x, { maximumFractionDigits: 0 });
  return (
    <div class="card">
      <div class="stat-head"><h2>{t('stats.leaving')}</h2></div>
      {!(dep.mine + dep.opp) ? <Empty text={t('stats.leavingEmpty')} label={t('stats.pickOpenings')} onClick={() => go({ name: 'add' })} /> : (
        <>
          <div class="stack"><i class="bad" style={{ width: w(dep.mine) }} /><i class="blue" style={{ width: w(dep.opp) }} /><i class="good" style={{ width: w(dep.end) }} /></div>
          <div class="legend small">
            <span><i class="bad" />{t(dep.mine ? 'stats.leaveMeAt' : 'stats.leaveMe', { p: pct(dep.mine / total), m: avg(dep.avgMine) })}</span>
            <span><i class="blue" />{t(dep.opp ? 'stats.leaveOppAt' : 'stats.leaveOpp', { p: pct(dep.opp / total), m: avg(dep.avgOpp) })}</span>
            <span><i class="good" />{t('stats.leaveEnd', { p: pct(dep.end / total) })}</span>
          </div>
          <Insight text={dep.mine >= dep.opp
            ? t('stats.leaveMine', { p: pct(dep.mine / total), m: avg(dep.avgMine) })
            : t('stats.leaveTheirs', { m: avg(dep.avgOpp) })} />
          {costly.map((g) => {
            const label = moveLabel(g.ply, g.played);
            const sub = `${g.line} ${g.ply % 2 ? `${Math.ceil(g.ply / 2)}. ` : ''}${g.played}`.trim(); // linha completa até ao lance
            const p = { p: pct(g.l / g.n), move: san(label), expected: san(g.expected?.join(' / ') ?? ''), n: g.n };
            return g.mine
              ? <Insight key={g.fen + g.played} text={t('stats.loseMine', p)} sub={sub} plan={{ kind: 'review', color: turnOf(g.fen), rootFen: g.fen, label: g.line ? san(g.line) : t('stats.startPos') }} />
              : <Insight key={g.fen + g.played} text={t('stats.loseOpp', p)} sub={sub} label={t('stats.prepare')} action={() => go({ name: 'builder', fen: applyMove(g.fen, g.played)?.toFen ?? g.fen })} />;
          })}
          {habits.length > 0 && <h3 class="mini-title">{t('games.habits')}</h3>}
          {habits.map((g) => (
            <Insight key={g.fen + g.played} text={t('games.habit', { move: san(moveLabel(g.ply, g.played)), expected: san(g.expected?.join(' / ') ?? ''), n: g.n })} sub={g.line || t('stats.startPos')} plan={{ kind: 'review', color: turnOf(g.fen), rootFen: g.fen, label: g.line ? san(g.line) : t('stats.startPos') }} />
          ))}
        </>
      )}
    </div>
  );
}

function ErrorTypes({ rows }: { rows: ErrorType[] }) {
  const { go } = useApp();
  const plan = usePlan();
  if (!plan) return null;
  if (!proAllowed(plan)) {
    return (
      <div class="card">
        <div class="stat-head"><h2>{t('stats.errorTypes')}</h2></div>
        <ProNote text={t('pro.lock.patterns')} />
      </div>
    );
  }
  const trends = rows.flatMap((r) => (r.trend ? [{ category: r.category, trend: r.trend }] : []));
  const total: Trend | undefined = trends.length ? trends.reduce((a, r) => ({ ...a, before: a.before + r.trend.before, after: a.after + r.trend.after }), { ...trends[0].trend, before: 0, after: 0 }) : undefined;
  const rising = [...trends].sort((a, b) => (b.trend.after - b.trend.before) - (a.trend.after - a.trend.before))[0];
  const dir = total && trendDir(total);
  return (
    <div class="card">
      <div class="stat-head"><h2>{t('stats.errorTypes')}</h2>{total && <span class="muted small">{t('stats.per10')}</span>}</div>
      {!rows.length ? <Empty text={t('stats.errorTypesEmpty')} /> : (
        <>
          {total && <Insight text={t('stats.errorTrend', { n: total.games, trend: trendText(total), verdict: dir! > 0 ? t('stats.fewerErrors') : dir! < 0 ? t('stats.moreErrors', { cat: CATEGORY[rising.category].toLowerCase() }) : t('stats.sameErrors') })} />}
          {rows.map((r) => (
            <div class="line-row" key={r.category}>
              <div class="grow">
                {CATEGORY[r.category]}
                <div class="muted small">{t('stats.memorized', { memorized: r.memory.memorized, n: r.memory.total })}</div>
              </div>
              {r.trend && <span class={['bad', 'muted', 'good'][trendDir(r.trend) + 1]}><b>{trendText(r.trend, false)}</b></span>}
              <button class="text-btn" onClick={() => go({ name: 'train', plan: { kind: 'mistakes', pattern: { category: r.category } } })}>{t('stats.trainShort')}</button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function Impact({ impact: { trained, untrained } }: { impact: { trained: Tally; untrained: Tally } }) {
  const diff = pct(score(trained)) - pct(score(untrained));
  return (
    <div class="card">
      <div class="stat-head"><h2>{t('stats.impact')}</h2></div>
      {[[t('stats.trainedLines'), trained], [t('stats.untrainedLines'), untrained]].map(([label, x]) => (x as Tally).n > 0 && (
        <div class="res-row" key={label as string}>
          <div class="res-name">{label as string}</div>
          <Wdl t={x as Tally} />
          <div class="res-num small"><b>{pct(score(x as Tally))}%</b> <span class="muted">{t('stats.gamesN', { n: (x as Tally).n })}</span></div>
        </div>
      ))}
      {trained.n < 3
        ? <Insight text={trained.n ? t('stats.impactFew', { n: trained.n }) : t('stats.impactNone')} plan="today" />
        : <Insight
            text={diff > 0 ? t('stats.impactMore', { n: diff }) : diff < 0 ? t('stats.impactLess', { n: -diff }) : t('stats.impactSame')}
            plan={diff < 0 ? { kind: 'review' } : undefined}
            label={t('stats.review')}
          />}
    </div>
  );
}

function Ratings({ series }: { series: RatingSeries[] }) {
  const [sel, setSel] = useState(0);
  const s = series[Math.min(sel, series.length - 1)];
  return (
    <div class="card">
      <div class="stat-head"><h2>{t('stats.rating')}</h2></div>
      {!s ? <Empty text={t('stats.ratingEmpty')} /> : (
        <>
          {series.length > 1 && (
            <div class="seg">
              {series.map((x, i) => <button key={seriesLabel(x)} class={x === s ? 'on' : ''} onClick={() => setSel(i)}>{seriesLabel(x)}</button>)}
            </div>
          )}
          <RatingChart s={s} />
          <Insight text={t(s.change90 ? 'stats.ratingChange' : 'stats.ratingSame', { label: seriesLabel(s), r: s.points[s.points.length - 1].r, change: `${s.change90 > 0 ? '+' : ''}${s.change90}` })} />
        </>
      )}
    </div>
  );
}

function RatingChart({ s }: { s: RatingSeries }) {
  const W = 300;
  const H = 110;
  const rs = s.points.map((p) => p.r);
  const lo = Math.min(...rs);
  const hi = Math.max(...rs);
  const t0 = s.points[0].t;
  const t1 = s.points[s.points.length - 1].t;
  const x = (t: number) => (t1 > t0 ? ((t - t0) / (t1 - t0)) * W : W / 2);
  const y = (r: number) => (hi > lo ? H - 6 - ((r - lo) / (hi - lo)) * (H - 12) : H / 2);
  const date = (t: number) => { const x = new Date(t); return `${String(x.getMonth() + 1).padStart(2, '0')}/${x.getFullYear()}`; };
  return (
    <div class="rchart">
      <div class="rchart-y small muted"><span>{hi}</span><span>{lo}</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={t('stats.ratingRange', { a: rs[0], b: rs[rs.length - 1] })}>
        <polyline points={s.points.map((p) => `${x(p.t).toFixed(1)},${y(p.r).toFixed(1)}`).join(' ')} />
      </svg>
      <div class="axis small muted"><span>{date(t0)}</span><span>{date(t1)}</span></div>
    </div>
  );
}

// ---------- Detalhes ----------

function Details({ d }: { d: Data }) {
  const { go } = useApp();
  return (
    <details class="card">
      <summary>{t('stats.moreDetails')}</summary>
      <div class="hscroll"><table class="cands">
        <thead><tr><th></th>{(['due', 'newToday', 'toLearn', 'learning', 'learned', 'positions'] as const).map((c) => <th key={c}>{t(`stats.col.${c}`)}</th>)}</tr></thead>
        <tbody>
          {d.rows.map((r) => (
            <tr key={r.color}>
              <td>{r.color === 'white' ? '⚪' : '⚫'}</td>
              <td>{r.due}</td><td>{r.fresh}</td><td>{r.newAvailable}</td><td>{r.learning}</td><td>{r.learned}</td><td>{r.positions}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <h3 class="mini-title">{t('stats.worstPositions')}</h3>
      {!d.worst.length && <p class="muted small">{t('stats.noErrors')}</p>}
      <ul class="list">
        {d.worst.map(({ card, edge }) => (
          <li key={card.key}>
            <b>{card.errors}×</b> <code>{edge?.line ? san(edge.line) : card.fen}</code>
            <div class="small">
              <button class="link" onClick={() => go({ name: 'builder', fen: card.fen })}>{t('stats.view')}</button> ·{' '}
              <button class="link" onClick={() => go({ name: 'train', plan: { kind: 'review', color: turnOf(card.fen), rootFen: card.fen, label: edge?.line && san(edge.line) } })}>{t('stats.trainShort')}</button>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
