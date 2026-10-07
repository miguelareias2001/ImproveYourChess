import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import type { Campaign } from '../lib/expedition';
import { loadCampaign } from '../lib/expeditionState';
import { t } from '../lib/i18n';
import { Devourer } from './Devourer';

export function ExpeditionEntry() {
  const { go, dataVersion } = useApp();
  const [c, setC] = useState<Campaign | null>(null);
  useEffect(() => {
    let active = true;
    loadCampaign().then((c) => { if (active) setC(c); });
    return () => { active = false; };
  }, [dataVersion]);
  return <section class="exp-entry">
    <div class="exp-entry-art"><Devourer large phase={c?.masteryAt ? 1 : 0} /></div>
    <div class="exp-entry-copy"><h1>{t('nemesis.name')}</h1><h2>{t('nemesis.chapter')}</h2>
      <p>{t('nemesis.intro')}</p><p class="small">{t('nemesis.chapterHelp')}</p>
      {c?.masteryAt && <div class="exp-earned">◇ {t('nemesis.wonBefore')}</div>}
      <button class="cta big" onClick={() => go({ name: 'expedition' })}>{t(c?.run?.status === 'active' ? 'nemesis.resume' : 'nemesis.start')}</button>
    </div>
  </section>;
}
