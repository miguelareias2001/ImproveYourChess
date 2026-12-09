import { hasAccount, syncGames, type Lookup, type SyncSummary } from './autorep';
import { getSettings, saveSettings } from './db';
import { isOnline } from './http';
import type { Settings } from './types';

/** Intervalo mínimo entre sincronizações automáticas das partidas. */
export const SYNC_EVERY = 2 * 60_000;

let busy = false;
/** Há uma sincronização das partidas em curso (automática ou o botão). */
export const syncing = () => busy;

/**
 * `syncGames` com trinco (uma de cada vez, venha da abertura da app ou do botão) e carimbo da última
 * sincronização nas definições. null se já houver uma em curso.
 */
export async function lockedSync(s: Settings, lookup: Lookup | null, onProgress: (msg: string) => void, sync = syncGames, now = Date.now): Promise<SyncSummary | null> {
  if (busy) return null;
  busy = true;
  try {
    const r = await sync(s, lookup, onProgress);
    await saveSettings({ ...(await getSettings()), chesscomSyncedAt: now() });
    return r;
  } finally {
    busy = false;
  }
}

export const autoSyncDue = (s: Settings, now = Date.now()) => s.onboarded && hasAccount(s) && now - (s.chesscomSyncedAt ?? 0) >= SYNC_EVERY;

/**
 * Ao abrir a app ou voltar a ela: importa as partidas novas em segundo plano (sem remontar os repertórios,
 * por isso não precisa do Lichess); `onProgress` diz em que passo vai (a primeira importação demora minutos). Falha em silêncio — fica registado na consola e tenta-se na próxima vez.
 */
export async function autoSync(onStart: () => void, onProgress: (msg: string) => void, sync = syncGames, now = Date.now): Promise<SyncSummary | null> {
  const s = await getSettings();
  if (busy || !isOnline() || !autoSyncDue(s, now())) return null;
  onStart();
  try {
    return await lockedSync(s, null, onProgress, sync, now);
  } catch (e) {
    console.warn('Sincronização automática das partidas falhou:', e);
    return null;
  }
}
