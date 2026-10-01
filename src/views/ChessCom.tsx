import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { lichessLookup, syncChessCom } from '../lib/autorep';
import { winRateByOpening } from '../lib/chesscom';
import { db } from '../lib/db';
import { applyMove } from '../lib/fen';
import type { ChessComGameRecord, Gap } from '../lib/types';

export function ChessComView() {
  const { settings, setSettings, go, bump, dataVersion, toast } = useApp();
  const [user, setUser] = useState(settings.chesscomUsername);
  const [busy, setBusy] = useState<string | null>(null);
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
    setBusy('A importar…');
    try {
      await setSettings({ ...settings, chesscomUsername: user.trim() });
      const r = await syncChessCom(user, lichessLookup(settings), setBusy);
      toast(`${r.fetched} partidas lidas (${r.fresh} novas): ${r.repertoires} aberturas no repertório, ${r.deviations} desvios, ${r.gaps} lacunas.`);
      bump();
    } catch (e) {
      toast(`Erro: ${(e as Error).message}`);
    } finally {
      setBusy(null);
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
        <button class="primary" onClick={run} disabled={!!busy || !navigator.onLine}>{busy ?? 'Importar todas as partidas'}</button>
        <p class="muted small">Monta um repertório por cada abertura que jogas (com o melhor lance da cloud eval do Lichess nas tuas posições e os lances mais jogados pelos teus adversários). A primeira vez pode demorar alguns minutos. Desvios dos últimos 30 dias passam para o topo da fila de treino; as lacunas são posições para completar no Construir.</p>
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
