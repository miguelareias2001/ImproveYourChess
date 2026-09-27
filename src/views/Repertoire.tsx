import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { db } from '../lib/db';
import type { Color } from '../lib/fen';
import { exportPgn, type Conflict } from '../lib/repertoire';
import { createBuiltRepertoire, deleteRepertoire, importPgn, listRepertoires, type ImportResult } from '../lib/store';
import type { Repertoire } from '../lib/types';
import { START } from '../lib/fen';

async function readFiles(files: FileList | null): Promise<{ name: string; text: string }[]> {
  if (!files) return [];
  return Promise.all([...files].map(async (f) => ({ name: f.name.replace(/\.pgn$/i, ''), text: await f.text() })));
}

function download(name: string, text: string, type = 'application/x-chess-pgn') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ConflictList({ conflicts, reps }: { conflicts: Conflict[]; reps: Map<string, string> }) {
  if (!conflicts.length) return null;
  return (
    <div class="card warn">
      <b>⚠ {conflicts.length} conflito(s): mais de uma resposta tua na mesma posição</b>
      <ul>
        {conflicts.slice(0, 30).map((c) => (
          <li key={c.fen}>
            <code>{c.line || '(início)'}</code> → {c.moves.map((m) => `${m.san} [${m.repIds.map((id) => reps.get(id) ?? '?').join(', ')}]`).join(' vs ')}
          </li>
        ))}
      </ul>
      <p class="muted">No treino qualquer uma das respostas é aceite. Corrige o PGN se não for intencional.</p>
    </div>
  );
}

export function RepertoireView() {
  const { go, bump, dataVersion, toast } = useApp();
  const [reps, setReps] = useState<Repertoire[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [color, setColor] = useState<Color>('white');
  const [name, setName] = useState('');
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ImportResult[]>([]);

  useEffect(() => {
    (async () => {
      const rs = await listRepertoires();
      const d = await db();
      const c: Record<string, number> = {};
      for (const r of rs) c[r.id] = await d.countFromIndex('moves', 'byRep', r.id);
      setReps(rs);
      setCounts(c);
    })();
  }, [dataVersion]);

  const repNames = new Map(reps.map((r) => [r.id, r.name]));

  async function doImport(items: { name: string; text: string }[], replaceId?: string) {
    setBusy(true);
    const out: ImportResult[] = [];
    try {
      for (const it of items) {
        const t0 = performance.now();
        const existing = replaceId ? reps.find((r) => r.id === replaceId) : undefined;
        const r = await importPgn({ text: it.text, name: existing?.name ?? (name.trim() || it.name || 'Repertório'), color: existing?.color ?? color, replaceId });
        out.push(r);
        console.info(`import ${r.positions} posições em ${Math.round(performance.now() - t0)} ms`);
      }
      setResults(out);
      setPaste('');
      setName('');
      bump();
      toast('Importação concluída');
    } catch (e) {
      toast(`Erro: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function exportRep(r: Repertoire) {
    const moves = await (await db()).getAllFromIndex('moves', 'byRep', r.id);
    download(`${r.name}.pgn`, exportPgn(moves, { Event: r.name, White: r.color === 'white' ? 'Eu' : '?', Black: r.color === 'black' ? 'Eu' : '?' }, r.rootFen));
  }

  async function newBuilt() {
    const n = prompt('Nome do novo repertório:', color === 'white' ? 'Brancas' : 'Pretas');
    if (!n) return;
    const r = await createBuiltRepertoire(n, color, START);
    bump();
    go({ tab: 'build', builder: { repId: r.id, fen: START } });
  }

  return (
    <div class="page">
      <h1>Repertório</h1>
      {reps.map((r) => (
        <div class="card rep" key={r.id}>
          <div class="rep-head">
            <b>{r.color === 'white' ? '⚪' : '⚫'} {r.name}</b>
            <span class="muted">{counts[r.id] ?? 0} lances · {r.source === 'pgn' ? 'PGN' : 'construído'}</span>
          </div>
          <div class="row-btns">
            <button onClick={() => go({ tab: 'build', builder: { repId: r.id, fen: r.rootFen } })}>Explorar/editar</button>
            <button onClick={() => go({ tab: 'drill', drill: { repId: r.id } })}>Treinar</button>
            <button onClick={() => exportRep(r)}>Exportar PGN</button>
            <label class="btn">
              Reimportar
              <input type="file" accept=".pgn,text/plain" hidden onChange={async (e) => {
                const files = await readFiles((e.target as HTMLInputElement).files);
                if (files[0]) doImport([{ name: r.name, text: files[0].text }], r.id);
              }} />
            </label>
            <button class="danger" onClick={async () => { if (confirm(`Apagar "${r.name}"? O histórico de treino fica guardado.`)) { await deleteRepertoire(r.id); bump(); } }}>Apagar</button>
          </div>
        </div>
      ))}

      {results.map((r) => (
        <div class="card ok" key={r.repertoire.id + r.moves}>
          <b>{r.repertoire.name}</b>: {r.positions} posições, {r.moves} lances · {r.newCards} cartões novos · {r.keptCards} mantidos
          {r.removedMoves > 0 && ` · ${r.removedMoves} lances removidos`}
          {r.errors.length > 0 && (
            <details><summary>{r.errors.length} aviso(s) de parse</summary><ul>{r.errors.map((e) => <li key={e}>{e}</li>)}</ul></details>
          )}
          <ConflictList conflicts={r.conflicts} reps={repNames} />
        </div>
      ))}

      <div class="card">
        <h2>Importar PGN</h2>
        <label>Joga com</label>
        <div class="chips">
          <button class={color === 'white' ? 'chip on' : 'chip'} onClick={() => setColor('white')}>⚪ Brancas</button>
          <button class={color === 'black' ? 'chip on' : 'chip'} onClick={() => setColor('black')}>⚫ Pretas</button>
        </div>
        <input placeholder="Nome (opcional; por omissão, o nome do ficheiro)" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        <label class="btn primary">
          {busy ? 'A importar…' : 'Escolher ficheiro(s) PGN'}
          <input type="file" accept=".pgn,text/plain" multiple hidden disabled={busy} onChange={async (e) => doImport(await readFiles((e.target as HTMLInputElement).files))} />
        </label>
        <textarea rows={4} placeholder="…ou cola aqui o PGN" value={paste} onInput={(e) => setPaste((e.target as HTMLTextAreaElement).value)} />
        <button disabled={!paste.trim() || busy} onClick={() => doImport([{ name: name || 'Colado', text: paste }])}>Importar texto</button>
        <p class="muted">Pesos opcionais para o adversário: <code>{'{[%w 30]}'}</code> no comentário do lance. Por omissão: linha principal 3, variantes 1.</p>
      </div>

      <div class="card">
        <h2>Construir de raiz</h2>
        <p class="muted">Cria um repertório vazio ({color === 'white' ? 'brancas' : 'pretas'}) e acrescenta lances com a análise de candidatos.</p>
        <button onClick={newBuilt}>Novo repertório</button>
      </div>
    </div>
  );
}
