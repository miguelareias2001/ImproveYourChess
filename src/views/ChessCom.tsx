import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { analyzeGame, fetchRecentGames, winRateByOpening } from '../lib/chesscom';
import { db } from '../lib/db';
import { applyMove, type Color } from '../lib/fen';
import { cardKey } from '../lib/repertoire';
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
      const api = await fetchRecentGames(user, settings.chesscomMonths);
      const graphs = { white: await loadGraph('white'), black: await loadGraph('black') } as Record<Color, Awaited<ReturnType<typeof loadGraph>>>;
      const d = await db();
      let dev = 0;
      let gp = 0;
      let fresh = 0;
      for (const g of api) {
        const rec = analyzeGame(g, user, graphs);
        if (!rec) continue;
        const seen = await d.get('games', rec.url);
        await d.put('games', rec);
        if (seen) continue; // já contabilizado
        fresh++;
        if (rec.deviation) {
          // RF-22: prioriza os cartões da posição onde saíste do repertório
          dev++;
          for (const e of graphs[rec.color].myEdges(rec.deviation.fen)) {
            const c = await d.get('cards', cardKey(e.fen, e.uci));
            if (c) await d.put('cards', { ...c, priority: c.priority + 1 });
          }
        }
        if (rec.gap) {
          // RF-23: lance do adversário que não está no repertório
          gp++;
          const m = applyMove(rec.gap.fen, rec.gap.played);
          if (!m) continue;
          const k = cardKey(rec.gap.fen, m.uci);
          const prev = await d.get('gaps', k);
          await d.put('gaps', { key: k, fen: rec.gap.fen, uci: m.uci, san: m.san, color: rec.color, line: rec.gap.line, count: (prev?.count ?? 0) + 1, lastSeen: rec.endTime, gameUrl: rec.url });
        }
      }
      toast(`${api.length} partidas lidas (${fresh} novas): ${dev} desvios, ${gp} lacunas.`);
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
