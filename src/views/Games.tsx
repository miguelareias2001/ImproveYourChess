import { useEffect, useMemo, useState } from 'preact/hooks';
import { useApp } from '../app';
import { hasAccount, lichessLookup } from '../lib/autorep';
import { lockedSync, syncing } from '../lib/autosync';
import { winRateByOpening } from '../lib/chesscom';
import { checkLichessToken } from '../lib/oauth';
import { db } from '../lib/db';
import { applyMove, turnOf } from '../lib/fen';
import { resultsByColor, score } from '../lib/stats';
import type { ChessComGameRecord, Gap } from '../lib/types';

const BUSY = 'As partidas já estão a ser atualizadas — tenta daqui a pouco.';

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
    if (!settings.lichessToken) { toast('Liga primeiro o Lichess (Perfil) — é daí que vêm os melhores lances.'); go({ name: 'profile' }); return; }
    if (syncing()) { toast(BUSY); return; }
    await setSettings(accounts);
    runJob('A montar o teu repertório', async (p) => {
      await checkLichessToken(settings.lichessToken); // antes de descarregar as partidas, não no fim
      const r = await lockedSync(accounts, lichessLookup(settings), p);
      return r ? `${r.fetched} partidas lidas: ${r.repertoires} aberturas no teu repertório ✓` : BUSY;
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
      <h1 class="page-title">Partidas</h1>
      <div class="card">
        <label class="label">Utilizador do Chess.com</label>
        <input placeholder="o teu username" value={cc} onInput={(e) => setCc((e.target as HTMLInputElement).value)} />
        <label class="label">Utilizador do Lichess</label>
        <input placeholder="o teu username" value={li} onInput={(e) => setLi((e.target as HTMLInputElement).value)} />
        <button class="cta" onClick={sync} disabled={!!job || !navigator.onLine || !hasAccount(accounts)}>{games.length ? 'Atualizar' : 'Importar'}</button>
        {job ? <p class="muted small">{job.label}: {job.msg}</p> : (
          <p class="muted small">{games.length ? `${games.length} partidas importadas. Atualizar refaz o repertório com as partidas novas — o teu progresso mantém-se.` : 'A app lê as tuas partidas e monta um repertório para cada abertura que jogas. A primeira vez demora alguns minutos.'}</p>
        )}
      </div>

      {habitList.length > 0 && (
        <section>
          <h2 class="section-title">Erros habituais</h2>
          <p class="muted small">Onde sais do teu repertório. Estas posições aparecem primeiro no treino.</p>
          {habitList.slice(0, 15).map((h) => (
            <div class="card habit" key={h.fen + h.played}>
              <div class="san-line">{h.line || 'Início'}</div>
              <div>Jogas <b class="bad">{h.played}</b> · melhor <b class="good">{h.expected.join(' / ')}</b> <span class="muted small">({h.n}×)</span></div>
              <button class="small-btn" onClick={() => go({ name: 'train', plan: { kind: 'review', color: turnOf(h.fen), rootFen: h.fen, label: h.line } })}>Treinar</button>
            </div>
          ))}
        </section>
      )}

      {rates.length > 0 && (
        <section>
          <h2 class="section-title">Resultados por abertura</h2>
          <div class="card">
            <table class="table">
              <thead><tr><th>Abertura</th><th>Jogos</th><th>Pontos</th><th>vs média</th></tr></thead>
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
          <summary>Lances dos adversários que ainda não preparaste ({gaps.length})</summary>
          <ul class="plain">
            {gaps.slice(0, 30).map((g) => (
              <li key={g.key}>
                <span class="san-line">{g.line}</span> <span class="muted small">×{g.count}</span>
                <button class="text-btn" onClick={() => { const m = applyMove(g.fen, g.uci); go({ name: 'builder', fen: m?.toFen ?? g.fen }); }}>preparar</button>
                <button class="text-btn" onClick={async () => { await (await db()).delete('gaps', g.key); bump(); }}>ignorar</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
