import { useEffect, useState } from 'preact/hooks';
import { TopBar, useApp } from '../app';
import { LichessNeeded } from '../components/LichessNeeded';
import { MiniBoard } from '../components/MiniBoard';
import { lichessLookup } from '../lib/autorep';
import { buildCatalogRepertoire, CATALOG, catalogBlurb, catalogName, catalogPreview, catalogRepId, type CatalogEntry } from '../lib/catalog';
import type { Color } from '../lib/fen';
import { t } from '../lib/i18n';
import { listRepertoires } from '../lib/store';

export function AddOpeningView(props: { color?: Color }) {
  const { settings, go, runJob, job, toast, dataVersion } = useApp();
  const [color, setColor] = useState<Color>(props.color ?? 'white');
  const [have, setHave] = useState(new Set<string>());

  useEffect(() => { listRepertoires().then((rs) => setHave(new Set(rs.map((r) => r.id)))); }, [dataVersion]);

  function add(e: CatalogEntry) {
    if (!navigator.onLine) { toast(t('addOpening.offline')); return; }
    runJob(t('addOpening.building', { name: catalogName(e) }), async (p) => {
      await buildCatalogRepertoire(e, lichessLookup(settings), (n) => p(t('addOpening.positions', { nodes: n })));
      return t('addOpening.ready', { name: catalogName(e) });
    });
  }

  return (
    <div class="page">
      <TopBar title={t('addOpening.title')} />
      <p class="muted">{t('addOpening.intro')}</p>
      {!settings.lichessToken && <LichessNeeded text={t('addOpening.needLichess')} />}
      <div class="seg">
        <button class={color === 'white' ? 'on' : ''} onClick={() => setColor('white')}>{t('opening.white')}</button>
        <button class={color === 'black' ? 'on' : ''} onClick={() => setColor('black')}>{t('opening.black')}</button>
      </div>
      <div class="catalog">
        {CATALOG.filter((e) => e.color === color).map((e) => {
          const id = catalogRepId(e);
          const building = job?.label === t('addOpening.building', { name: catalogName(e) });
          return (
            <div class="cat-card" key={e.id}>
              <MiniBoard fen={catalogPreview(e)} orientation={e.color} />
              <div class="cat-body">
                <b>{catalogName(e)}</b>
                <span class="muted small">{catalogBlurb(e)}</span>
                {have.has(id) ? (
                  <button class="small-btn done" onClick={() => go({ name: 'opening', repId: id })}>{t('addOpening.open')}</button>
                ) : (
                  <button class="small-btn" disabled={!!job || !settings.lichessToken} onClick={() => add(e)}>{building ? job!.msg : t('addOpening.add')}</button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p class="muted small center">{t('addOpening.pgnHint')}</p>
    </div>
  );
}
