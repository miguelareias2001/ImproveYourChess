import { useEffect, useState } from 'preact/hooks';
import { loadCampaign } from '../lib/expeditionState';
import { useApp } from '../app';
import { t, type Key } from '../lib/i18n';
import type { Skill } from '../lib/puzzles';
import { DEFAULT_START, ESTIMATE_BELOW, skillSheet, SKILLS, type SkillRating } from '../lib/skills';
import { allPuzzles, getPlacement } from '../lib/store';

const MIN = 500;
const MAX = 2700;

/** A ficha: as seis competências, cada uma com o seu rating, e o que mudou em 30 dias. */
export function SkillSheet() {
  const { dataVersion, go } = useApp();
  const [mastery, setMastery] = useState(false);
  const [data, setData] = useState<Map<Skill, SkillRating> | null>(null);

  useEffect(() => {
    (async () => {
      const [records, start, campaign] = await Promise.all([allPuzzles(), getPlacement(), loadCampaign()]);
      setMastery(!!campaign.masteryAt);
      setData(skillSheet(records, start ?? DEFAULT_START));
    })();
  }, [dataVersion]);

  if (!data) return <div class="card skills" />;
  return (
    <div class="card skills">
      {SKILLS.map((s) => {
        const r = data.get(s)!;
        const estimate = r.n < ESTIMATE_BELOW;
        return (
          <div class="skill" key={s}>
            <div class="skill-row">
              <b>{t(`skill.${s}` as Key)}</b>
              <span class="skill-num">
                {r.rating}
                {r.delta !== 0 && <em class={r.delta > 0 ? 'up' : 'down'}>{r.delta > 0 ? `+${r.delta}` : r.delta}</em>}
              </span>
            </div>
            <div class={estimate ? 'skill-bar estimate' : 'skill-bar'}>
              <div style={{ width: `${Math.min(100, Math.max(2, ((r.rating - MIN) / (MAX - MIN)) * 100))}%` }} />
            </div>
            {estimate && <p class="small muted">{t('skill.estimate')}</p>}
            {s === 'safety' && mastery && <button class="text-btn" onClick={() => go({ name: 'expedition' })}>{t('nemesis.mastery')}</button>}
          </div>
        );
      })}
      <p class="muted small">{t('skill.how')}</p>
    </div>
  );
}
