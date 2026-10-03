import { useEffect, useState } from 'preact/hooks';
import { useApp, type TrainPlan } from '../app';
import { winRateByOpening } from '../lib/chesscom';
import { db } from '../lib/db';
import { DIAGNOSIS_V } from '../lib/diagnose';
import { applyMove, turnOf, type Color } from '../lib/fen';
import { buildLessons, lessonLearned, type Lesson } from '../lib/lessons';
import { RepGraph, type Edge } from '../lib/repertoire';
import { CATEGORY } from '../lib/mistakeExplain';
import { patternTrend, trendDir, trendText, type Trend } from '../lib/patterns';
import { activeCardKeys } from '../lib/srs';
import {
  activity, bestStreak, departures, lineErrorRates, matchRepertoire, moveLabel, ratingSeries, repertoireProgress,
  resultsByColor, score, streak, summarize, trainingImpact, trainingWeeks, weeklyAccuracy, worstPositions,
  type ColorSummary, type Departures, type LineStat, type Progress, type RatingSeries, type Tally, type TrainingKind, type TrainingWeek, type WeekAccuracy,
} from '../lib/stats';
import { allCards, getRepMoves, listRepertoires, newIntroducedToday } from '../lib/store';
import type { Mistake, MistakeCategory, Repertoire, SrsCard } from '../lib/types';

const pct = (x: number) => Math.round(x * 100);
const COLOR_NAME: Record<Color, string> = { white: 'brancas', black: 'pretas' };
const TIME_CLASS: Record<string, string> = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rápidas', classical: 'Clássicas', daily: 'Diárias' };
const seriesLabel = (x: RatingSeries) => `${TIME_CLASS[x.timeClass] ?? x.timeClass}${x.site ? ' (Lichess)' : ''}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface RepLessons { rep: Repertoire; lessons: Lesson[] }

interface Data {
  // treino
  days: { day: number; n: number }[];
  current: number;
  trainedToday: boolean;
  best: number;
  weeks: WeekAccuracy[];
  training: TrainingWeek[];
  progress: Progress;
  lines: LineStat[];
  // partidas
  games: number;
  byColor: Record<Color, Tally>;
  openings: ReturnType<typeof winRateByOpening>;
  dep: Departures;
  impact: { trained: Tally; untrained: Tally };
  ratings: RatingSeries[];
  errors: { category: MistakeCategory; trend: Trend }[];
  reps: RepLessons[];
  cards: Map<string, SrsCard>;
  // detalhes
  rows: (ColorSummary & { color: Color })[];
  worst: { card: SrsCard; edge?: Edge }[];
}

async function load(newLeft: number): Promise<Data> {
  const d = await db();
  const [logs, cardList, games, list, mistakes] = await Promise.all([d.getAll('reviews'), allCards(), d.getAll('games'), listRepertoires(), d.getAll('mistake')]);
  const cards = new Map(cardList.map((c) => [c.key, c]));
  const moves = new Map<string, Awaited<ReturnType<typeof getRepMoves>>>();
  for (const r of list) moves.set(r.id, await getRepMoves(r.id));
  const graphs = {
    white: new RepGraph('white', list.filter((r) => r.color === 'white').flatMap((r) => moves.get(r.id)!)),
    black: new RepGraph('black', list.filter((r) => r.color === 'black').flatMap((r) => moves.get(r.id)!)),
  };
  const active = new Set([...activeCardKeys(graphs.white), ...activeCardKeys(graphs.black)]);
  const reps = list.map((rep) => ({ rep, lessons: buildLessons(new RepGraph(rep.color, moves.get(rep.id)!, [rep.rootFen]), rep.rootFen, rep.variants) }));
  const st = streak(logs);
  const openingLogs = logs.filter((l) => !l.kind); // precisão e linhas: só o treino de aberturas
  const sum = summarize(graphs, cardList, newLeft);
  const ratings = ratingSeries(games);
  return {
    days: activity(logs),
    current: st.days,
    trainedToday: st.today,
    best: bestStreak(logs),
    weeks: weeklyAccuracy(openingLogs),
    training: trainingWeeks(logs, ratings[0]?.points ?? []), // rating do ritmo que mais jogas
    progress: repertoireProgress(cardList.filter((c) => active.has(c.key))),
    lines: lineErrorRates(reps.flatMap(({ rep, lessons }) => lessons.map((lesson) => ({ repId: rep.id, repName: rep.name, lesson }))), openingLogs),
    games: games.length,
    byColor: resultsByColor(games),
    openings: winRateByOpening(games).filter((r) => r.n >= 3),
    dep: departures(games),
    impact: trainingImpact(games, cardList),
    ratings,
    errors: errorTrends(mistakes, games.filter((g) => (g.analysed ?? 0) >= DIAGNOSIS_V)),
    reps,
    cards,
    rows: (['white', 'black'] as Color[]).map((color) => ({ color, ...sum[color] })),
    worst: worstPositions(graphs, cardList, 10),
  };
}

/** Tendência de cada tipo de erro que aparece nas partidas comparadas, os mais frequentes agora primeiro. */
function errorTrends(mistakes: Mistake[], analysed: { url: string; endTime: number }[]) {
  return (Object.keys(CATEGORY) as MistakeCategory[])
    .flatMap((category) => { const trend = patternTrend(mistakes, analysed, { category }); return trend && trend.before + trend.after > 0 ? [{ category, trend }] : []; })
    .sort((a, b) => b.trend.after - a.trend.after);
}

export function StatsView() {
  const { settings, dataVersion } = useApp();
  const [data, setData] = useState<Data | null>(null);

  useEffect(() => {
    (async () => setData(await load(settings.newPerDay - (await newIntroducedToday()))))();
  }, [dataVersion, settings.newPerDay]);

  return (
    <div class="page">
      <h1 class="page-title">Estatísticas</h1>
      {!data && <div class="card job"><div class="spinner" /><span class="muted">A calcular…</span></div>}
      {data && (
        <>
          <h2 class="section-title">Treino</h2>
          <Activity d={data} />
          <Minutes weeks={data.training} timeClass={data.ratings[0] && seriesLabel(data.ratings[0])} />
          <Accuracy weeks={data.weeks} />
          <RepProgress p={data.progress} />
          <Lines lines={data.lines} />

          <h2 class="section-title">Partidas</h2>
          {!data.games ? <NoGames /> : (
            <>
              <Results d={data} />
              <ErrorTypes rows={data.errors} />
              <Leaving d={data} />
              <Impact impact={data.impact} />
              <Ratings series={data.ratings} />
            </>
          )}

          <Details d={data} />
        </>
      )}
    </div>
  );
}

/** Uma linha de interpretação e, quando aponta para um problema, o botão para o treinar. */
function Insight({ text, sub, plan, action, label = 'Treinar' }: { text: string; sub?: string; plan?: TrainPlan; action?: () => void; label?: string }) {
  const { go } = useApp();
  const onClick = plan ? () => go({ name: 'train', plan }) : action;
  return (
    <div class="insight">
      <div class="grow"><p>{text}</p>{sub && <div class="san-line muted">{sub}</div>}</div>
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

function Activity({ d }: { d: Data }) {
  const { go } = useApp();
  const max = Math.max(1, ...d.days.map((x) => x.n));
  const pad = (new Date(d.days[0].day).getDay() + 6) % 7; // a primeira coluna começa à segunda
  const last30 = d.days.slice(-30).filter((x) => x.n).length;
  const total = d.days.reduce((a, x) => a + x.n, 0);
  return (
    <div class="card">
      <div class="stat-head"><h2>Atividade</h2><span class="muted small">últimos 90 dias</span></div>
      {!total ? <Empty text="Ainda não treinaste. Cada dia com treino acende um quadrado." label="Começar" onClick={() => go({ name: 'train', plan: { kind: 'daily' } })} /> : (
        <>
          <div class="heat" role="img" aria-label={`${total} respostas em 90 dias`}>
            {Array.from({ length: pad }, (_, i) => <i key={`p${i}`} class="pad" />)}
            {d.days.map((x) => <i key={x.day} class={x.n ? `l${Math.ceil((4 * x.n) / max)}` : ''} title={`${new Date(x.day).toLocaleDateString('pt-PT')}: ${x.n}`} />)}
          </div>
          <div class="stat-nums">
            <div><b>🔥 {d.current}</b><span>{d.current === 1 ? 'dia seguido' : 'dias seguidos'}</span></div>
            <div><b>{d.best}</b><span>recorde</span></div>
            <div><b>{last30}/30</b><span>dias com treino</span></div>
          </div>
          {!d.trainedToday && d.current > 0
            ? <Insight text={`Ainda não treinaste hoje: treina para manteres a sequência de ${plural(d.current, 'dia', 'dias')}.`} plan={{ kind: 'daily' }} />
            : <Insight text={d.current && d.current >= d.best ? 'Estás no teu recorde de dias seguidos.' : `Treinaste em ${last30} dos últimos 30 dias.`} />}
        </>
      )}
    </div>
  );
}

const KINDS: { kind: TrainingKind; label: string; cls: string }[] = [
  { kind: 'opening', label: 'Aberturas', cls: 'blue' },
  { kind: 'mistake', label: 'Erros das partidas', cls: 'bad' },
  { kind: 'play', label: 'Contra o Maia', cls: 'good' },
];

/** Minutos de treino por semana e tipo, com a linha do rating por cima (no mesmo eixo das semanas). */
function Minutes({ weeks, timeClass: tc }: { weeks: TrainingWeek[]; timeClass?: string }) {
  const total = (w: TrainingWeek) => w.opening + w.mistake + w.play;
  const max = Math.max(1, ...weeks.map(total));
  const minutes = Math.round(weeks.reduce((a, w) => a + total(w), 0));
  const rated = weeks.flatMap((w, i) => (w.rating === undefined ? [] : [{ i, r: w.rating }]));
  const rs = rated.map((p) => p.r);
  const lo = Math.min(...rs);
  const hi = Math.max(...rs);
  const y = (r: number) => (hi > lo ? 94 - ((r - lo) / (hi - lo)) * 88 : 50);
  return (
    <div class="card">
      <div class="stat-head"><h2>Treino e rating</h2><span class="muted small">minutos por semana</span></div>
      {!minutes ? <Empty text="Aparece quando treinares: cada semana mostra os minutos de aberturas, erros e jogo." /> : (
        <>
          <div class="tchart">
            <div class="wbars">
              {weeks.map((w) => (
                <div key={w.start} title={`Semana de ${new Date(w.start).toLocaleDateString('pt-PT')}: ${Math.round(total(w))} min${w.rating ? ` · rating ${w.rating}` : ''}`}>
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
          <div class="axis small muted"><span>há 12 semanas</span><span>esta semana</span></div>
          <div class="legend small">
            {KINDS.map(({ kind, label, cls }) => <span key={kind}><i class={cls} />{label}</span>)}
            {rated.length > 1 && <span><i class="rline" />Rating {tc}</span>}
          </div>
          <Insight text={`Treinaste ${minutes} min nas últimas 12 semanas${rated.length > 1 ? `; o teu rating ${tc} foi de ${rs[0]} para ${rs[rs.length - 1]}` : ''}.`} />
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
      <div class="stat-head"><h2>Precisão</h2><span class="muted small">respostas certas por semana</span></div>
      {!weeks.some((w) => w.answers) ? <Empty text="Aparece quando fizeres revisões (os lances novos não contam)." /> : (
        <>
          <div class="wbars">
            {weeks.map((w) => {
              const p = w.answers ? pct(w.correct / w.answers) : 0;
              return (
                <div key={w.start} title={`Semana de ${new Date(w.start).toLocaleDateString('pt-PT')}: ${w.correct}/${w.answers}`}>
                  <span>{w.answers ? p : ''}</span>
                  <i class={p < 80 ? 'low' : ''} style={{ height: `${w.answers ? Math.max(4, p) : 0}%` }} />
                </div>
              );
            })}
          </div>
          <div class="axis small muted"><span>há 12 semanas</span><span>esta semana</span></div>
          {recent === null ? <Insight text="Sem revisões nas últimas 4 semanas." plan={{ kind: 'daily' }} /> : (
            <Insight
              text={`Acertas ${pct(recent)}% nas últimas 4 semanas${diff === null ? '' : diff === 0 ? ', o mesmo que antes' : ` (${diff > 0 ? '+' : ''}${diff} pontos face às 4 anteriores)`}.${recent < 0.8 ? ' Rever os erros ajuda a fixar.' : ''}`}
              plan={recent < 0.8 ? { kind: 'review' } : undefined}
              label="Rever"
            />
          )}
        </>
      )}
    </div>
  );
}

function RepProgress({ p }: { p: Progress }) {
  const { go } = useApp();
  if (!p.total) return <div class="card"><h2>Repertório</h2><Empty text="Ainda não tens aberturas." label="Escolher aberturas" onClick={() => go({ name: 'add' })} /></div>;
  const w = (n: number) => `${(n / p.total) * 100}%`;
  const pace = p.pace.toLocaleString('pt-PT', { maximumFractionDigits: 1 });
  return (
    <div class="card">
      <div class="stat-head"><h2>Repertório</h2><span class="muted small">{plural(p.total, 'lance teu', 'lances teus')}</span></div>
      <div class="stack"><i class="good" style={{ width: w(p.learned) }} /><i class="mid" style={{ width: w(p.learning) }} /></div>
      <div class="legend small">
        <span><i class="good" />{p.learned} aprendidos</span>
        <span><i class="mid" />{p.learning} a aprender</span>
        <span><i />{p.fresh} por aprender</span>
      </div>
      {!p.fresh
        ? <Insight text="Já viste todos os lances do teu repertório. Agora é manter as revisões em dia." />
        : p.daysLeft === null
          ? <Insight text={`Nas últimas 2 semanas não aprendeste lances novos — faltam ${p.fresh}.`} plan={{ kind: 'daily' }} label="Aprender" />
          : <Insight text={`Ao ritmo das últimas 2 semanas (${pace} lances novos por dia), vês o resto do repertório em ~${plural(p.daysLeft, 'dia', 'dias')}.`} />}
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
      <div class="stat-head"><h2>Linhas</h2><span class="muted small">taxa de erro nas revisões</span></div>
      {!lines.length ? <Empty text="Aparece quando tiveres pelo menos 5 revisões numa linha." /> : (
        <>
          {weak.length > 0 && <Insight text={`Erras ${pct(weak[0].rate)}% em ${name(weak[0])}.`} plan={plan(weak[0])} />}
          {weak.length > 0 && <h3 class="mini-title">Mais fracas</h3>}
          {weak.map((l) => <LineRow key={l.lesson.id + l.repId} l={l} plan={plan(l)} bad />)}
          {strong.length > 0 && <h3 class="mini-title">Mais fortes</h3>}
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
        <div class="san-line small muted">{l.lesson.tail}</div>
      </div>
      <span class={bad ? 'bad' : 'good'}><b>{pct(l.rate)}%</b></span>
      {plan && <button class="text-btn" onClick={() => go({ name: 'train', plan })}>treinar</button>}
    </div>
  );
}

// ---------- Partidas ----------

function NoGames() {
  const { tab } = useApp();
  return <div class="card"><Empty text="Importa as tuas partidas do Chess.com ou do Lichess para veres resultados por abertura, onde sais da teoria e a evolução do rating." label="Importar partidas" onClick={() => tab({ name: 'games' })} /></div>;
}

function Wdl({ t }: { t: Tally }) {
  const w = (n: number) => `${(n / t.n) * 100}%`;
  return <div class="stack wdl" title={`${t.w} vitórias · ${t.d} empates · ${t.l} derrotas`}><i class="good" style={{ width: w(t.w) }} /><i class="draw" style={{ width: w(t.d) }} /><i class="bad" style={{ width: w(t.l) }} /></div>;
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
      <div class="stat-head"><h2>Resultados</h2><span class="muted small">{plural(d.games, 'partida', 'partidas')}</span></div>
      {(['white', 'black'] as Color[]).filter((c) => d.byColor[c].n).map((c) => (
        <div class="res-row" key={c}>
          <div class="res-name"><span class={`side-dot ${c}`} /> <b>Com as {COLOR_NAME[c]}</b></div>
          <Wdl t={d.byColor[c]} />
          <div class="res-num small"><b>{pct(avg[c])}%</b> <span class="muted">{d.byColor[c].w}V {d.byColor[c].d}E {d.byColor[c].l}D</span></div>
        </div>
      ))}
      {worst && worst.diff < -0.05 ? (
        <Insight
          text={`Com as ${COLOR_NAME[worst.color]}, na ${worst.opening} fazes ${pct(score(worst))}% dos pontos (a tua média é ${pct(avg[worst.color])}%).`}
          plan={repL ? repPlan(repL, d.cards) : undefined}
        />
      ) : best ? (
        <Insight text={`Nenhuma abertura frequente fica muito abaixo da tua média. A melhor: ${best.opening} com as ${COLOR_NAME[best.color]} (${pct(score(best))}%).`} />
      ) : (
        <Insight text={`Fazes ${pct(avg.white)}% dos pontos com as brancas e ${pct(avg.black)}% com as pretas.`} />
      )}
      {d.openings.length > 0 && <h3 class="mini-title">Por abertura</h3>}
      {d.openings.slice(0, 10).map((o) => (
        <div class="res-row" key={o.color + o.opening}>
          <div class="res-name"><span class={`side-dot ${o.color}`} /> {o.opening}</div>
          <Wdl t={o} />
          <div class="res-num small"><b>{pct(score(o))}%</b> <span class="muted">{o.n} jogos</span></div>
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
  const avg = (x: number) => x.toLocaleString('pt-PT', { maximumFractionDigits: 0 });
  return (
    <div class="card">
      <div class="stat-head"><h2>Onde sais da teoria</h2></div>
      {!(dep.mine + dep.opp) ? <Empty text="Aparece quando tiveres repertório: comparamos as tuas partidas com as linhas que treinas." label="Escolher aberturas" onClick={() => go({ name: 'add' })} /> : (
        <>
          <div class="stack"><i class="bad" style={{ width: w(dep.mine) }} /><i class="blue" style={{ width: w(dep.opp) }} /><i class="good" style={{ width: w(dep.end) }} /></div>
          <div class="legend small">
            <span><i class="bad" />Tu: {pct(dep.mine / total)}%{dep.mine ? ` (lance ${avg(dep.avgMine)})` : ''}</span>
            <span><i class="blue" />Adversário: {pct(dep.opp / total)}%{dep.opp ? ` (lance ${avg(dep.avgOpp)})` : ''}</span>
            <span><i class="good" />Até ao fim: {pct(dep.end / total)}%</span>
          </div>
          <Insight text={dep.mine >= dep.opp
            ? `Em ${pct(dep.mine / total)}% das partidas és tu que sais do repertório, em média no lance ${avg(dep.avgMine)}.`
            : `Na maior parte das partidas é o adversário que sai da teoria, em média no lance ${avg(dep.avgOpp)}.`} />
          {costly.map((g) => {
            const label = moveLabel(g.ply, g.played);
            const sub = `${g.line} ${g.ply % 2 ? `${Math.ceil(g.ply / 2)}. ` : ''}${g.played}`.trim(); // linha completa até ao lance
            const text = g.mine
              ? `Perdes ${pct(g.l / g.n)}% quando jogas ${label} em vez de ${g.expected?.join(' / ')} (${g.n} partidas).`
              : `Perdes ${pct(g.l / g.n)}% quando o adversário joga ${label} (${g.n} partidas).`;
            return g.mine
              ? <Insight key={g.fen + g.played} text={text} sub={sub} plan={{ kind: 'review', color: turnOf(g.fen), rootFen: g.fen, label: g.line || 'Início' }} />
              : <Insight key={g.fen + g.played} text={`${text} Ainda não tens resposta preparada.`} sub={sub} label="Preparar" action={() => go({ name: 'builder', fen: applyMove(g.fen, g.played)?.toFen ?? g.fen })} />;
          })}
        </>
      )}
    </div>
  );
}

function ErrorTypes({ rows }: { rows: { category: MistakeCategory; trend: Trend }[] }) {
  const total: Trend | undefined = rows.length ? rows.reduce((a, r) => ({ ...a, before: a.before + r.trend.before, after: a.after + r.trend.after }), { ...rows[0].trend, before: 0, after: 0 }) : undefined;
  const rising = [...rows].sort((a, b) => (b.trend.after - b.trend.before) - (a.trend.after - a.trend.before))[0];
  const dir = total && trendDir(total);
  return (
    <div class="card">
      <div class="stat-head"><h2>Erros por tipo</h2><span class="muted small">por 10 partidas</span></div>
      {!total ? <Empty text="Aparece quando houver pelo menos 20 partidas analisadas: compara as mais recentes com as anteriores." /> : (
        <>
          <Insight
            text={`Nas tuas últimas ${total.games} partidas: ${trendText(total)} (antes → agora). ${dir! > 0 ? 'Estás a errar menos.' : dir! < 0 ? `Estás a errar mais, sobretudo em ${CATEGORY[rising.category].toLowerCase()}.` : 'Erras o mesmo que antes.'}`}
            plan={dir! < 0 ? { kind: 'mistakes', pattern: { category: rising.category } } : undefined}
          />
          {rows.map((r) => (
            <div class="line-row" key={r.category}>
              <div class="grow">{CATEGORY[r.category]}</div>
              <span class={['bad', 'muted', 'good'][trendDir(r.trend) + 1]}><b>{trendText(r.trend, false)}</b></span>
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
      <div class="stat-head"><h2>Treino e resultados</h2></div>
      {[['Linhas que já tinhas treinado', trained], ['Linhas por treinar', untrained]].map(([label, t]) => (t as Tally).n > 0 && (
        <div class="res-row" key={label as string}>
          <div class="res-name">{label as string}</div>
          <Wdl t={t as Tally} />
          <div class="res-num small"><b>{pct(score(t as Tally))}%</b> <span class="muted">{(t as Tally).n} jogos</span></div>
        </div>
      ))}
      {trained.n < 3
        ? <Insight text={`Ainda ${trained.n ? `só ${plural(trained.n, 'partida', 'partidas')}` : 'nenhuma partida'} em linhas que já tinhas treinado. Treina e joga para comparar.`} plan={{ kind: 'daily' }} />
        : <Insight
            text={diff > 0 ? `Nas linhas que treinaste fazes mais ${diff} pontos percentuais do que nas outras.` : diff < 0 ? `Nas linhas que treinaste fazes menos ${-diff} pontos percentuais — vale a pena rever onde erras.` : 'Fazes o mesmo nas linhas treinadas e nas outras.'}
            plan={diff < 0 ? { kind: 'review' } : undefined}
            label="Rever"
          />}
    </div>
  );
}

function Ratings({ series }: { series: RatingSeries[] }) {
  const [sel, setSel] = useState(0);
  const s = series[Math.min(sel, series.length - 1)];
  return (
    <div class="card">
      <div class="stat-head"><h2>Rating</h2></div>
      {!s ? <Empty text="Ainda sem ratings: aparecem depois da próxima atualização das partidas." /> : (
        <>
          {series.length > 1 && (
            <div class="seg">
              {series.map((x, i) => <button key={seriesLabel(x)} class={x === s ? 'on' : ''} onClick={() => setSel(i)}>{seriesLabel(x)}</button>)}
            </div>
          )}
          <RatingChart s={s} />
          <Insight text={`${seriesLabel(s)}: ${s.points[s.points.length - 1].r}${s.change90 ? ` (${s.change90 > 0 ? '+' : ''}${s.change90} nos últimos 90 dias)` : ', igual há 90 dias'}.`} />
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
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Rating de ${rs[0]} a ${rs[rs.length - 1]}`}>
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
      <summary>Mais detalhes</summary>
      <div class="hscroll"><table class="cands">
        <thead><tr><th></th><th>Em atraso</th><th>Novos hoje</th><th>Por aprender</th><th>A aprender</th><th>Aprendidos</th><th>Posições</th></tr></thead>
        <tbody>
          {d.rows.map((r) => (
            <tr key={r.color}>
              <td>{r.color === 'white' ? '⚪' : '⚫'}</td>
              <td>{r.due}</td><td>{r.fresh}</td><td>{r.newAvailable}</td><td>{r.learning}</td><td>{r.learned}</td><td>{r.positions}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <h3 class="mini-title">Posições com mais erros</h3>
      {!d.worst.length && <p class="muted small">Ainda sem erros registados.</p>}
      <ul class="list">
        {d.worst.map(({ card, edge }) => (
          <li key={card.key}>
            <b>{card.errors}×</b> <code>{edge?.line ?? card.fen}</code>
            <div class="small">
              <button class="link" onClick={() => go({ name: 'builder', fen: card.fen })}>ver</button> ·{' '}
              <button class="link" onClick={() => go({ name: 'train', plan: { kind: 'review', color: turnOf(card.fen), rootFen: card.fen, label: edge?.line } })}>treinar</button>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
