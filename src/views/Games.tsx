import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { GameStats } from '../components/StatCards';
import { hasAccount, lichessLookup } from '../lib/autorep';
import { lockedSync, syncing } from '../lib/autosync';
import { checkLichessToken } from '../lib/oauth';
import { db } from '../lib/db';
import { applyMove } from '../lib/fen';
import { ignoreGap } from '../lib/store';
import { t } from '../lib/i18n';
import type { ChessComGameRecord, Gap } from '../lib/types';

export function GamesView() {
  const { settings, setSettings, go, bump, dataVersion, runJob, job, toast } = useApp();
  const [cc, setCc] = useState(settings.chesscomUsername);
  const [li, setLi] = useState(settings.lichessUsername);
  const accounts = { ...settings, chesscomUsername: cc.trim(), lichessUsername: li.trim() };
  const [games, setGames] = useState<ChessComGameRecord[]>([]);
  const [gaps, setGaps] = useState<Gap[]>([]);

  useEffect(() => {
    (async () => {
      const d = await db();
      setGames((await d.getAll('games')).sort((a, b) => b.endTime - a.endTime));
      setGaps((await d.getAll('gaps')).sort((a, b) => b.count - a.count || b.lastSeen - a.lastSeen));
    })();
  }, [dataVersion]);

  async function sync() {
    if (!hasAccount(accounts)) return;
    if (!settings.lichessToken) { toast(t('games.connectLichess')); go({ name: 'profile' }); return; }
    if (syncing()) { toast(t('games.busy')); return; }
    await setSettings(accounts);
    runJob(t('games.building'), async (p) => {
      await checkLichessToken(settings.lichessToken); // antes de descarregar as partidas, não no fim
      const r = await lockedSync(accounts, lichessLookup(settings), p);
      return r ? t('games.built', { games: r.fetched, reps: r.repertoires }) : t('games.busy');
    });
  }

  return (
    <div class="page">
      <h1 class="page-title">{t('games.title')}</h1>
      <div class="card">
        <label class="label">{t('games.ccUser')}</label>
        <input placeholder={t('games.yourUsername')} value={cc} onInput={(e) => setCc((e.target as HTMLInputElement).value)} />
        <label class="label">{t('games.liUser')}</label>
        <input placeholder={t('games.yourUsername')} value={li} onInput={(e) => setLi((e.target as HTMLInputElement).value)} />
        <button class="cta" onClick={sync} disabled={!!job || !navigator.onLine || !hasAccount(accounts)}>{games.length ? t('games.update') : t('games.import')}</button>
        {job ? <p class="muted small">{job.label}: {job.msg}</p> : (
          <p class="muted small">{games.length ? `${t('games.imported', { n: games.length })} ${t('games.updateHint')}` : t('games.intro')}</p>
        )}
      </div>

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
