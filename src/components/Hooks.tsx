import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { db } from '../lib/db';
import { START } from '../lib/fen';
import { pastSelf, revenge, type PastSelf, type Revenge } from '../lib/hooks';
import { t } from '../lib/i18n';
import { allMistakes, avengedGames } from '../lib/store';

/** Os desafios contra o Maia: vingar a última derrota a partir do erro e jogar contra ti de há 3 meses. */
export function Hooks() {
  const { go, dataVersion } = useApp();
  const [h, setH] = useState<{ rev: Revenge | null; past: PastSelf | null } | null>(null);

  useEffect(() => {
    (async () => {
      const [games, mistakes, avenged] = await Promise.all([(await db()).getAll('games'), allMistakes(), avengedGames()]);
      setH({ rev: revenge(games, mistakes, avenged), past: pastSelf(games) });
    })();
  }, [dataVersion]);

  if (!h || (!h.rev && !h.past)) return null;
  const { rev, past } = h;
  return (
    <div class="hooks">
      {rev && (
        <button class="hook revenge" onClick={() => go({ name: 'play', fen: rev.m.fen, color: rev.m.color, ply: rev.m.ply, vs: { kind: 'revenge', rating: rev.rating, url: rev.game.url } })}>
          <b>{t('hooks.revenge')}</b>
          <span>{t('hooks.revengeSub', { name: rev.game.opening, rating: rev.rating })}</span>
        </button>
      )}
      {past && (
        <button class="hook past" onClick={() => go({ name: 'play', fen: START, color: Math.random() < 0.5 ? 'white' : 'black', ply: 0, vs: { kind: 'past', rating: past.rating, months: past.months } })}>
          <b>{t('hooks.past', { n: past.months })}</b>
          <span>{t('hooks.pastSub', { rating: past.rating })}</span>
        </button>
      )}
    </div>
  );
}
