import type { ComponentChildren } from 'preact';
import { t } from '../lib/i18n';
import { bossName, inPattern, patternKey, type PatternFilter } from '../lib/patterns';
import { activeBosses } from '../lib/store';
import type { Mistake } from '../lib/types';
import { BossAvatar, Shields, type BossCategory, type Mood } from './BossArt';

/** O chefe por cima do tabuleiro: treme com um golpe, fala (provoca, reage) e mostra o que lhe resta (escudos ou vida). */
export function BossHud({ category, name, mood, say, shake, children }: { category: BossCategory; name: string; mood: Mood; say: string; shake: number; children: ComponentChildren }) {
  return (
    <div class="boss-hud">
      <div class={shake ? 'boss-fig shake' : 'boss-fig'} key={shake}>
        <BossAvatar category={category} mood={mood} size={64} />
      </div>
      <div class="boss-talk">
        <b class="small">{name}</b>
        <div class="boss-bubble" role="status">{say}</div>
        {children}
      </div>
    </div>
  );
}

/** Um chefe ativo durante os exercícios do seu padrão: os escudos que lhe restam e como reage. */
export interface Fight { key: string; p: PatternFilter; category: BossCategory; name: string; total: number; left: number; combo: number; mood: Mood; say: string; shake: number }

/** Os chefes ativos (`only`: só o deste padrão), por padrão, cada um a provocar-te com o que sabe de ti. */
export async function loadFights(only?: PatternFilter): Promise<Map<string, Fight>> {
  const bosses = (await activeBosses()).filter((b) => !only || patternKey(b.p) === patternKey(only));
  return new Map(bosses.map((b) => {
    const category = b.p.category as BossCategory;
    return [patternKey(b.p), {
      key: patternKey(b.p), p: b.p, category, name: bossName(b.p), total: b.armour.total, left: b.armour.left, combo: 0, mood: 'taunt', shake: 0,
      say: t(`boss.say.${category}`, { n: b.p.count, where: t('boss.inGames', { n: b.games }), name: b.p.opening || t('patterns.unnamed') }),
    }];
  }));
}

/** O chefe do padrão deste erro, se estiver ativo. */
export const fightFor = (fights: Map<string, Fight>, m: Mistake) => [...fights.values()].find((f) => inPattern(m, f.p)) ?? null;

/** Um acerto à primeira parte um escudo e sobe o combo. */
export function hitBoss(f: Fight): Fight {
  const left = Math.max(0, f.left - 1);
  const combo = f.combo + 1;
  return { ...f, left, combo, mood: 'hit', shake: f.shake + 1, say: !left && f.left ? t('boss.armourBroken') : combo > 1 ? t('boss.combo', { n: combo }) : t('boss.hit') };
}

/** Um erro à primeira: o combo acaba e o chefe goza. */
export const missBoss = (f: Fight): Fight => ({ ...f, combo: 0, mood: 'taunt', say: t(`boss.miss.${f.category}`) });

/** O chefe com os escudos que lhe restam e o combo. */
export function FightHud({ f }: { f: Fight }) {
  return (
    <BossHud category={f.category} name={f.name} mood={f.mood} say={f.say} shake={f.shake}>
      <div class="boss-meta">
        <Shields total={f.total} left={f.left} popped={f.shake} />
        <span class="small muted">{f.left}/{f.total}</span>
        {f.combo > 1 && <span class="combo" key={f.combo}>×{f.combo}</span>}
      </div>
    </BossHud>
  );
}
