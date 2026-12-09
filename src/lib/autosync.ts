import { hasAccount, syncGames, type Lookup, type SyncSummary } from './autorep';
import { getSettings, saveSettings } from './db';
import { isOnline, UserNotFoundError } from './http';
import { t } from './i18n';
import type { Settings } from './types';

/** Intervalo mínimo entre sincronizações automáticas das partidas. */
export const SYNC_EVERY = 2 * 60_000;

let busy = false;
/** Há uma sincronização das partidas em curso (automática ou o botão). */
export const syncing = () => busy;

let progress: string | null = null;
const listeners = new Set<(msg: string | null) => void>();
const setProgress = (msg: string | null) => { progress = msg; for (const l of listeners) l(msg); };
/**
 * O passo da sincronização em curso (automática ou o botão), para o ecrã Partidas: o que diz agora e cada mudança
 * (null quando acaba). Devolve a função que deixa de ouvir.
 */
export function watchSyncProgress(listener: (msg: string | null) => void): () => void {
  listeners.add(listener);
  listener(progress);
  return () => { listeners.delete(listener); };
}

export interface SyncOptions {
  onRecent?: () => void; // primeira importação: as partidas mais recentes já estão gravadas (ver `syncGames`)
  sync?: typeof syncGames;
  now?: () => number;
}

/**
 * `syncGames` com trinco (uma de cada vez, venha da abertura da app ou do botão) e carimbo da última
 * sincronização nas definições. null se já houver uma em curso.
 */
export async function lockedSync(s: Settings, lookup: Lookup | null, onProgress: (msg: string) => void, { onRecent, sync = syncGames, now = Date.now }: SyncOptions = {}): Promise<SyncSummary | null> {
  if (busy) return null;
  busy = true;
  setProgress(t('app.updatingGames'));
  try {
    const r = await sync(s, lookup, (msg) => { setProgress(msg); onProgress(msg); }, onRecent);
    await saveSettings({ ...(await getSettings()), chesscomSyncedAt: now() });
    return r;
  } finally {
    busy = false;
    setProgress(null);
  }
}

export const autoSyncDue = (s: Settings, now = Date.now()) => s.onboarded && hasAccount(s) && now - (s.chesscomSyncedAt ?? 0) >= SYNC_EVERY;

/** O que dizer quando a sincronização automática falha: o que aconteceu e o que fazer. */
export function syncErrorText(e: unknown, s: Settings): string {
  if (e instanceof UserNotFoundError) {
    const chesscom = e.site === 'chesscom';
    return t('autosync.userNotFound', { user: (chesscom ? s.chesscomUsername : s.lichessUsername).trim(), site: chesscom ? 'Chess.com' : 'Lichess' });
  }
  return t('autosync.failed', { msg: String((e as Error)?.message ?? e).replace(/\.$/, '') });
}

/**
 * Ao abrir a app ou voltar a ela: importa as partidas novas em segundo plano (sem remontar os repertórios,
 * por isso não precisa do Lichess); `onProgress` diz em que passo vai (a primeira importação demora minutos).
 * Se falhar, `onError` recebe o texto para o utilizador (nome errado, site em baixo) e tenta-se na próxima vez.
 */
export async function autoSync(onStart: () => void, onProgress: (msg: string) => void, onError: (msg: string) => void, opts: SyncOptions = {}): Promise<SyncSummary | null> {
  const now = opts.now ?? Date.now;
  const s = await getSettings();
  if (busy || !isOnline() || !autoSyncDue(s, now())) return null;
  onStart();
  try {
    return await lockedSync(s, null, onProgress, opts);
  } catch (e) {
    onError(syncErrorText(e, s));
    return null;
  }
}
