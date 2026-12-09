import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { GameStats } from '../components/StatCards';
import { LichessNeeded } from '../components/LichessNeeded';
import { hasAccount, importLookup } from '../lib/autorep';
import { lockedSync, syncing } from '../lib/autosync';
import { checkLichessToken } from '../lib/oauth';
import { db } from '../lib/db';
import { applyMove } from '../lib/fen';
import { ignoreGap } from '../lib/store';
import { t } from '../lib/i18n';
import type { Gap, Settings } from '../lib/types';

export function GamesView() {
  const { settings, setSettings, go, bump, dataVersion, runJob, job, toast, diagnose } = useApp();
  const [cc, setCc] = useState(settings.chesscomUsername);
  const [li, setLi] = useState(settings.lichessUsername);
  const accounts = { ...settings, chesscomUsername: cc.trim(), lichessUsername: li.trim() };
  const [games, setGames] = useState(0);
  const [gaps, setGaps] = useState<Gap[]>([]);

  useEffect(() => {
    (async () => {
      const d = await db();
      const [count, gaps] = await Promise.all([d.count('games'), d.getAll('gaps')]);
      setGames(count);
      setGaps(gaps.sort((a, b) => b.count - a.count || b.lastSeen - a.lastSeen));
    })();
  }, [dataVersion]);

  async function sync() {
    if (!hasAccount(accounts)) return;
    if (syncing()) { toast(t('games.busy')); return; }
    await setSettings(accounts);
    await importGames(accounts, runJob, diagnose);
    diagnose(); // os erros das partidas novas, já
  }

  const lichess = !!settings.lichessToken;

  return (
    <div class="page">
      <h1 class="page-title">{t('games.title')}</h1>
      <div class="card">
        <label class="label">{t('games.ccUser')}</label>
        <input placeholder={t('games.yourUsername')} value={cc} onInput={(e) => setCc((e.target as HTMLInputElement).value)} />
        <label class="label">{t('games.liUser')}</label>
        <input placeholder={t('games.yourUsername')} value={li} onInput={(e) => setLi((e.target as HTMLInputElement).value)} />
        <button class="cta" onClick={sync} disabled={!!job || !navigator.onLine || !hasAccount(accounts)}>{games ? t('games.update') : t('games.import')}</button>
        {job ? <p class="muted small">{job.label}: {job.msg}</p> : (
          <p class="muted small">{games ? `${t('games.imported', { n: games })} ${t(lichess ? 'games.updateHint' : 'games.updateHintNoLichess')}` : t(lichess ? 'games.intro' : 'games.introNoLichess')}</p>
        )}
      </div>
      {!lichess && <LichessNeeded text={t('games.needLichess')} />}

      <GameStats />

      {gaps.length > 0 && (
        <details class="card">
          <summary>{t('games.gaps', { count: gaps.length })}</summary>
          <ul class="plain">
            {gaps.slice(0, 30).map((g) => (
              <li key={g.key}>
                <span class="san-line">{g.line}</span> <span class="muted small">×{g.count}</span>
                <button class="text-btn" onClick={() => { const m = applyMove(g.fen, g.uci); go({ name: 'builder', fen: m?.toFen ?? g.fen }); }}>{t('games.prepare')}</button>
                <button class="text-btn" onClick={async () => { await ignoreGap(g.key); bump(); }}>{t('games.ignore')}</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * Importar à mão (configuração inicial e Partidas). Com o Lichess ligado monta também os repertórios;
 * sem ele só importa as partidas, que já dão os exercícios dos teus erros. Na primeira importação a procura de erros
 * (`diagnose`) começa nas partidas mais recentes, sem esperar pelo histórico nem pelos repertórios.
 */
export function importGames(s: Settings, runJob: ReturnType<typeof useApp>['runJob'], diagnose: () => unknown) {
  const lichess = !!s.lichessToken;
  return runJob(t(lichess ? 'games.building' : 'games.importing'), async (p) => {
    if (lichess) await checkLichessToken(s.lichessToken); // antes de descarregar as partidas, não no fim
    const r = await lockedSync(s, importLookup(s), p, { onRecent: () => { diagnose(); } });
    if (!r) return t('games.busy');
    return lichess ? t('games.built', { games: r.fetched, reps: r.repertoires }) : t('games.importedNoLichess', { games: r.fetched });
  });
}
