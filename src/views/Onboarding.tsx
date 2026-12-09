import { useState } from 'preact/hooks';
import { useApp } from '../app';
import { FullscreenButton } from '../components/FullscreenButton';
import { SyncJoin } from '../components/Sync';
import { hasAccount } from '../lib/autorep';
import { t } from '../lib/i18n';
import { checkLichessToken, startLichessLogin } from '../lib/oauth';
import { importGames } from './Games';

/**
 * Primeira utilização: Lichess (base de dados, opcional) → contas do Chess.com/Lichess ou catálogo.
 * Sem Lichess importa e analisa as partidas (os exercícios dos teus erros); os repertórios ficam para quando o ligares.
 */
export function OnboardingView() {
  const { settings, setSettings, runJob, go, toast, diagnose } = useApp();
  const [step, setStep] = useState<'welcome' | 'lichess' | 'source' | 'device'>(settings.lichessToken ? 'source' : 'welcome');
  const [cc, setCc] = useState(settings.chesscomUsername);
  const [li, setLi] = useState(settings.lichessUsername);
  const accounts = { ...settings, chesscomUsername: cc.trim(), lichessUsername: li.trim() };
  const [token, setToken] = useState('');
  const [manual, setManual] = useState(false);

  async function fromGames() {
    if (!hasAccount(accounts)) return;
    if (settings.lichessToken) {
      try {
        await checkLichessToken(settings.lichessToken);
      } catch {
        await setSettings({ ...settings, lichessToken: '' });
        setStep('lichess');
        toast(t('onboarding.expired'));
        return;
      }
    }
    const s = { ...accounts, onboarded: true };
    // o trinco da sincronização fica com a importação antes de `onboarded` ligar a sincronização automática
    const done = importGames(s, runJob, diagnose).then(() => diagnose()); // a análise que corre ao ligar ainda não tinha partidas
    await setSettings(s);
    await done;
  }

  /** Um token colado à mão verifica-se já: senão só falhava no fim, como "a ligação expirou". */
  async function useToken() {
    try {
      await checkLichessToken(token);
    } catch {
      toast(t('onboarding.badToken'));
      return;
    }
    await setSettings({ ...settings, lichessToken: token });
    setStep('source');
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
          <h1>{t('onboarding.title')}</h1>
          <ul class="ob-points">
            <li><b>{t('onboarding.p1')}</b><span>{t('onboarding.p1Text')}</span></li>
            <li><b>{t('onboarding.p2')}</b><span>{t('onboarding.p2Text')}</span></li>
            <li><b>{t('onboarding.p3')}</b><span>{t('onboarding.p3Text')}</span></li>
          </ul>
          <button class="cta big" onClick={() => setStep('lichess')}>{t('onboarding.start')}</button>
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
          <button class="ghost big" onClick={() => setStep('source')}>{t('onboarding.skipLichess')}</button>
          <p class="muted small">{t('onboarding.skipHint')}</p>
          {!manual ? (
            <button class="text-btn" onClick={() => setManual(true)}>{t('onboarding.pasteToken')}</button>
          ) : (
            <div class="row">
              <input type="password" placeholder="lip_…" aria-label={t('onboarding.tokenLabel')} value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value.trim())} />
              <button disabled={!token} onClick={useToken}>OK</button>
            </div>
          )}
          <button class="text-btn" onClick={() => setStep('welcome')}>{t('app.back')}</button>
        </div>
      )}

      {step === 'source' && (
        <div class="ob-step">
          <div class="ob-logo">♟</div>
          <h1>{t('onboarding.sourceTitle')}</h1>
          <p class="muted">{t(settings.lichessToken ? 'onboarding.sourceText' : 'onboarding.sourceTextNoLichess')}</p>
          <input placeholder={t('games.ccUser')} value={cc} onInput={(e) => setCc((e.target as HTMLInputElement).value)} />
          <input placeholder={t('games.liUser')} value={li} onInput={(e) => setLi((e.target as HTMLInputElement).value)} />
          <button class="cta big" disabled={!hasAccount(accounts)} onClick={fromGames}>{t(settings.lichessToken ? 'onboarding.build' : 'onboarding.importGames')}</button>
          <button class="ghost big" onClick={fromCatalog}>{t('onboarding.catalog')}</button>
          <button class="text-btn" onClick={() => setStep('lichess')}>{t('app.back')}</button>
        </div>
      )}
    </div>
  );
}
