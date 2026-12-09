import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncSummary } from '../src/lib/autorep';
import { autoSync, autoSyncDue, lockedSync, SYNC_EVERY, syncing } from '../src/lib/autosync';
import { getSettings, saveSettings } from '../src/lib/db';
import { DEFAULT_SETTINGS } from '../src/lib/types';

const summary: SyncSummary = { fetched: 10, fresh: 3, deviations: 0, gaps: 0, repertoires: 0 };
const T0 = 1_000_000_000_000;

const ME = { ...DEFAULT_SETTINGS, onboarded: true, chesscomUsername: 'eu' };

describe('sincronização automática das partidas', () => {
  beforeEach(async () => {
    await saveSettings(ME);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('só quando há username (Chess.com ou Lichess) e passaram 2 min desde a última', () => {
    const s = ME;
    expect(autoSyncDue(s, T0)).toBe(true);
    expect(autoSyncDue({ ...s, chesscomUsername: ' ' }, T0)).toBe(false);
    expect(autoSyncDue({ ...s, chesscomUsername: '', lichessUsername: 'eu' }, T0)).toBe(true);
    expect(autoSyncDue({ ...s, onboarded: false }, T0)).toBe(false);
    expect(autoSyncDue({ ...s, chesscomSyncedAt: T0 - SYNC_EVERY + 1 }, T0)).toBe(false);
    expect(autoSyncDue({ ...s, chesscomSyncedAt: T0 - SYNC_EVERY }, T0)).toBe(true);
  });

  it('trinco: nunca duas ao mesmo tempo, e grava a hora da sincronização', async () => {
    let release!: () => void;
    const sync = vi.fn(() => new Promise<SyncSummary>((r) => { release = () => r(summary); }));
    const first = lockedSync(ME, null, () => undefined, sync, () => T0);
    expect(syncing()).toBe(true);
    expect(await lockedSync(ME, null, () => undefined, sync, () => T0)).toBeNull();
    release();
    expect(await first).toEqual(summary);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(syncing()).toBe(false);
    expect((await getSettings()).chesscomSyncedAt).toBe(T0);
  });

  it('ao abrir: sincroniza só partidas (sem Lichess); reabrir antes de 2 min não faz nada', async () => {
    const sync = vi.fn(async () => summary);
    const onStart = vi.fn();
    expect(await autoSync(onStart, () => undefined, sync, () => T0)).toEqual(summary);
    expect(sync).toHaveBeenCalledWith(expect.objectContaining({ chesscomUsername: 'eu' }), null, expect.any(Function));
    expect(onStart).toHaveBeenCalledTimes(1);

    expect(await autoSync(onStart, () => undefined, sync, () => T0 + SYNC_EVERY - 1)).toBeNull();
    expect(sync).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledTimes(1);

    await autoSync(onStart, () => undefined, sync, () => T0 + SYNC_EVERY);
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('não corre se o botão manual estiver a sincronizar', async () => {
    let release!: () => void;
    const manual = lockedSync(ME, null, () => undefined, () => new Promise<SyncSummary>((r) => { release = () => r(summary); }), () => T0);
    const sync = vi.fn(async () => summary);
    expect(await autoSync(() => undefined, () => undefined, sync, () => T0)).toBeNull();
    expect(sync).not.toHaveBeenCalled();
    release();
    await manual;
  });

  it('falha em silêncio (sem rede, erro da API): não grava a hora e tenta na próxima', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const sync = vi.fn(async () => { throw new Error('Sem ligação a Chess.com'); });
    expect(await autoSync(() => undefined, () => undefined, sync, () => T0)).toBeNull();
    expect(warn).toHaveBeenCalled();
    expect((await getSettings()).chesscomSyncedAt).toBeUndefined();
    expect(syncing()).toBe(false);
    const ok = vi.fn(async () => summary);
    expect(await autoSync(() => undefined, () => undefined, ok, () => T0 + 1)).toEqual(summary);
    warn.mockRestore();
  });

  it('offline: nem tenta', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const sync = vi.fn(async () => summary);
    expect(await autoSync(() => undefined, () => undefined, sync, () => T0)).toBeNull();
    expect(sync).not.toHaveBeenCalled();
  });

  it('sem username: nem tenta', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, onboarded: true });
    const sync = vi.fn(async () => summary);
    expect(await autoSync(() => undefined, () => undefined, sync, () => T0)).toBeNull();
    expect(sync).not.toHaveBeenCalled();
  });
});
