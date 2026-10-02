import { useState } from 'preact/hooks';
import { TopBar, useApp } from '../app';
import { bucketsForChessCom, RATING_BUCKETS, SPEEDS } from '../lib/lichess';
import type { Settings } from '../lib/types';

function Num({ label, value, onChange, step = 1, min, max }: { label: string; value: number; onChange: (n: number) => void; step?: number; min?: number; max?: number }) {
  return (
    <label class="field">
      <span>{label}</span>
      <input type="number" value={value} step={step} min={min} max={max} onChange={(e) => { const n = Number((e.target as HTMLInputElement).value); if (!Number.isNaN(n)) onChange(n); }} />
    </label>
  );
}

/** Parâmetros avançados: base de dados do Lichess, critérios de "lance prático"/"erro comum", FSRS. */
export function ParamsView() {
  const { settings: s, setSettings } = useApp();
  const [ccRating, setCcRating] = useState('');
  const set = (p: Partial<Settings>) => setSettings({ ...s, ...p });
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  return (
    <div class="page">
      <TopBar title="Parâmetros avançados" />
      <div class="card">
        <h2>Explorer do Lichess</h2>
        <span class="label">Faixas de rating</span>
        <div class="chips">
          {RATING_BUCKETS.map((b) => (
            <button key={b} class={s.ratings.includes(b) ? 'chip on' : 'chip'} onClick={() => { const r = toggle(s.ratings, b).sort((x, y) => x - y); if (r.length) set({ ratings: r }); }}>{b}</button>
          ))}
        </div>
        <div class="row">
          <input type="number" placeholder="O teu rating no Chess.com" value={ccRating} onInput={(e) => setCcRating((e.target as HTMLInputElement).value)} />
          <button disabled={!Number(ccRating)} onClick={() => set({ ratings: bucketsForChessCom(Number(ccRating)) })}>Sugerir</button>
        </div>
        <span class="label">Ritmos</span>
        <div class="chips">
          {SPEEDS.map((sp) => (
            <button key={sp} class={s.speeds.includes(sp) ? 'chip on' : 'chip'} onClick={() => { const r = toggle(s.speeds, sp); if (r.length) set({ speeds: r }); }}>{sp}</button>
          ))}
        </div>
        <label class="field">
          <span>Token pessoal do Lichess</span>
          <input type="password" value={s.lichessToken} placeholder="lip_…" onChange={(e) => set({ lichessToken: (e.target as HTMLInputElement).value.trim() })} />
          <small class="muted">Alternativa ao "Entrar com Lichess": cria-o em lichess.org/account/oauth/token (sem permissões). Fica só neste dispositivo.</small>
        </label>
      </div>

      <div class="card">
        <h2>Explorador de lances</h2>
        <Num label="Lance prático: margem máx. (cp)" value={s.practicalMaxLossCp} min={0} onChange={(n) => set({ practicalMaxLossCp: n })} />
        <Num label="Lance prático: mínimo de partidas" value={s.practicalMinGames} min={0} onChange={(n) => set({ practicalMinGames: n })} />
        <Num label="Erro comum: perda mínima (cp)" value={s.punishMinLossCp} min={0} onChange={(n) => set({ punishMinLossCp: n })} />
        <Num label="Erro comum: frequência mínima (%)" value={Math.round(s.punishMinShare * 100)} min={0} max={100} onChange={(n) => set({ punishMinShare: n / 100 })} />
      </div>

      <div class="card">
        <h2>Treino</h2>
        <label class="field">
          <span>Lances do adversário</span>
          <select value={s.opponentWeighting} onChange={(e) => set({ opponentWeighting: (e.target as HTMLSelectElement).value as Settings['opponentWeighting'] })}>
            <option value="explorer">As tuas partidas do Chess.com, senão Explorer</option>
            <option value="pgn">Pesos do PGN</option>
          </select>
        </label>
        <Num label="Retenção desejada (FSRS)" value={s.desiredRetention} step={0.01} min={0.7} max={0.99} onChange={(n) => set({ desiredRetention: Math.min(0.99, Math.max(0.7, n)) })} />
      </div>
    </div>
  );
}
