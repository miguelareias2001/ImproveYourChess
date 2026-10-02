import { syncChessCom, type Lookup, type SyncSummary } from './autorep';
import { getSettings, saveSettings } from './db';
import { isOnline } from './http';
import type { Settings } from './types';

/** Intervalo mínimo entre sincronizações automáticas das partidas. */
export const SYNC_EVERY = 15 * 60_000;

let busy = false;
/** Há uma sincronização do Chess.com em curso (automática ou o botão). */
export const syncing = () => busy;

/**
 * `syncChessCom` com trinco (uma de cada vez, venha da abertura da app ou do botão) e carimbo da última
 * sincronização nas definições. null se já houver uma em curso.
 */
export async function lockedSync(username: string, lookup: Lookup | null, onProgress: (msg: string) => void, sync = syncChessCom, now = Date.now): Promise<SyncSummary | null> {
  if (busy) return null;
  busy = true;
  try {
    const r = await sync(username, lookup, onProgress);
    await saveSettings({ ...(await getSettings()), chesscomSyncedAt: now() });
    return r;
  } finally {
    busy = false;
  }
}

export const autoSyncDue = (s: Settings, now = Date.now()) => s.onboarded && !!s.chesscomUsername.trim() && now - (s.chesscomSyncedAt ?? 0) >= SYNC_EVERY;

/**
 * Ao abrir a app ou voltar a ela: importa as partidas novas em segundo plano (sem remontar os repertórios,
 * por isso não precisa do Lichess). Falha em silêncio — fica registado na consola e tenta-se na próxima vez.
 */
export async function autoSync(onStart: () => void, sync = syncChessCom, now = Date.now): Promise<SyncSummary | null> {
  const s = await getSettings();
  if (busy || !isOnline() || !autoSyncDue(s, now())) return null;
  onStart();
  try {
    return await lockedSync(s.chesscomUsername.trim(), null, () => undefined, sync, now);
  } catch (e) {
    console.warn('Sincronização automática do Chess.com falhou:', e);
    return null;
  }
}
