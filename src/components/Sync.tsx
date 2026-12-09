import { useEffect, useState } from 'preact/hooks';
import { renderSVG } from 'uqr';
import { useApp } from '../app';
import { getSettings } from '../lib/db';
import { formatSyncCode, getSyncState, joinSync, leaveSync, newSyncCode, parseSyncCode, syncLink, cloudSync, deleteSyncData } from '../lib/cloudsync';
import { syncUploadAllowed } from '../lib/licence';
import { ProNote, usePlan } from './Pro';
import { locale, t } from '../lib/i18n';

/** Campo para ligar este aparelho com o código (ou o link) de outro. Recarrega a app com os dados juntos. */
export function SyncJoin() {
  const { toast } = useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  async function join() {
    const code = parseSyncCode(text);
    if (!code) { toast(t('sync.badCode')); return; }
    setBusy(true);
    try {
      await joinSync(code);
      toast(t('sync.done'));
      setTimeout(() => location.reload(), 800);
    } catch (e) {
      await leaveSync();
      toast(t('app.error', { msg: (e as Error).message }));
      setBusy(false);
    }
  }

  return (
    <div class="row">
      <input placeholder={t('sync.codePlaceholder')} value={text} autocapitalize="characters" onInput={(e) => setText((e.target as HTMLInputElement).value)} />
      <button class="small-btn" disabled={!text.trim() || busy} onClick={join}>{t('sync.join')}</button>
    </div>
  );
}

/** Perfil → Sincronizar aparelhos: criar o código, mostrá-lo (QR) aos outros aparelhos, sincronizar agora, desligar. */
export function SyncSection() {
  const { toast, setSettings, bump } = useApp();
  const [state, setState] = useState<{ code: string; at?: number } | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const plan = usePlan();
  const reload = () => getSyncState().then(setState);
  useEffect(() => { reload(); }, []);
  if (state === undefined) return null;
  // com o paywall ligado e sem Pro: este aparelho só recebe (o servidor só aceita envios com uma chave Pro)
  const readOnly = !!plan && !syncUploadAllowed(plan) && <div class="sync-panel"><ProNote text={t('pro.lock.sync')} /></div>;

  async function run(fn: () => Promise<number | null>) {
    setBusy(true);
    try {
      if (await fn()) { await setSettings(await getSettings()); bump(); }
      toast(t('sync.done'));
    } catch (e) {
      toast(t('app.error', { msg: (e as Error).message }));
    } finally {
      setBusy(false);
      reload();
    }
  }

  async function create() {
    await run(() => joinSync(newSyncCode()));
    setOpen(true);
  }

  async function erase() {
    if (!confirm(t('sync.deleteConfirm'))) return;
    setBusy(true);
    try {
      await deleteSyncData();
      toast(t('sync.deleted'));
      setOpen(false);
    } catch (e) {
      toast(t('app.error', { msg: (e as Error).message }));
    } finally {
      setBusy(false);
      reload();
    }
  }

  async function leave() {
    if (!confirm(t('sync.leaveConfirm'))) return;
    await leaveSync();
    setOpen(false);
    reload();
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      toast(t('sync.copied'));
    } catch {
      prompt(t('sync.copy'), link);
    }
  }

  if (!state) {
    return (
      <>
        <div class="item" onClick={() => setOpen(!open)}>
          <div><b>{t('sync.title')}</b><div class="muted small">{t('sync.offHint')}</div></div>
          <span class="chev">{open ? '⌄' : '›'}</span>
        </div>
        {open && readOnly}
        {open && (
          <div class="sync-panel">
            {!readOnly && <button class="small-btn" disabled={busy} onClick={create}>{t('sync.create')}</button>}
            <p class="muted small">{t('sync.haveCode')}</p>
            <SyncJoin />
          </div>
        )}
      </>
    );
  }

  const when = state.at ? new Date(state.at).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : null;
  const link = syncLink(state.code);
  return (
    <>
      <div class="item">
        <div><b>{t('sync.title')}</b><div class="muted small">{when ? t('sync.onHint', { when }) : t('sync.never')}</div></div>
        <button class="small-btn ghost" disabled={busy} onClick={() => run(cloudSync)}>{t('sync.now')}</button>
      </div>
      {readOnly}
      <div class="item" onClick={() => setOpen(!open)}><b>{t('sync.showCode')}</b><span class="chev">{open ? '⌄' : '›'}</span></div>
      {open && (
        <div class="sync-panel">
          <div class="qr" dangerouslySetInnerHTML={{ __html: renderSVG(link, { border: 2 }) }} />
          <code class="sync-code">{formatSyncCode(state.code)}</code>
          <p class="muted small">{t('sync.codeHint')}</p>
          <div class="row">
            <button class="small-btn ghost" onClick={() => copy(link)}>{t('sync.copy')}</button>
            <button class="small-btn ghost" onClick={leave}>{t('sync.leave')}</button>
          </div>
        </div>
      )}
      <div class="item" onClick={busy ? undefined : erase}><div><b>{t('sync.delete')}</b><div class="muted small">{t('sync.deleteHint')}</div></div><span class="chev">›</span></div>
    </>
  );
}
