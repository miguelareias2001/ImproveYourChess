import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { importChessComGames, winRateByOpening } from '../lib/chesscom';
import { db } from '../lib/db';
import { applyMove } from '../lib/fen';
import { loadGraph } from '../lib/store';
import type { ChessComGameRecord, Gap } from '../lib/types';

export function ChessComView() {
  const { settings, setSettings, go, bump, dataVersion, toast } = useApp();
  const [user, setUser] = useState(settings.chesscomUsername);
  const [busy, setBusy] = useState(false);
  const [games, setGames] = useState<ChessComGameRecord[]>([]);
  const [gaps, setGaps] = useState<Gap[]>([]);

  useEffect(() => {
    (async () => {
      const d = await db();
      setGames((await d.getAll('games')).sort((a, b) => b.endTime - a.endTime));
      setGaps((await d.getAll('gaps')).sort((a, b) => b.count - a.count || b.lastSeen - a.lastSeen));
    })();
  }, [dataVersion]);

  async function run() {
    if (!user.trim()) return;
    setBusy(true);
    try {
      await setSettings({ ...settings, chesscomUsername: user.trim() });
      const graphs = { white: await loadGraph('white'), black: await loadGraph('black') };
      const r = await importChessComGames(user, settings.chesscomMonths, graphs);
      const noRep = !graphs.white.byFen.size && !graphs.black.byFen.size;
      toast(noRep
        ? `${r.fetched} partidas lidas, mas não tens repertório: o treino é feito sobre o repertório. Importa um PGN e volta a importar as partidas.`
        : `${r.fetched} partidas lidas (${r.fresh} novas): ${r.deviations} desvios, ${r.gaps} lacunas.`);
      bump();
    } catch (e) {
      toast(`Erro: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function dismissGap(k: string) {
    await (await db()).delete('gaps', k);
    bump();
  }

  const deviations = games.filter((g) => g.deviation);
  const rates = winRateByOpening(games);

  return (
    <div class="page">
      <h1>Partidas (Chess.com)</h1>
      <div class="card">
        <input placeholder="username do Chess.com" value={user} onInput={(e) => setUser((e.target as HTMLInputElement).value)} />
        <div class="row">
          <label>Meses:</label>
          <input type="number" min={1} max={12} value={settings.chesscomMonths} onChange={(e) => setSettings({ ...settings, chesscomMonths: Math.max(1, Number((e.target as HTMLInputElement).value) || 1) })} />
          <button class="primary" onClick={run} disabled={busy || !navigator.onLine}>{busy ? 'A importar…' : 'Importar partidas'}</button>
        </div>
        <p class="muted small">Os desvios passam para o topo da fila de treino. As lacunas são posições para completar no Construir.</p>
      </div>

      <div class="card">
        <h2>Desvios teus ({deviations.length})</h2>
        {!deviations.length && <p class="muted">Nenhum.</p>}
        <ul class="list">
          {deviations.slice(0, 40).map((g) => (
            <li key={g.url}>
              <code>{g.deviation!.line || '(início)'}</code>: jogaste <b class="bad">{g.deviation!.played}</b>, repertório: <b class="good">{g.deviation!.expected.join(' / ')}</b>
              <div class="small muted">
                {new Date(g.endTime).toLocaleDateString('pt-PT')} · {g.result === 'win' ? 'vitória' : g.result === 'draw' ? 'empate' : 'derrota'} · <a href={g.url} target="_blank" rel="noreferrer">partida</a> ·{' '}
                <button class="link" onClick={() => go({ tab: 'build', builder: { fen: g.deviation!.fen } })}>ver</button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div class="card">
        <h2>Lacunas: lances do adversário fora do repertório ({gaps.length})</h2>
        {!gaps.length && <p class="muted">Nenhuma.</p>}
        <ul class="list">
          {gaps.slice(0, 40).map((g) => (
            <li key={g.key}>
              {g.color === 'white' ? '⚪' : '⚫'} <code>{g.line}</code> <span class="tag">×{g.count}</span>
              <div class="small">
                <button class="link" onClick={() => { const m = applyMove(g.fen, g.uci); go({ tab: 'build', builder: { fen: m?.toFen ?? g.fen } }); }}>preparar resposta</button> ·{' '}
                <button class="link" onClick={() => dismissGap(g.key)}>dispensar</button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {rates.length > 0 && (
        <div class="card">
          <h2>Resultados por abertura</h2>
          <table class="cands">
            <thead><tr><th>Abertura</th><th>N</th><th>V/E/D</th><th>Pont.</th></tr></thead>
            <tbody>
              {rates.slice(0, 25).map((r) => (
                <tr key={r.color + r.opening}>
                  <td>{r.color === 'white' ? '⚪' : '⚫'} {r.opening}</td>
                  <td>{r.n}</td>
                  <td>{r.w}/{r.d}/{r.l}</td>
                  <td>{Math.round(((r.w + r.d / 2) / r.n) * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
