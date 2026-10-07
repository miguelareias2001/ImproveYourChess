import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { ExpeditionEntry } from '../components/ExpeditionEntry';
import { lichessLookup } from '../lib/autorep';
import { canDeepen, deepenRepertoire } from '../lib/deepen';
import { t } from '../lib/i18n';
import { loadOverview, type Overview, type RepOverview } from '../lib/overview';
import { streak } from '../lib/stats';
import { streakLogs } from '../lib/store';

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

export function HomeView() {
  const { dataVersion, settings, job, go } = useApp();
  const [o, setO] = useState<Overview | null>(null);
  const [st, setSt] = useState<ReturnType<typeof streak> | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      // Only build opening lessons when automatic deepening can use them.
      if (settings.lichessToken) {
        const overview = await loadOverview();
        if (active) { setO(overview); setSt(overview.streak); }
      } else {
        const logs = await streakLogs();
        if (active) { setO(null); setSt(streak(logs)); }
      }
    })();
    return () => { active = false; };
  }, [dataVersion, settings.lichessToken]);
  useDeepen(o);

  return (
    <div class="page">
      <header class="home-head">
        <div class="brand">Improve<b>Your</b>Chess</div>
        {st && <Streak days={st.days} today={st.today} />}
      </header>

      {job && (
        <div class="card job">
          <div class="spinner" />
          <div><b>{job.label}</b><div class="muted small">{job.msg}</div></div>
        </div>
      )}

      <ExpeditionEntry />
      <button class="ghost big" onClick={() => go({ name: 'daily' })}>{t('nemesis.study')}</button>
    </div>
  );
}
