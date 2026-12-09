import { useApp } from '../app';
import { SkillSheet } from '../components/SkillSheet';
import { TrainingStats } from '../components/StatCards';
import { ProSection, usePlan } from '../components/Pro';
import { SyncSection } from '../components/Sync';
import { exportBackup, importBackup } from '../lib/backup';
import { dropEngineCaches } from '../lib/engine';
import { revokeLichessToken, startLichessLogin } from '../lib/oauth';
import { resolveLang, t } from '../lib/i18n';
import type { Settings } from '../lib/types';

const SPEEDS = [[150, 'profile.speed.fast'], [350, 'profile.speed.normal'], [700, 'profile.speed.slow']] as const;
const LANGUAGES: [Settings['language'], string][] = [['auto', ''], ['pt', 'Português'], ['en', 'English']];

export function ProfileView() {
  const { settings: s, setSettings, go, toast, diagnose } = useApp();
  const set = (p: Partial<Settings>) => setSettings({ ...s, ...p });
  const plan = usePlan();
  const pt = resolveLang(s.language) === 'pt';

  async function doExport() {
    const url = URL.createObjectURL(new Blob([await exportBackup()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `improveyourchess-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function doImport(f: File | undefined) {
    if (!f || !confirm(t('profile.restoreConfirm'))) return;
    try {
      await importBackup(await f.text());
      toast(t('profile.restored'));
      setTimeout(() => location.reload(), 800);
    } catch (e) {
      toast(t('app.error', { msg: (e as Error).message }));
    }
  }

  async function analyseNow() {
    const r = await diagnose();
    if (!r) toast(t('profile.analyseBusy'));
    else if (!r.games) toast(plan?.kind === 'free' ? t('pro.lock.analysis') : t('profile.nothingToAnalyse'));
  }

  async function deleteEngines() {
    if (!confirm(t('profile.deleteEnginesConfirm'))) return;
    await dropEngineCaches(false);
    toast(t('profile.enginesDeleted'));
  }

  return (
    <div class="page">
      <h1 class="page-title">{t('profile.title')}</h1>
      <SkillSheet />

      <h2 class="section-title">{t('profile.yourTraining')}</h2>
      <TrainingStats />

      <h2 class="section-title">{t('profile.accounts')}</h2>
      <div class="card list">
        <div class="item">
          <div><b>Lichess</b><div class="muted small">{s.lichessToken ? t('profile.lichessOn') : t('profile.lichessOff')}</div></div>
          {s.lichessToken
            ? <button class="small-btn ghost" onClick={() => { if (!confirm(t('profile.disconnectConfirm'))) return; revokeLichessToken(s.lichessToken); set({ lichessToken: '' }); }}>{t('profile.disconnect')}</button>
            : <button class="small-btn" onClick={startLichessLogin}>{t('profile.signIn')}</button>}
        </div>
        <div class="item" onClick={() => go({ name: 'games' })}>
          <div><b>{t('profile.games')}</b><div class="muted small">{[s.chesscomUsername && `Chess.com: ${s.chesscomUsername}`, s.lichessUsername && `Lichess: ${s.lichessUsername}`].filter(Boolean).join(' · ') || t('profile.noAccount')}</div></div>
          <span class="chev">›</span>
        </div>
      </div>

      <h2 class="section-title">{t('profile.training')}</h2>
      <div class="card list">
        <div class="item">
          <div><b>{t('profile.newPerDay')}</b><div class="muted small">{t('profile.newPerDayHint')}</div></div>
          <div class="stepper">
            <button onClick={() => set({ newPerDay: Math.max(1, s.newPerDay - 2) })}>−</button>
            <b>{s.newPerDay}</b>
            <button onClick={() => set({ newPerDay: s.newPerDay + 2 })}>+</button>
          </div>
        </div>
        <div class="item">
          <div><b>{t('profile.opponentSpeed')}</b></div>
          <select class="compact" aria-label={t('profile.opponentSpeed')} value={String(SPEEDS.find(([ms]) => ms >= s.autoplayDelayMs)?.[0] ?? 350)} onChange={(e) => set({ autoplayDelayMs: Number((e.target as HTMLSelectElement).value) })}>
            {SPEEDS.map(([ms, l]) => <option key={ms} value={ms}>{t(l)}</option>)}
          </select>
        </div>
        <label class="item">
          <div><b>{t('profile.blindMode')}</b><div class="muted small">{t('profile.blindModeHint')}</div></div>
          <input type="checkbox" class="switch" checked={s.blindMode} onChange={(e) => set({ blindMode: (e.target as HTMLInputElement).checked })} />
        </label>
        <div class="item">
          <div><b>{t('profile.language')}</b></div>
          <select class="compact" aria-label={t('profile.language')} value={s.language} onChange={(e) => set({ language: (e.target as HTMLSelectElement).value as Settings['language'] })}>
            {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l || t('profile.language.auto')}</option>)}
          </select>
        </div>
      </div>

      <h2 class="section-title">{t('profile.data')}</h2>
      <div class="card list">
        <SyncSection />
        <div class="item" onClick={doExport}><b>{t('profile.export')}</b><span class="chev">›</span></div>
        <label class="item"><b>{t('profile.restore')}</b><span class="chev">›</span><input type="file" accept="application/json,.json" hidden onChange={(e) => doImport((e.target as HTMLInputElement).files?.[0])} /></label>
      </div>

      <ProSection />

      <h2 class="section-title">{t('profile.advanced')}</h2>
      <div class="card list">
        <div class="item" onClick={() => go({ name: 'params' })}><div><b>{t('profile.params')}</b><div class="muted small">{t('profile.paramsHint')}</div></div><span class="chev">›</span></div>
        <div class="item">
          <div><b>{t('profile.mistakesPerDay')}</b><div class="muted small">{t('profile.mistakesPerDayHint')}</div></div>
          <div class="stepper">
            <button onClick={() => set({ mistakesPerDay: Math.max(1, s.mistakesPerDay - 1) })}>−</button>
            <b>{s.mistakesPerDay}</b>
            <button onClick={() => set({ mistakesPerDay: s.mistakesPerDay + 1 })}>+</button>
          </div>
        </div>
        <div class="item" onClick={analyseNow}><div><b>{t('profile.analyseNow')}</b><div class="muted small">{t('profile.analyseNowHint')}</div></div><span class="chev">›</span></div>
        <div class="item" onClick={deleteEngines}><div><b>{t('profile.deleteEngines')}</b><div class="muted small">{t('profile.deleteEnginesHint')}</div></div><span class="chev">›</span></div>
        <a class="item" href="licenses.txt" target="_blank" rel="noopener"><div><b>{t('profile.licenses')}</b><div class="muted small">{t('profile.licensesHint')}</div></div><span class="chev">›</span></a>
      </div>
      <p class="muted small center">{t('profile.localOnly')}</p>
      <p class="muted small center legal-links">
        <a href={pt ? 'pt/privacidade/' : 'en/privacy/'} target="_blank" rel="noopener">{t('legal.privacy')}</a>
        {' · '}
        <a href={pt ? 'pt/termos/' : 'en/terms/'} target="_blank" rel="noopener">{t('legal.terms')}</a>
      </p>
    </div>
  );
}
