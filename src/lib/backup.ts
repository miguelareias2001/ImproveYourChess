import { db, getSettings, groupByRep, RETIRED_KV, STORES, type StoreName } from './db';
import { t } from './i18n';
import { DEFAULT_SETTINGS, type RepMove, type Settings } from './types';

const VERSION = 2; // v2: lances agrupados por repertório (repMoves)
/** Chaves `kv` deste aparelho: o código de sincronização e a última validação da chave do Pro. */
const DEVICE_KV = ['sync', 'licence'];

/** Backup completo em JSON: repertório + histórico de treino + definições (RNF-04). */
export async function exportBackup(): Promise<string> {
  const d = await db();
  const data: Record<string, unknown> = { app: 'improveyourchess', version: VERSION, exportedAt: new Date().toISOString() };
  for (const s of STORES) {
    if (s === 'cache') continue; // cache da internet: dispensável
    if (s === 'kv') {
      const keys = await d.getAllKeys('kv');
      const vals = await d.getAll('kv');
      // o token do Lichess, a chave do Pro e o código de sincronização não saem do dispositivo
      data.kv = keys.map((k, i) => [k, k === 'settings' ? { ...(vals[i] as object), lichessToken: '', licenceKey: '' } : vals[i]]).filter(([k]) => !DEVICE_KV.includes(k as string));
    } else {
      data[s] = await d.getAll(s as Exclude<StoreName, 'kv'>);
    }
  }
  return JSON.stringify(data);
}

const DATE_KEYS = new Set(['due', 'last_review']);
export function reviveDates(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reviveDates);
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = DATE_KEYS.has(k) && typeof x === 'string' ? new Date(x) : reviveDates(x);
    return o;
  }
  return v;
}

/** Só os campos conhecidos e com o tipo certo: um backup estragado não impede a app de arrancar. */
export function cleanSettings(v: unknown): Partial<Settings> {
  const out: Record<string, unknown> = {};
  const defaults = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
  for (const [k, x] of Object.entries(v && typeof v === 'object' ? v : {})) {
    const def = k === 'focusRepId' ? '' : defaults[k];
    if (def !== undefined && (Array.isArray(def) ? Array.isArray(x) : typeof x === typeof def)) out[k] = x;
  }
  return out;
}

/** Restaura um backup (substitui todos os dados). O Lichess e a sincronização deste dispositivo continuam ligados. */
export async function importBackup(json: string): Promise<void> {
  const data = JSON.parse(json);
  if (data?.app !== 'improveyourchess') throw new Error(t('backup.notBackup'));
  if (data.version > VERSION) throw new Error(t('backup.newer'));
  if (data.version < 2 && Array.isArray(data.moves)) {
    data.repMoves = [...groupByRep(data.moves as RepMove[])].map(([repId, moves]) => ({ repId, moves }));
  }
  for (const s of STORES) if (data[s] !== undefined && !Array.isArray(data[s])) throw new Error(t('backup.invalid'));
  // backup de antes dos exercícios das partidas: as partidas voltam a ser analisadas para os recriar
  if (data.mistake === undefined && Array.isArray(data.games)) data.games = data.games.map(({ analysed: _, ...g }: { analysed?: number }) => g);
  const { lichessToken, licenceKey } = await getSettings();
  const d = await db();
  const sync = await d.get('kv', 'sync');
  const licence = await d.get('kv', 'licence');
  const trialStart = await d.get('kv', 'trialStart');
  const tx = d.transaction([...STORES], 'readwrite');
  for (const s of STORES) {
    if (s === 'cache') continue;
    await tx.objectStore(s).clear();
  }
  const ops: Promise<unknown>[] = [];
  for (const s of STORES) {
    if (s === 'cache') continue;
    if (s === 'kv') {
      // `sync` é deste aparelho; os jogos retirados (e o store `boss`, que já não existe) de backups antigos não voltam
      // a data da experiência do Pro não recua: fica a mais antiga (deste aparelho ou do backup)
      const kv = ((data.kv ?? []) as [string, unknown][]).filter(([k]) => !DEVICE_KV.includes(k) && !RETIRED_KV.includes(k) && k !== 'trialStart');
      for (const [k, v] of kv) ops.push(tx.objectStore('kv').put(k === 'settings' ? { ...cleanSettings(v), lichessToken, licenceKey } : v, k));
      const trial = [trialStart, ((data.kv ?? []) as [string, unknown][]).find(([k]) => k === 'trialStart')?.[1]].filter((x): x is number => typeof x === 'number');
      if (trial.length) ops.push(tx.objectStore('kv').put(Math.min(...trial), 'trialStart'));
      if (sync) ops.push(tx.objectStore('kv').put(sync, 'sync'));
      if (licence) ops.push(tx.objectStore('kv').put(licence, 'licence'));
      continue;
    }
    for (const row of (data[s] ?? []) as unknown[]) {
      const r = s === 'cards' || s === 'mistake' || s === 'puzzle' ? reviveDates(row) : row;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ops.push(tx.objectStore(s as Exclude<StoreName, 'kv'>).put(r as any));
    }
  }
  await Promise.all(ops);
  await tx.done;
}
