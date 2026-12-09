import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncSummary } from '../src/lib/autorep';
import { autoSync, autoSyncDue, lockedSync, SYNC_EVERY, syncErrorText, syncing, watchSyncProgress } from '../src/lib/autosync';
import { UserNotFoundError } from '../src/lib/http';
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
    const first = lockedSync(ME, null, () => undefined, { sync: sync, now: () => T0 });
    expect(syncing()).toBe(true);
    expect(await lockedSync(ME, null, () => undefined, { sync: sync, now: () => T0 })).toBeNull();
    release();
    expect(await first).toEqual(summary);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(syncing()).toBe(false);
    expect((await getSettings()).chesscomSyncedAt).toBe(T0);
  });

  it('o ecrã Partidas vê o passo da sincronização em curso e o fim', async () => {
    const seen: (string | null)[] = [];
    const stop = watchSyncProgress((m) => seen.push(m));
    await lockedSync(ME, null, () => undefined, { sync: async (_s, _l, p) => { p('A ler partidas… 1/2'); return summary; }, now: () => T0 });
    stop();
    expect(seen[0]).toBeNull();
    expect(seen.slice(2)).toEqual(['A ler partidas… 1/2', null]);
    expect(typeof seen[1]).toBe('string');
  });

  it('ao abrir: sincroniza só partidas (sem Lichess); reabrir antes de 2 min não faz nada', async () => {
    const sync = vi.fn(async () => summary);
    const onStart = vi.fn();
    expect(await autoSync(onStart, () => undefined, () => undefined, { sync: sync, now: () => T0 })).toEqual(summary);
    expect(sync).toHaveBeenCalledWith(expect.objectContaining({ chesscomUsername: 'eu' }), null, expect.any(Function), undefined);
    expect(onStart).toHaveBeenCalledTimes(1);

    expect(await autoSync(onStart, () => undefined, () => undefined, { sync: sync, now: () => T0 + SYNC_EVERY - 1 })).toBeNull();
    expect(sync).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledTimes(1);

    await autoSync(onStart, () => undefined, () => undefined, { sync: sync, now: () => T0 + SYNC_EVERY });
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('não corre se o botão manual estiver a sincronizar', async () => {
    let release!: () => void;
    const manual = lockedSync(ME, null, () => undefined, { sync: () => new Promise<SyncSummary>((r) => { release = () => r(summary); }), now: () => T0 });
    const sync = vi.fn(async () => summary);
    expect(await autoSync(() => undefined, () => undefined, () => undefined, { sync: sync, now: () => T0 })).toBeNull();
    expect(sync).not.toHaveBeenCalled();
    release();
    await manual;
  });

  it('falha: diz o que aconteceu, não grava a hora e tenta na próxima', async () => {
    const onError = vi.fn();
    const sync = vi.fn(async () => { throw new Error('Sem ligação a Chess.com.'); });
    expect(await autoSync(() => undefined, () => undefined, onError, { sync, now: () => T0 })).toBeNull();
    expect(onError).toHaveBeenCalledWith('Não foi possível atualizar as partidas (Sem ligação a Chess.com). Tenta outra vez mais tarde em Partidas; o treino continua.');
    expect((await getSettings()).chesscomSyncedAt).toBeUndefined();
    expect(syncing()).toBe(false);
    const ok = vi.fn(async () => summary);
    expect(await autoSync(() => undefined, () => undefined, onError, { sync: ok, now: () => T0 + 1 })).toEqual(summary);
  });

  it('nome de utilizador errado: diz qual e onde o corrigir', async () => {
    const onError = vi.fn();
    const sync = vi.fn(async () => { throw new UserNotFoundError('x', 'chesscom'); });
    await autoSync(() => undefined, () => undefined, onError, { sync, now: () => T0 });
    expect(onError).toHaveBeenCalledWith('Não encontrámos «eu» no Chess.com. Corrige o nome de utilizador em Partidas.');
    expect(syncErrorText(new UserNotFoundError('x', 'lichess'), { ...ME, lichessUsername: ' Outro ' })).toBe('Não encontrámos «Outro» no Lichess. Corrige o nome de utilizador em Partidas.');
  });

  it('passa à sincronização o aviso das partidas recentes', async () => {
    const onRecent = vi.fn();
    const sync = vi.fn(async (_s: unknown, _l: unknown, _p: unknown, recent?: () => void) => { recent?.(); return summary; });
    await lockedSync(ME, null, () => undefined, { sync, onRecent, now: () => T0 });
    expect(onRecent).toHaveBeenCalledTimes(1);
  });

  it('offline: nem tenta', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const sync = vi.fn(async () => summary);
    expect(await autoSync(() => undefined, () => undefined, () => undefined, { sync: sync, now: () => T0 })).toBeNull();
    expect(sync).not.toHaveBeenCalled();
  });

  it('sem username: nem tenta', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, onboarded: true });
    const sync = vi.fn(async () => summary);
    expect(await autoSync(() => undefined, () => undefined, () => undefined, { sync: sync, now: () => T0 })).toBeNull();
    expect(sync).not.toHaveBeenCalled();
  });
});
