import { useEffect, useState } from 'preact/hooks';
import { TopBar, useApp } from '../app';
import { START, type Color } from '../lib/fen';
import { san, t } from '../lib/i18n';
import type { Conflict } from '../lib/repertoire';
import { createBuiltRepertoire, importPgn, listRepertoires, type ImportResult } from '../lib/store';
import type { Repertoire } from '../lib/types';

async function readFiles(files: FileList | null): Promise<{ name: string; text: string }[]> {
  if (!files) return [];
  return Promise.all([...files].map(async (f) => ({ name: f.name.replace(/\.pgn$/i, ''), text: await f.text() })));
}

function ConflictList({ conflicts, reps }: { conflicts: Conflict[]; reps: Map<string, string> }) {
  if (!conflicts.length) return null;
  return (
    <div class="card warn">
      <b>{t('pgn.conflicts', { n: conflicts.length })}</b>
      <ul>
        {conflicts.slice(0, 30).map((c) => (
          <li key={c.fen}>
            <code>{c.line ? san(c.line) : t('pgn.startLine')}</code> → {c.moves.map((m) => `${san(m.san)} [${m.repIds.map((id) => reps.get(id) ?? '?').join(', ')}]`).join(' vs ')}
          </li>
        ))}
      </ul>
      <p class="muted">{t('pgn.conflictsHint')}</p>
    </div>
  );
}

export function PgnView() {
  const { go, bump, dataVersion, toast } = useApp();
  const [reps, setReps] = useState<Repertoire[]>([]);
  const [color, setColor] = useState<Color>('white');
  const [name, setName] = useState('');
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ImportResult[]>([]);

  useEffect(() => { listRepertoires().then(setReps); }, [dataVersion]);

  const repNames = new Map(reps.map((r) => [r.id, r.name]));

  async function doImport(items: { name: string; text: string }[], replaceId?: string) {
    setBusy(true);
    const out: ImportResult[] = [];
    try {
      for (const it of items) {
        const existing = replaceId ? reps.find((r) => r.id === replaceId) : undefined;
        const r = await importPgn({ text: it.text, name: existing?.name ?? (name.trim() || it.name || t('pgn.defaultName')), color: existing?.color ?? color, replaceId });
        out.push(r);
      }
      setResults(out);
      setPaste('');
      setName('');
      bump();
      toast(t('pgn.done'));
    } catch (e) {
      toast(t('app.error', { msg: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  async function newBuilt() {
    const n = prompt(t('pgn.newName'), color === 'white' ? t('pgn.white') : t('pgn.black'));
    if (!n) return;
    const r = await createBuiltRepertoire(n, color, START);
    bump();
    go({ name: 'builder', repId: r.id, fen: START });
  }

  return (
    <div class="page">
      <TopBar title={t('pgn.title')} />
      {reps.filter((r) => r.source === 'pgn').length > 0 && (
        <div class="card list">
          {reps.filter((r) => r.source === 'pgn').map((r) => (
            <label class="item" key={r.id}>
              <div><b>{r.name}</b><div class="muted small">{t('pgn.reimportHint')}</div></div>
              <span class="small-btn ghost">{t('pgn.reimport')}</span>
              <input type="file" accept=".pgn,text/plain" hidden onChange={async (e) => {
                const files = await readFiles((e.target as HTMLInputElement).files);
                if (files[0]) doImport([{ name: r.name, text: files[0].text }], r.id);
              }} />
            </label>
          ))}
        </div>
      )}

      {results.map((r) => (
        <div class="card ok" key={r.repertoire.id + r.moves}>
          <b>{r.repertoire.name}</b>: {t('pgn.result', { positions: r.positions, moves: r.moves, ms: r.ms, parseMs: r.parseMs, newCards: r.newCards, keptCards: r.keptCards })}
          {r.removedMoves > 0 && t('pgn.removedMoves', { n: r.removedMoves })}
          {r.errors.length > 0 && (
            <details><summary>{t('pgn.warnings', { n: r.errors.length })}</summary><ul>{r.errors.map((e) => <li key={e}>{e}</li>)}</ul></details>
          )}
          <ConflictList conflicts={r.conflicts} reps={repNames} />
        </div>
      ))}

      <div class="card">
        <h2>{t('pgn.title')}</h2>
        <label>{t('pgn.playAs')}</label>
        <div class="chips">
          <button class={color === 'white' ? 'chip on' : 'chip'} onClick={() => setColor('white')}>⚪ {t('pgn.white')}</button>
          <button class={color === 'black' ? 'chip on' : 'chip'} onClick={() => setColor('black')}>⚫ {t('pgn.black')}</button>
        </div>
        <input placeholder={t('pgn.namePlaceholder')} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        <label class="btn primary">
          {busy ? t('pgn.importing') : t('pgn.chooseFiles')}
          <input type="file" accept=".pgn,text/plain" multiple hidden disabled={busy} onChange={async (e) => doImport(await readFiles((e.target as HTMLInputElement).files))} />
        </label>
        <textarea rows={4} placeholder={t('pgn.pastePlaceholder')} value={paste} onInput={(e) => setPaste((e.target as HTMLTextAreaElement).value)} />
        <button disabled={!paste.trim() || busy} onClick={() => doImport([{ name: name || t('pgn.pasted'), text: paste }])}>{t('pgn.importText')}</button>
        <p class="muted">{t('pgn.weightsHint')} <code>{'{[%w 30]}'}</code> {t('pgn.weightsHint2')}</p>
      </div>

      <div class="card">
        <h2>{t('pgn.fromScratch')}</h2>
        <p class="muted">{t('pgn.fromScratchHint', { color: color === 'white' ? t('pgn.whiteLower') : t('pgn.blackLower') })}</p>
        <button onClick={newBuilt}>{t('pgn.newRep')}</button>
      </div>
    </div>
  );
}
