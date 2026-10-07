import { useEffect, useState } from 'preact/hooks';
import { loadCampaign } from '../lib/expeditionState';
import { useApp } from '../app';
import { t, type Key } from '../lib/i18n';
import type { Skill } from '../lib/puzzles';
import { DEFAULT_START, ESTIMATE_BELOW, levelOf, SKILL_OF, skillSheet, SKILLS, type SkillRating } from '../lib/skills';
import { activeBosses, allPuzzles, getPlacement } from '../lib/store';
import type { MistakeCategory } from '../lib/types';
import { BossAvatar, type BossCategory } from './BossArt';

const MIN = 500;
const MAX = 2700;

/** A ficha: as seis competências, cada uma com o seu rating, o que mudou em 30 dias e o chefe que a ataca. */
export function SkillSheet() {
  const { dataVersion, go } = useApp();
  const [mastery, setMastery] = useState(false);
  const [data, setData] = useState<{ sheet: Map<Skill, SkillRating>; bosses: Map<Skill, BossCategory> } | null>(null);

  useEffect(() => {
    (async () => {
      const [records, start, bosses, campaign] = await Promise.all([allPuzzles(), getPlacement(), activeBosses(), loadCampaign()]);
      setMastery(!!campaign.masteryAt);
      setData({
        sheet: skillSheet(records, start ?? DEFAULT_START),
        bosses: new Map(bosses.map((b) => [SKILL_OF[b.p.category as MistakeCategory], b.p.category as BossCategory])),
      });
    })();
  }, [dataVersion]);

  if (!data) return <div class="card skills" />;
  return (
    <div class="card skills">
      {SKILLS.map((s) => {
        const r = data.sheet.get(s)!;
        const boss = data.bosses.get(s);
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
            <div class="skill-meta small muted">
              <span>{estimate ? t('skill.estimate') : t(`skill.level.${levelOf(r.rating)}` as Key)}</span>
              {boss && <span class="skill-boss" title={t('skill.bossHere')}><BossAvatar category={boss} mood="taunt" size={22} />{t('skill.bossHere')}</span>}
            </div>
            {s === 'safety' && mastery && <button class="text-btn" onClick={() => go({ name: 'expedition' })}>{t('nemesis.mastery')}</button>}
          </div>
        );
      })}
      <p class="muted small">{t('skill.how')}</p>
    </div>
  );
}
