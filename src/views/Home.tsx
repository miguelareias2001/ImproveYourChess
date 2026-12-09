import { lazy } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { lichessLookup } from '../lib/autorep';
import { canDeepen, deepenRepertoire } from '../lib/deepen';
import { AnalysisLockedNote } from '../components/Pro';
import { t } from '../lib/i18n';
import { loadOverview, type Overview, type RepOverview } from '../lib/overview';

export const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

// O feed traz os problemas e o motor; entra no seu próprio ficheiro, como os outros ecrãs.
const Feed = lazy(() => import('../components/Feed').then((m) => ({ default: m.Feed })));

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

export function HomeView() {
  const { dataVersion, settings, job } = useApp();
  const [o, setO] = useState<Overview | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      // Only build opening lessons when automatic deepening can use them.
      if (settings.lichessToken) {
        const overview = await loadOverview();
        if (active) setO(overview);
      } else if (active) setO(null);
    })();
    return () => { active = false; };
  }, [dataVersion, settings.lichessToken]);
  useDeepen(o);

  return (
    <div class="page">
      <header class="home-head">
        <div class="brand">Improve<b>Your</b>Chess</div>
      </header>

      {job && (
        <div class="card job">
          <div class="spinner" />
          <div><b>{job.label}</b><div class="muted small">{job.msg}</div></div>
        </div>
      )}

      <AnalysisLockedNote />
      <Feed />
    </div>
  );
}
