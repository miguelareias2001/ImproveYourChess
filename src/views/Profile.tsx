import { useApp } from '../app';
import { exportBackup, importBackup } from '../lib/backup';
import { revokeLichessToken, startLichessLogin } from '../lib/oauth';
import type { Settings } from '../lib/types';

const SPEEDS: [number, string][] = [[150, 'Rápido'], [350, 'Normal'], [700, 'Lento']];

export function ProfileView() {
  const { settings: s, setSettings, go, toast } = useApp();
  const set = (p: Partial<Settings>) => setSettings({ ...s, ...p });

  async function doExport() {
    const url = URL.createObjectURL(new Blob([await exportBackup()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `improveyourchess-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function doImport(f: File | undefined) {
    if (!f || !confirm('Substituir TODOS os dados atuais pelo backup?')) return;
    try {
      await importBackup(await f.text());
      toast('Backup restaurado. A recarregar…');
      setTimeout(() => location.reload(), 800);
    } catch (e) {
      toast(`Erro: ${(e as Error).message}`);
    }
  }

  return (
    <div class="page">
      <h1 class="page-title">Perfil</h1>

      <h2 class="section-title">Contas</h2>
      <div class="card list">
        <div class="item">
          <div><b>Lichess</b><div class="muted small">{s.lichessToken ? 'Ligado — base de dados e avaliações' : 'Necessário para montar aberturas'}</div></div>
          {s.lichessToken
            ? <button class="small-btn ghost" onClick={() => { if (!confirm('Desligar o Lichess?')) return; revokeLichessToken(s.lichessToken); set({ lichessToken: '' }); }}>Desligar</button>
            : <button class="small-btn" onClick={startLichessLogin}>Entrar</button>}
        </div>
        <div class="item" onClick={() => go({ name: 'games' })}>
          <div><b>Chess.com</b><div class="muted small">{s.chesscomUsername || 'Não ligado'}</div></div>
          <span class="chev">›</span>
        </div>
      </div>

      <h2 class="section-title">Treino</h2>
      <div class="card list">
        <div class="item">
          <div><b>Lances novos por dia</b><div class="muted small">Quantos lances aprendes no treino de hoje</div></div>
          <div class="stepper">
            <button onClick={() => set({ newPerDay: Math.max(1, s.newPerDay - 2) })}>−</button>
            <b>{s.newPerDay}</b>
            <button onClick={() => set({ newPerDay: s.newPerDay + 2 })}>+</button>
          </div>
        </div>
        <div class="item">
          <div><b>Velocidade do adversário</b></div>
          <select class="compact" value={String(SPEEDS.find(([ms]) => ms >= s.autoplayDelayMs)?.[0] ?? 350)} onChange={(e) => set({ autoplayDelayMs: Number((e.target as HTMLSelectElement).value) })}>
            {SPEEDS.map(([ms, l]) => <option key={ms} value={ms}>{l}</option>)}
          </select>
        </div>
        <label class="item">
          <div><b>Modo cego</b><div class="muted small">Sem destaque do último lance</div></div>
          <input type="checkbox" class="switch" checked={s.blindMode} onChange={(e) => set({ blindMode: (e.target as HTMLInputElement).checked })} />
        </label>
      </div>

      <h2 class="section-title">Dados</h2>
      <div class="card list">
        <div class="item" onClick={doExport}><b>Exportar backup</b><span class="chev">›</span></div>
        <label class="item"><b>Restaurar backup</b><span class="chev">›</span><input type="file" accept="application/json,.json" hidden onChange={(e) => doImport((e.target as HTMLInputElement).files?.[0])} /></label>
      </div>

      <h2 class="section-title">Avançado</h2>
      <div class="card list">
        <div class="item" onClick={() => go({ name: 'builder' })}><div><b>Explorador de lances</b><div class="muted small">Ver e editar a árvore com dados do Lichess</div></div><span class="chev">›</span></div>
        <div class="item" onClick={() => go({ name: 'pgn' })}><div><b>Importar PGN</b><div class="muted small">Repertórios teus em PGN</div></div><span class="chev">›</span></div>
        <div class="item" onClick={() => go({ name: 'stats' })}><div><b>Estatísticas detalhadas</b><div class="muted small">Cartões, posições com mais erros</div></div><span class="chev">›</span></div>
        <div class="item" onClick={() => go({ name: 'params' })}><div><b>Parâmetros</b><div class="muted small">Ratings do Explorer, FSRS…</div></div><span class="chev">›</span></div>
      </div>
      <p class="muted small center">Os teus dados ficam só neste dispositivo.</p>
    </div>
  );
}
