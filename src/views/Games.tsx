import { useEffect, useMemo, useState } from 'preact/hooks';
import { useApp } from '../app';
import { hasAccount, lichessLookup } from '../lib/autorep';
import { lockedSync, syncing } from '../lib/autosync';
import { winRateByOpening } from '../lib/chesscom';
import { checkLichessToken } from '../lib/oauth';
import { db } from '../lib/db';
import { applyMove, turnOf } from '../lib/fen';
import { ignoreGap } from '../lib/store';
import { t } from '../lib/i18n';
import { resultsByColor, score } from '../lib/stats';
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

  // só quando as partidas mudam (não a cada atualização do progresso da importação)
  const { habitList, rates, avg } = useMemo(() => {
    // erros habituais: a mesma posição onde sais do repertório, agrupada
    const habits = new Map<string, { fen: string; played: string; expected: string[]; line: string; n: number; last: number }>();
    for (const g of games) {
      if (!g.deviation) continue;
      const k = `${g.deviation.fen}|${g.deviation.played}`;
      const h = habits.get(k) ?? { ...g.deviation, n: 0, last: 0 };
      h.n++;
      h.last = Math.max(h.last, g.endTime);
      habits.set(k, h);
    }
    const byColor = resultsByColor(games);
    const avg = { white: score(byColor.white), black: score(byColor.black) };
    return { habitList: [...habits.values()].sort((a, b) => b.n - a.n || b.last - a.last), rates: winRateByOpening(games).filter((r) => r.n >= 3), avg };
  }, [games]);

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

      {habitList.length > 0 && (
        <section>
          <h2 class="section-title">{t('games.habits')}</h2>
          <p class="muted small">{t('games.habitsHint')}</p>
          {habitList.slice(0, 15).map((h) => (
            <div class="card habit" key={h.fen + h.played}>
              <div class="san-line">{h.line || t('games.start')}</div>
              <div>{t('games.youPlay')} <b class="bad">{h.played}</b> · {t('games.better')} <b class="good">{h.expected.join(' / ')}</b> <span class="muted small">({h.n}×)</span></div>
              <button class="small-btn" onClick={() => go({ name: 'train', plan: { kind: 'review', color: turnOf(h.fen), rootFen: h.fen, label: h.line } })}>{t('games.train')}</button>
            </div>
          ))}
        </section>
      )}

      {rates.length > 0 && (
        <section>
          <h2 class="section-title">{t('games.results')}</h2>
          <div class="card">
            <table class="table">
              <thead><tr><th>{t('games.col.opening')}</th><th>{t('games.col.games')}</th><th>{t('games.col.score')}</th><th>{t('games.col.vsAvg')}</th></tr></thead>
              <tbody>
                {rates.slice(0, 20).map((r) => {
                  const s = score(r);
                  const diff = Math.round((s - avg[r.color]) * 100);
                  return (
                    <tr key={r.color + r.opening}>
                      <td><span class={`side-dot ${r.color}`} /> {r.opening}</td>
                      <td>{r.n}</td>
                      <td>{Math.round(s * 100)}%</td>
                      <td class={diff > 0 ? 'good' : diff < 0 ? 'bad' : ''}>{diff > 0 ? '+' : ''}{diff}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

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
