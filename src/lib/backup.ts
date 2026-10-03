import { db, getSettings, groupByRep, STORES, type StoreName } from './db';
import { DEFAULT_SETTINGS, type RepMove, type Settings } from './types';

const VERSION = 2; // v2: lances agrupados por repertório (repMoves)

/** Backup completo em JSON: repertório + histórico de treino + definições (RNF-04). */
export async function exportBackup(): Promise<string> {
  const d = await db();
  const data: Record<string, unknown> = { app: 'improveyourchess', version: VERSION, exportedAt: new Date().toISOString() };
  for (const s of STORES) {
    if (s === 'cache') continue; // cache da internet: dispensável
    if (s === 'kv') {
      const keys = await d.getAllKeys('kv');
      const vals = await d.getAll('kv');
      // o token do Lichess não sai do dispositivo
      data.kv = keys.map((k, i) => [k, k === 'settings' ? { ...(vals[i] as object), lichessToken: '' } : vals[i]]);
    } else {
      data[s] = await d.getAll(s as Exclude<StoreName, 'kv'>);
    }
  }
  return JSON.stringify(data);
}

const DATE_KEYS = new Set(['due', 'last_review']);
function reviveDates(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reviveDates);
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = DATE_KEYS.has(k) && typeof x === 'string' ? new Date(x) : reviveDates(x);
    return o;
  }
  return v;
}

/** Só os campos conhecidos e com o tipo certo: um backup estragado não impede a app de arrancar. */
function cleanSettings(v: unknown): Partial<Settings> {
  const out: Record<string, unknown> = {};
  const defaults = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
  for (const [k, x] of Object.entries(v && typeof v === 'object' ? v : {})) {
    const def = k === 'focusRepId' ? '' : defaults[k];
    if (def !== undefined && (Array.isArray(def) ? Array.isArray(x) : typeof x === typeof def)) out[k] = x;
  }
  return out;
}

/** Restaura um backup (substitui todos os dados). O Lichess deste dispositivo continua ligado. */
export async function importBackup(json: string): Promise<void> {
  const data = JSON.parse(json);
  if (data?.app !== 'improveyourchess') throw new Error('Ficheiro não é um backup desta app.');
  if (data.version > VERSION) throw new Error('Backup de uma versão mais recente da app.');
  if (data.version < 2 && Array.isArray(data.moves)) {
    data.repMoves = [...groupByRep(data.moves as RepMove[])].map(([repId, moves]) => ({ repId, moves }));
  }
  for (const s of STORES) if (data[s] !== undefined && !Array.isArray(data[s])) throw new Error('Backup inválido.');
  // backup de antes dos exercícios das partidas: as partidas voltam a ser analisadas para os recriar
  if (data.mistake === undefined && Array.isArray(data.games)) data.games = data.games.map(({ analysed: _, ...g }: { analysed?: number }) => g);
  const { lichessToken } = await getSettings();
  const d = await db();
  const tx = d.transaction([...STORES], 'readwrite');
  for (const s of STORES) {
    if (s === 'cache') continue;
    await tx.objectStore(s).clear();
  }
  const ops: Promise<unknown>[] = [];
  for (const s of STORES) {
    if (s === 'cache') continue;
    if (s === 'kv') {
      for (const [k, v] of (data.kv ?? []) as [string, unknown][]) ops.push(tx.objectStore('kv').put(k === 'settings' ? { ...cleanSettings(v), lichessToken } : v, k));
      continue;
    }
    for (const row of (data[s] ?? []) as unknown[]) {
      const r = s === 'cards' || s === 'mistake' ? reviveDates(row) : row;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ops.push(tx.objectStore(s as Exclude<StoreName, 'kv'>).put(r as any));
    }
  }
  await Promise.all(ops);
  await tx.done;
}
