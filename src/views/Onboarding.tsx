import { useState } from 'preact/hooks';
import { useApp } from '../app';
import { FullscreenButton } from '../components/FullscreenButton';
import { hasAccount, lichessLookup } from '../lib/autorep';
import { lockedSync } from '../lib/autosync';
import { checkLichessToken, startLichessLogin } from '../lib/oauth';

/** Primeira utilização: Lichess (base de dados) → de onde vem o repertório (partidas do Chess.com/Lichess ou catálogo). */
export function OnboardingView() {
  const { settings, setSettings, runJob, go, toast } = useApp();
  const [step, setStep] = useState<'welcome' | 'lichess' | 'source'>(settings.lichessToken ? 'source' : 'welcome');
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
      toast('A ligação ao Lichess expirou — entra outra vez.');
      return;
    }
    const s = { ...accounts, onboarded: true };
    // o trinco da sincronização fica com a montagem antes de `onboarded` ligar a sincronização automática
    runJob('A montar o teu repertório', async (p) => {
      const r = await lockedSync(s, lichessLookup(s), p);
      return r ? `${r.fetched} partidas lidas: ${r.repertoires} aberturas no teu repertório ✓` : 'As partidas já estão a ser atualizadas — tenta daqui a pouco.';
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
          <h1>Aprende as tuas aberturas</h1>
          <ul class="ob-points">
            <li><b>Repertório feito para ti</b><span>A partir das tuas partidas no Chess.com ou no Lichess, ou escolhe aberturas populares.</span></li>
            <li><b>Linhas curtas</b><span>Primeiro segues as setas, depois jogas de memória.</span></li>
            <li><b>Revisão inteligente</b><span>Só voltas às posições que estás a esquecer.</span></li>
          </ul>
          <button class="cta big" onClick={() => setStep('lichess')}>Começar</button>
        </div>
      )}

      {step === 'lichess' && (
        <div class="ob-step">
          <div class="ob-logo">♘</div>
          <h1>Liga o Lichess</h1>
          <p class="muted">A app usa a base de dados do Lichess (milhões de partidas) para escolher os melhores lances e as respostas mais comuns dos adversários. É grátis; só pedimos acesso público — nada é publicado na tua conta.</p>
          <button class="cta big" onClick={startLichessLogin}>Entrar com Lichess</button>
          {!manual ? (
            <button class="text-btn" onClick={() => setManual(true)}>Prefiro colar um token pessoal</button>
          ) : (
            <div class="row">
              <input type="password" placeholder="lip_…" value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value.trim())} />
              <button disabled={!token} onClick={async () => { await setSettings({ ...settings, lichessToken: token }); setStep('source'); }}>OK</button>
            </div>
          )}
          <p class="muted small">Não tens conta? Cria uma grátis em lichess.org — demora 1 minuto.</p>
        </div>
      )}

      {step === 'source' && (
        <div class="ob-step">
          <div class="ob-logo">♟</div>
          <h1>Onde jogas?</h1>
          <p class="muted">Lemos as tuas partidas públicas e montamos um repertório para cada abertura que jogas. Preenche uma conta ou as duas.</p>
          <input placeholder="Utilizador do Chess.com" value={cc} onInput={(e) => setCc((e.target as HTMLInputElement).value)} />
          <input placeholder="Utilizador do Lichess" value={li} onInput={(e) => setLi((e.target as HTMLInputElement).value)} />
          <button class="cta big" disabled={!hasAccount(accounts)} onClick={fromGames}>Montar o meu repertório</button>
          <button class="ghost big" onClick={fromCatalog}>Não jogo online — escolher aberturas</button>
        </div>
      )}
    </div>
  );
}
