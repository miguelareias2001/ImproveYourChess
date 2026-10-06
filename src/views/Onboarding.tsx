import { useState } from 'preact/hooks';
import { useApp } from '../app';
import { FullscreenButton } from '../components/FullscreenButton';
import { SyncJoin } from '../components/Sync';
import { hasAccount, lichessLookup } from '../lib/autorep';
import { lockedSync } from '../lib/autosync';
import { t } from '../lib/i18n';
import { checkLichessToken, startLichessLogin } from '../lib/oauth';

/** Entrada imediata na expedição, ou ligação às partidas/repertórios existentes. */
export function OnboardingView() {
  const { settings, setSettings, runJob, go, toast } = useApp();
  const [step, setStep] = useState<'welcome' | 'lichess' | 'source' | 'device'>(settings.lichessToken ? 'source' : 'welcome');
  const [cc, setCc] = useState(settings.chesscomUsername);
  const [li, setLi] = useState(settings.lichessUsername);
  const accounts = { ...settings, chesscomUsername: cc.trim(), lichessUsername: li.trim() };
  const [token, setToken] = useState('');
  const [manual, setManual] = useState(false);

  async function fromGames() {
    if (!hasAccount(accounts)) return;
    try {
      await checkLichessToken(settings.lichessToken);
    } catch {
      await setSettings({ ...settings, lichessToken: '' });
      setStep('lichess');
      toast(t('onboarding.expired'));
      return;
    }
    const s = { ...accounts, onboarded: true };
    // o trinco da sincronização fica com a montagem antes de `onboarded` ligar a sincronização automática
    runJob(t('games.building'), async (p) => {
      const r = await lockedSync(s, lichessLookup(s), p);
      return r ? t('games.built', { games: r.fetched, reps: r.repertoires }) : t('games.busy');
    });
    await setSettings(s);
  }

  async function fromCatalog() {
    await setSettings({ ...settings, onboarded: true });
    go({ name: 'add' });
  }

  return (
    <div class="onboard">
      <div class="fs-corner"><FullscreenButton /></div>
      {step === 'welcome' && (
        <div class="ob-step">
          <div class="ob-logo">♞</div>
          <h1>{t('nemesis.name')}</h1>
          <p>{t('nemesis.welcome')}</p>
          <p>{t('nemesis.chapterHelp')}</p>
          <p>{t('nemesis.forecastGuide')}</p>
          <button class="cta big" onClick={async () => { await setSettings({ ...settings, onboarded: true }); go({ name: 'expedition' }); }}>{t('nemesis.onboarding')}</button>
          <button class="ghost big" onClick={() => setStep('lichess')}>{t('onboarding.signIn')}</button>
          <button class="text-btn" onClick={() => setStep('device')}>{t('onboarding.otherDevice')}</button>
        </div>
      )}

      {step === 'device' && (
        <div class="ob-step">
          <div class="ob-logo">⇄</div>
          <h1>{t('onboarding.otherDeviceTitle')}</h1>
          <p class="muted">{t('onboarding.otherDeviceText')}</p>
          <SyncJoin />
          <button class="text-btn" onClick={() => setStep('welcome')}>{t('app.back')}</button>
        </div>
      )}

      {step === 'lichess' && (
        <div class="ob-step">
          <div class="ob-logo">♘</div>
          <h1>{t('onboarding.lichessTitle')}</h1>
          <p class="muted">{t('onboarding.lichessText')}</p>
          <button class="cta big" onClick={startLichessLogin}>{t('onboarding.signIn')}</button>
          {!manual ? (
            <button class="text-btn" onClick={() => setManual(true)}>{t('onboarding.pasteToken')}</button>
          ) : (
            <div class="row">
              <input type="password" placeholder="lip_…" value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value.trim())} />
              <button disabled={!token} onClick={async () => { await setSettings({ ...settings, lichessToken: token }); setStep('source'); }}>OK</button>
            </div>
          )}
          <p class="muted small">{t('onboarding.noAccount')}</p>
        </div>
      )}

      {step === 'source' && (
        <div class="ob-step">
          <div class="ob-logo">♟</div>
          <h1>{t('onboarding.sourceTitle')}</h1>
          <p class="muted">{t('onboarding.sourceText')}</p>
          <input placeholder={t('games.ccUser')} value={cc} onInput={(e) => setCc((e.target as HTMLInputElement).value)} />
          <input placeholder={t('games.liUser')} value={li} onInput={(e) => setLi((e.target as HTMLInputElement).value)} />
          <button class="cta big" disabled={!hasAccount(accounts)} onClick={fromGames}>{t('onboarding.build')}</button>
          <button class="ghost big" onClick={fromCatalog}>{t('onboarding.catalog')}</button>
        </div>
      )}
    </div>
  );
}
