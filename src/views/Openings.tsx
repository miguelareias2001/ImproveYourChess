import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { MiniBoard } from '../components/MiniBoard';
import { OpeningStats } from '../components/StatCards';
import type { Color } from '../lib/fen';
import { t } from '../lib/i18n';
import { loadOverview, type Overview, type RepOverview } from '../lib/overview';
import { pct } from './Home';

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

/** Aberturas: os teus repertórios por cor, as ferramentas para os mexer e como os sabes. */
export function OpeningsView() {
  const { go, dataVersion } = useApp();
  const [o, setO] = useState<Overview | null>(null);
  useEffect(() => { loadOverview().then(setO); }, [dataVersion]);

  if (!o) return <div class="page" />;
  return (
    <div class="page">
      <h1 class="page-title">{t('app.tab.openings')}</h1>
      <Shelf title={t('home.white')} color="white" reps={o.reps} />
      <Shelf title={t('home.black')} color="black" reps={o.reps} />
      <div class="card list">
        <div class="item" onClick={() => go({ name: 'builder' })}><div><b>{t('profile.explorer')}</b><div class="muted small">{t('profile.explorerHint')}</div></div><span class="chev">›</span></div>
        <div class="item" onClick={() => go({ name: 'pgn' })}><div><b>{t('profile.pgn')}</b><div class="muted small">{t('profile.pgnHint')}</div></div><span class="chev">›</span></div>
      </div>
      {o.reps.length > 0 && (
        <>
          <h2 class="section-title">{t('openings.howYouKnow')}</h2>
          <OpeningStats />
        </>
      )}
    </div>
  );
}
