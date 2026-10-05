import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { BossAvatar, type BossCategory } from './BossArt';
import { t } from '../lib/i18n';
import type { LastGame } from '../lib/lastGame';
import { bossName, patternOf, patternTitle, trendDir, type PatternFilter, type Trend } from '../lib/patterns';
import { loadLastGame } from '../lib/store';

/** Chefe do padrão; os erros de relógio não têm chefe. */
const who = (p: PatternFilter) => (p.category === 'time' ? patternTitle(p) : bossName(p));

/** "o adversário podia…" continua uma frase noutros sítios; aqui começa uma. */
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A partida que acabaste de jogar: o pior erro, refazê-lo já, e se estás a errar menos. */
export function LastGameCard() {
  const { go, dataVersion } = useApp();
  const [g, setG] = useState<LastGame | null>(null);

  useEffect(() => { loadLastGame().then(setG); }, [dataVersion]);

  if (!g) return null;
  const { game, main, todo, progress } = g;
  return (
    <div class="card last-game">
      <div class="small muted">
        {t('lastGame.title')} · {t(`lastGame.${game.result}`, { color: t(`lastGame.${game.color}`) })} · {game.opening}
      </div>
      {!g.analysed ? (
        <div class="job"><div class="spinner" /><span class="muted">{t('lastGame.analysing')}</span></div>
      ) : main ? (
        <>
          <div class="boss-head">
            {main.category !== 'time' && <BossAvatar category={main.category as BossCategory} mood="taunt" size={56} />}
            <div>
              <b>{t('lastGame.move', { name: who(patternOf(main)), move: Math.floor(main.ply / 2) + 1 })}</b>
              <div class="small">{upper(t(`patterns.detail.${main.category}`))}.</div>
              {todo.length > 1 && <div class="small muted">{t('lastGame.more', { n: todo.length })}</div>}
            </div>
          </div>
          {progress && <Progress name={who(progress.p)} tr={progress.tr} />}
          <button class="cta big" onClick={() => go({ name: 'train', plan: { kind: 'mistakes', gameUrl: game.url } })}>
            {t('lastGame.redo', { n: todo.length })}
          </button>
        </>
      ) : (
        <>
          <b class="good">✓ {t('lastGame.clean')}</b>
          {progress && <Progress name={who(progress.p)} tr={progress.tr} />}
        </>
      )}
    </div>
  );
}

/** "O Ladrão apanhou-te 1 vez nas últimas 10 partidas (antes: 4)" — melhor a verde. */
function Progress({ name, tr }: { name: string; tr: Trend }) {
  return (
    <p class={trendDir(tr) > 0 ? 'small good' : 'small muted'}>
      {t('lastGame.trend', { name, n: Math.round(tr.after), before: Math.round(tr.before), games: tr.games })}
    </p>
  );
}
