import { useEffect, useRef, useState } from 'preact/hooks';
import { useApp } from '../app';
import { db } from '../lib/db';
import { date, t } from '../lib/i18n';
import { analysisLocked, checkLicence, checkoutUrl, currentPlan, KEY_RE, LicenceServerError, onPlanChange, paywallOn, planChanged, portalUrl, requestProFocus, takeProFocus, type Plan } from '../lib/licence';

const OFF: Plan = { kind: 'off' };

/** O plano atual; undefined enquanto carrega (só com o paywall ligado: desligado é logo `off`). */
export function usePlan(): Plan | undefined {
  const { settings } = useApp();
  const [plan, setPlan] = useState<Plan | undefined>(() => (paywallOn() ? undefined : OFF));
  useEffect(() => {
    if (!paywallOn()) return;
    let open = true;
    const load = () => currentPlan().then((p) => open && setPlan(p));
    load();
    const off = onPlanChange(load);
    return () => { open = false; off(); };
  }, [settings.licenceKey]);
  return plan;
}

/** Onde uma coisa é Pro: uma frase honesta e o caminho para o Perfil → Plano. Nada de pop-ups. */
export function ProNote({ text }: { text: string }) {
  const { tab, route } = useApp();
  // já no Perfil (p. ex. na sincronização): o ecrã não volta a abrir, por isso vai direto à secção
  const see = () => {
    if (route.name === 'profile') document.getElementById('pro')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    else { requestProFocus(); tab({ name: 'profile' }); }
  };
  return (
    <div class="note pro-note">
      <p>{text}</p>
      <button class="small-btn" onClick={see}>{t('pro.see')}</button>
    </div>
  );
}

/** No Hoje: a tua última partida não foi analisada porque o plano grátis já usou as 20 partidas. Dito, nunca em silêncio. */
export function AnalysisLockedNote() {
  const { dataVersion } = useApp();
  const plan = usePlan();
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    if (plan?.kind !== 'free') { setLocked(false); return; }
    let open = true;
    db().then((d) => d.getAll('games')).then((g) => open && setLocked(analysisLocked(g, false)));
    return () => { open = false; };
  }, [plan?.kind, dataVersion]);
  return locked ? <div class="pro-today"><ProNote text={t('pro.lock.newGames')} /></div> : null;
}

function status(p: Plan): [string, string] {
  switch (p.kind) {
    case 'trial': return p.started ? [t('pro.trial', { n: p.daysLeft }), t('pro.trialHint')] : [t('pro.trialNotStarted'), t('pro.trialNotStartedHint')];
    case 'pro': return [t('pro.active'), t('pro.activeHint', { date: date(p.until, { day: 'numeric', month: 'long', year: 'numeric' }) })];
    case 'free': return [t('pro.free'), p.key === 'lapsed' ? t('pro.lapsedHint') : p.key === 'unconfirmed' ? t('pro.unconfirmedHint') : t('pro.freeHint')];
    default: return ['', ''];
  }
}

/** Perfil → Plano: estado, assinar (checkout externo), colar a chave, gerir a subscrição. Só com o paywall ligado. */
export function ProSection() {
  const { settings: s, setSettings, toast } = useApp();
  const plan = usePlan();
  const [key, setKey] = useState(s.licenceKey);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (plan && takeProFocus()) ref.current?.scrollIntoView({ block: 'start' }); }, [!!plan]);
  if (!plan || plan.kind === 'off') return null;

  async function activate() {
    const k = key.trim();
    if (!KEY_RE.test(k)) { toast(t('pro.badKey')); return; }
    setBusy(true);
    try {
      await setSettings({ ...s, licenceKey: k });
      const r = await checkLicence(k);
      toast(r.pro ? t('pro.activated') : t('pro.notActive'));
    } catch (e) {
      toast(e instanceof LicenceServerError ? t('pro.offline', { msg: e.message }) : t('app.error', { msg: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm(t('pro.removeKeyConfirm'))) return;
    setKey('');
    await setSettings({ ...s, licenceKey: '' });
    planChanged();
  }

  const [title, hint] = status(plan);
  const portal = portalUrl();
  return (
    <>
      <h2 class="section-title" id="pro" ref={ref}>{t('pro.title')}</h2>
      <div class="card list">
        <div class="item"><div><b>{title}</b><div class="muted small">{hint}</div></div></div>
        {plan.kind !== 'pro' && (
          <>
            <p class="muted small pro-what">{t('pro.whatIs')}</p>
            <a class="item" href={checkoutUrl()} target="_blank" rel="noopener"><div><b>{t('pro.buy')}</b><div class="muted small">{t('pro.buyHint')}</div></div><span class="chev">›</span></a>
          </>
        )}
        <div class="sync-panel">
          <b>{t('pro.keyLabel')}</b>
          <div class="row">
            <input aria-label={t('pro.keyLabel')} placeholder={t('pro.keyPlaceholder')} value={key} autocomplete="off" autocapitalize="characters" spellcheck={false} onInput={(e) => setKey((e.target as HTMLInputElement).value)} />
            <button class="small-btn" disabled={!key.trim() || busy} onClick={activate}>{t('pro.activate')}</button>
          </div>
          <p class="muted small">{t('pro.keyHint')}</p>
          {s.licenceKey && <button class="text-btn" onClick={remove}>{t('pro.removeKey')}</button>}
        </div>
        {portal && <a class="item" href={portal} target="_blank" rel="noopener"><div><b>{t('pro.manage')}</b><div class="muted small">{t('pro.manageHint')}</div></div><span class="chev">›</span></a>}
      </div>
    </>
  );
}
