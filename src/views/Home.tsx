import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { MiniBoard } from '../components/MiniBoard';
import { lichessLookup } from '../lib/autorep';
import { canDeepen, deepenRepertoire } from '../lib/deepen';
import type { Color } from '../lib/fen';
import { t } from '../lib/i18n';
import { focusRep, loadOverview, type Overview, type RepOverview } from '../lib/overview';
import { patternDetail, patternTitle, patternTrend, topPatterns, trendDir, trendText, type Pattern, type Trend } from '../lib/patterns';
import { allMistakes, analysedGames, mistakesToday } from '../lib/store';

export const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

const tried = new Set<string>();

/** Quando o caminho de uma abertura está quase no fim, monta em segundo plano o nível seguinte de teoria (a abertura em foco primeiro). */
export function useDeepen(o: Overview | null) {
  const { settings, job, runJob } = useApp();
  useEffect(() => {
    if (!o || job || !settings.lichessToken || !navigator.onLine) return;
    const first = (x: RepOverview) => +(x.rep.id === settings.focusRepId);
    const r = [...o.reps].sort((a, b) => first(b) - first(a)).find((x) =>
      canDeepen(x.rep) && x.lessons.length > 0 && x.statuses.filter((s) => s !== 'done').length <= 1 && !tried.has(`${x.rep.id}@${x.rep.level ?? 0}`));
    if (!r) return;
    tried.add(`${r.rep.id}@${r.rep.level ?? 0}`);
    runJob(t('home.deepenJob', { name: r.rep.name }), async (p) => {
      const n = await deepenRepertoire(r.rep, lichessLookup(settings), (k) => p(t('home.deepenProgress', { n: k })));
      return t(n ? 'home.deepenDone' : 'home.deepenNone', { name: r.rep.name, n });
    });
  }, [o]);
}

export function Streak({ days, today }: { days: number; today: boolean }) {
  return <span class={today ? 'streak on' : 'streak'} title={t('home.streakTitle')}>🔥 {days}</span>;
}

function OpeningCard({ o }: { o: RepOverview }) {
  const { go } = useApp();
  const p = pct(o.learned, o.total);
  return (
    <button class="op-card" onClick={() => go({ name: 'opening', repId: o.rep.id })}>
      <MiniBoard fen={o.previewFen} orientation={o.rep.color} />
      <div class="op-name">{o.rep.name}</div>
      <div class="bar"><div style={{ width: `${p}%` }} /></div>
      <div class="op-meta">{o.due ? <span class="due">{t('home.toReview', { n: o.due })}</span> : <span>{t('home.mastered', { p })}</span>}</div>
    </button>
  );
}

function Shelf({ title, color, reps }: { title: string; color: Color; reps: RepOverview[] }) {
  const { go } = useApp();
  const mine = reps.filter((r) => r.rep.color === color);
  return (
    <section>
      <h2 class="section-title">{title}</h2>
      {!mine.length ? <button class="add-row" onClick={() => go({ name: 'add', color })}>{t(`home.addFirst.${color}`)}</button> : <div class="shelf">
        {mine.map((o) => <OpeningCard key={o.rep.id} o={o} />)}
        <button class="op-card add" onClick={() => go({ name: 'add', color })}>
          <span class="plus">+</span>
          <span>{t('home.addOpening')}</span>
        </button>
      </div>}
    </section>
  );
}

export function HomeView() {
  const { settings, go, dataVersion, job } = useApp();
  const [o, setO] = useState<Overview | null>(null);
  const [drills, setDrills] = useState(0);
  const [patterns, setPatterns] = useState<(Pattern & { trend?: Trend })[]>([]);

  useEffect(() => {
    loadOverview().then(setO);
    mistakesToday(settings.mistakesPerDay).then((l) => setDrills(l.length));
    Promise.all([allMistakes(), analysedGames()]).then(([l, games]) => setPatterns(topPatterns(l).map((p) => ({ ...p, trend: patternTrend(l, games, p) }))));
  }, [dataVersion, settings.mistakesPerDay]);
  useDeepen(o);

  if (!o) return <div class="page" />;
  const focus = focusRep(o, settings.focusRepId);
  const newLeft = settings.newPerDay - o.newToday;
  const lessonToday = focus?.next && newLeft > 0;
  const nothing = !o.dueTotal && !lessonToday && !drills;

  return (
    <div class="page">
      <header class="home-head">
        <div class="brand">Improve<b>Your</b>Chess</div>
        <Streak days={o.streak.days} today={o.streak.today} />
      </header>

      {job && (
        <div class="card job">
          <div class="spinner" />
          <div><b>{job.label}</b><div class="muted small">{job.msg}</div></div>
        </div>
      )}

      {!o.reps.length && !job && (
        <div class="card hero">
          <h2>{t('home.noOpenings')}</h2>
          <p class="muted">{t('home.noOpeningsHint')}</p>
          <button class="primary big" onClick={() => go({ name: 'games' })}>{t('home.importGames')}</button>
          <button class="ghost big" onClick={() => go({ name: 'add' })}>{t('home.pickOpenings')}</button>
        </div>
      )}

      {(o.reps.length > 0 || patterns.length > 0) && (
        <div class="card workout">
          <div class="workout-title">{t('home.today')}</div>
          <ul class="tasks">
            {o.reps.length > 0 && <li class={o.dueTotal ? '' : 'done'}><span class="check" />{o.dueTotal ? t('home.review', { n: o.dueTotal }) : t('home.reviewsDone')}</li>}
            {patterns.length > 0 && (
              <li class={drills ? '' : 'done'}><span class="check" />{drills ? t('home.drills', { n: drills }) : t('home.drillsDone')}</li>
            )}
            {focus?.next && (
              <li class={lessonToday ? '' : 'done'}>
                <span class="check" />
                <span>{t('home.newLine')} <b>{focus.next.name}</b> <span class="muted">· {focus.rep.name}</span></span>
              </li>
            )}
          </ul>
          {nothing ? (
            <>
              <p class="workout-done">{t('home.allDone')}</p>
              {focus?.next && <button class="ghost big" onClick={() => go({ name: 'train', plan: { kind: 'lesson', repId: focus.rep.id } })}>{t('home.learnOneMore')}</button>}
            </>
          ) : (
            <button class="cta big" onClick={() => go({ name: 'train', plan: { kind: 'daily' } })}>{t('home.start')}</button>
          )}
        </div>
      )}

      {patterns.length > 0 && (
        <section>
          <h2 class="section-title">{t('home.costly')}</h2>
          {patterns.map((p) => (
            <div class="card habit" key={patternTitle(p)}>
              <div>
                <b>{patternTitle(p)}</b>
                <div class="muted small">{patternDetail(p)}</div>
                {p.trend && <div class={`small ${['bad', 'muted', 'good'][trendDir(p.trend) + 1]}`}>{t(`home.trend.${(['worse', 'same', 'better'] as const)[trendDir(p.trend) + 1]}`, { trend: trendText(p.trend) })}</div>}
              </div>
              <button class="small-btn" onClick={() => go({ name: 'train', plan: { kind: 'mistakes', pattern: { category: p.category, opening: p.opening } } })}>{t('home.train')}</button>
            </div>
          ))}
        </section>
      )}

      {o.reps.length > 0 && (
        <>
          <Shelf title={t('home.white')} color="white" reps={o.reps} />
          <Shelf title={t('home.black')} color="black" reps={o.reps} />
        </>
      )}
    </div>
  );
}
