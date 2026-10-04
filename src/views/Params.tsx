import { useState } from 'preact/hooks';
import { TopBar, useApp } from '../app';
import { t } from '../lib/i18n';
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
      <TopBar title={t('params.title')} />
      <div class="card">
        <h2>{t('params.explorer')}</h2>
        <span class="label">{t('params.ratings')}</span>
        <div class="chips">
          {RATING_BUCKETS.map((b) => (
            <button key={b} class={s.ratings.includes(b) ? 'chip on' : 'chip'} onClick={() => { const r = toggle(s.ratings, b).sort((x, y) => x - y); if (r.length) set({ ratings: r }); }}>{b}</button>
          ))}
        </div>
        <div class="row">
          <input type="number" placeholder={t('params.ccRating')} value={ccRating} onInput={(e) => setCcRating((e.target as HTMLInputElement).value)} />
          <button disabled={!Number(ccRating)} onClick={() => set({ ratings: bucketsForChessCom(Number(ccRating)) })}>{t('params.suggest')}</button>
        </div>
        <span class="label">{t('params.speeds')}</span>
        <div class="chips">
          {SPEEDS.map((sp) => (
            <button key={sp} class={s.speeds.includes(sp) ? 'chip on' : 'chip'} onClick={() => { const r = toggle(s.speeds, sp); if (r.length) set({ speeds: r }); }}>{sp}</button>
          ))}
        </div>
        <label class="field">
          <span>{t('params.token')}</span>
          <input type="password" value={s.lichessToken} placeholder="lip_…" onChange={(e) => set({ lichessToken: (e.target as HTMLInputElement).value.trim() })} />
          <small class="muted">{t('params.tokenHint')}</small>
        </label>
      </div>

      <div class="card">
        <h2>{t('params.moveExplorer')}</h2>
        <Num label={t('params.practicalMaxLoss')} value={s.practicalMaxLossCp} min={0} onChange={(n) => set({ practicalMaxLossCp: n })} />
        <Num label={t('params.practicalMinGames')} value={s.practicalMinGames} min={0} onChange={(n) => set({ practicalMinGames: n })} />
        <Num label={t('params.punishMinLoss')} value={s.punishMinLossCp} min={0} onChange={(n) => set({ punishMinLossCp: n })} />
        <Num label={t('params.punishMinShare')} value={Math.round(s.punishMinShare * 100)} min={0} max={100} onChange={(n) => set({ punishMinShare: n / 100 })} />
      </div>

      <div class="card">
        <h2>{t('params.training')}</h2>
        <label class="field">
          <span>{t('params.oppMoves')}</span>
          <select value={s.opponentWeighting} onChange={(e) => set({ opponentWeighting: (e.target as HTMLSelectElement).value as Settings['opponentWeighting'] })}>
            <option value="explorer">{t('params.weightExplorer')}</option>
            <option value="pgn">{t('params.weightPgn')}</option>
          </select>
        </label>
        <Num label={t('params.retention')} value={s.desiredRetention} step={0.01} min={0.7} max={0.99} onChange={(n) => set({ desiredRetention: Math.min(0.99, Math.max(0.7, n)) })} />
      </div>
    </div>
  );
}
