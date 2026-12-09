import { t } from '../lib/i18n';
import { startLichessLogin } from '../lib/oauth';

/** Onde uma coisa precisa do Lichess: diz porquê, em linguagem simples, e deixa entrar ali mesmo. */
export function LichessNeeded({ text }: { text: string }) {
  return (
    <div class="card lichess-needed">
      <p>{text}</p>
      <button class="cta" onClick={startLichessLogin}>{t('onboarding.signIn')}</button>
    </div>
  );
}
