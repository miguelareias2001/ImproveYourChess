import { useState } from 'preact/hooks';
import { useApp } from '../app';
import { exportBackup, importBackup } from '../lib/backup';
import { bucketsForChessCom, RATING_BUCKETS, SPEEDS } from '../lib/lichess';
import type { Settings } from '../lib/types';

function Num({ label, value, onChange, step = 1, min, max, hint }: { label: string; value: number; onChange: (n: number) => void; step?: number; min?: number; max?: number; hint?: string }) {
  return (
    <label class="field">
      <span>{label}</span>
      <input type="number" value={value} step={step} min={min} max={max} onChange={(e) => { const n = Number((e.target as HTMLInputElement).value); if (!Number.isNaN(n)) onChange(n); }} />
      {hint && <small class="muted">{hint}</small>}
    </label>
  );
}

export function SettingsView() {
  const { settings: s, setSettings, bump, toast } = useApp();
  const [ccRating, setCcRating] = useState('');
  const set = (p: Partial<Settings>) => setSettings({ ...s, ...p });
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  async function doExport() {
    const json = await exportBackup();
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `aberturas-backup-${new Date().toISOString().slice(0, 10)}.json`;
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
    bump();
  }

  return (
    <div class="page">
      <h1>Definições</h1>
      <div class="card">
        <h2>Treino</h2>
        <Num label="Cartões novos por dia" value={s.newPerDay} min={0} onChange={(n) => set({ newPerDay: n })} />
        <Num label="Retenção desejada (FSRS)" value={s.desiredRetention} step={0.01} min={0.7} max={0.99} onChange={(n) => set({ desiredRetention: Math.min(0.99, Math.max(0.7, n)) })} />
        <Num label="Pausa dos lances automáticos (ms)" value={s.autoplayDelayMs} step={50} min={0} onChange={(n) => set({ autoplayDelayMs: n })} />
        <label class="field">
          <span>Escolha dos lances do adversário</span>
          <select value={s.opponentWeighting} onChange={(e) => set({ opponentWeighting: (e.target as HTMLSelectElement).value as Settings['opponentWeighting'] })}>
            <option value="explorer">As tuas partidas do Chess.com, senão Explorer (cache offline)</option>
            <option value="pgn">Pesos do PGN</option>
          </select>
        </label>
        <label class="check"><input type="checkbox" checked={s.blindMode} onChange={(e) => set({ blindMode: (e.target as HTMLInputElement).checked })} /> Modo cego (sem destaque da última jogada)</label>
      </div>

      <div class="card">
        <h2>Explorer do Lichess</h2>
        <span>Faixas de rating</span>
        <div class="chips">
          {RATING_BUCKETS.map((b) => (
            <button key={b} class={s.ratings.includes(b) ? 'chip on' : 'chip'} onClick={() => { const r = toggle(s.ratings, b).sort((x, y) => x - y); if (r.length) set({ ratings: r }); }}>{b}</button>
          ))}
        </div>
        <div class="row">
          <input type="number" placeholder="Rating Chess.com" value={ccRating} onInput={(e) => setCcRating((e.target as HTMLInputElement).value)} />
          <button disabled={!Number(ccRating)} onClick={() => set({ ratings: bucketsForChessCom(Number(ccRating)) })}>Sugerir faixas</button>
        </div>
        <small class="muted">Chess.com ≈ Lichess − 200 a 300. A sugestão soma ~250.</small>
        <span>Ritmos</span>
        <div class="chips">
          {SPEEDS.map((sp) => (
            <button key={sp} class={s.speeds.includes(sp) ? 'chip on' : 'chip'} onClick={() => { const r = toggle(s.speeds, sp); if (r.length) set({ speeds: r }); }}>{sp}</button>
          ))}
        </div>
        <Num label="Lance prático: margem máx. (cp)" value={s.practicalMaxLossCp} min={0} onChange={(n) => set({ practicalMaxLossCp: n })} />
        <Num label="Lance prático: mínimo de partidas" value={s.practicalMinGames} min={0} onChange={(n) => set({ practicalMinGames: n })} />
        <Num label="Erro comum: perda mínima (cp)" value={s.punishMinLossCp} min={0} onChange={(n) => set({ punishMinLossCp: n })} />
        <Num label="Erro comum: frequência mínima (%)" value={Math.round(s.punishMinShare * 100)} min={0} max={100} onChange={(n) => set({ punishMinShare: n / 100 })} />
        <label class="field">
          <span>Token pessoal do Lichess (opcional)</span>
          <input type="password" value={s.lichessToken} placeholder="lip_…" onChange={(e) => set({ lichessToken: (e.target as HTMLInputElement).value.trim() })} />
          <small class="muted">Só necessário se o Explorer responder 401. Cria-o em lichess.org/account/oauth/token (sem permissões). Fica só neste dispositivo.</small>
        </label>
      </div>

      <div class="card">
        <h2>Backup</h2>
        <p class="muted small">Repertório, histórico de treino, partidas e definições (JSON).</p>
        <div class="row-btns">
          <button onClick={doExport}>Exportar backup</button>
          <label class="btn">Importar backup<input type="file" accept="application/json,.json" hidden onChange={(e) => doImport((e.target as HTMLInputElement).files?.[0])} /></label>
        </div>
      </div>
      <p class="muted small">Dados guardados localmente (IndexedDB). Sem servidor.</p>
    </div>
  );
}
