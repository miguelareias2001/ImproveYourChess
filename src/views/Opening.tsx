import { useEffect, useState } from 'preact/hooks';
import { TopBar, useApp } from '../app';
import { lichessLookup } from '../lib/autorep';
import { buildCatalogRepertoire, CATALOG, catalogRepId } from '../lib/catalog';
import { lessonMastery, type Lesson } from '../lib/lessons';
import { loadOverview, type Overview } from '../lib/overview';
import { exportPgn } from '../lib/repertoire';
import { deleteRepertoire, getRepMoves } from '../lib/store';
import { pct, useDeepen } from './Home';

const SOURCE = { pgn: 'importada de PGN', built: 'construída por ti', auto: 'das tuas partidas', catalog: 'do catálogo' };
const PER_PART = 5;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/x-chess-pgn' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Ring({ value }: { value: number }) {
  return <span class="ring" style={{ '--v': `${Math.round(value * 360)}deg` } as Record<string, string>} />;
}

export function OpeningView({ repId }: { repId: string }) {
  const { settings, setSettings, go, back, bump, dataVersion, toast, runJob, job } = useApp();
  const [o, setO] = useState<Overview | null>(null);
  const [tab, setTab] = useState<'path' | 'lines'>('path');
  const [menu, setMenu] = useState(false);

  useEffect(() => { loadOverview(repId).then(setO); }, [dataVersion, repId]);
  useDeepen(o);

  const r = o?.reps.find((x) => x.rep.id === repId);
  if (!o) return <div class="page" />;
  if (!r) return <div class="page"><TopBar title="Abertura" /><p class="muted">Esta abertura já não existe.</p></div>;
  const { rep, lessons, statuses } = r;

  function openLesson(l: Lesson, i: number) {
    if (statuses[i] === 'locked') { toast('Primeiro acaba a linha atual (a laranja).'); return; }
    if (settings.focusRepId !== repId) setSettings({ ...settings, focusRepId: repId });
    go({ name: 'train', plan: { kind: 'lesson', repId, lessonId: l.id } });
  }

  async function exportRep() {
    download(`${rep.name}.pgn`, exportPgn(await getRepMoves(rep.id), { Event: rep.name }, rep.rootFen));
  }

  async function remove() {
    if (!confirm(`Apagar "${rep.name}"? O histórico de treino fica guardado.`)) return;
    await deleteRepertoire(rep.id);
    bump();
    back();
  }

  const entry = CATALOG.find((e) => catalogRepId(e) === rep.id);
  function rebuild() {
    if (!entry) return;
    if (!settings.lichessToken) { toast('Liga primeiro o Lichess no Perfil.'); return; }
    runJob(`A atualizar ${rep.name}`, async (p) => { await buildCatalogRepertoire(entry, lichessLookup(settings), (n) => p(`${n} posições analisadas`)); });
  }

  // cabeçalhos do caminho: partes de PER_PART lições; cada nível de teoria começa uma parte nova
  const parts = new Map<number, { n: number; text: string }>();
  let start = 0;
  lessons.forEach((l, i) => {
    if (i && l.level !== lessons[i - 1].level) start = i;
    if ((i - start) % PER_PART) return;
    const text = i === 0 ? 'As linhas que mais vais encontrar'
      : i === start && l.level ? 'Teoria mais profunda: linhas mais longas e respostas menos comuns'
        : `Linhas ${i + 1}–${Math.min(i + PER_PART, lessons.length)} por frequência`;
    parts.set(i, { n: parts.size + 1, text });
  });

  // agrupa as linhas por variante (nome) para "Praticar"
  const groups = new Map<string, { lessons: Lesson[]; idx: number[] }>();
  lessons.forEach((l, i) => {
    const name = l.name.replace(/ \(continuação\)$/, '');
    const g = groups.get(name) ?? { lessons: [], idx: [] };
    g.lessons.push(l);
    g.idx.push(i);
    groups.set(name, g);
  });

  const cta = r.due
    ? { label: `Rever ${r.due} ${r.due === 1 ? 'posição' : 'posições'}`, run: () => go({ name: 'train', plan: { kind: 'review', repId, label: rep.name } }) }
    : r.next
      ? { label: 'Aprender a próxima linha', run: () => openLesson(r.next!, lessons.indexOf(r.next!)) }
      : null;

  return (
    <div class="page with-cta">
      <TopBar title={rep.name} right={<button class="icon" onClick={() => setMenu(!menu)} aria-label="Mais opções">⋯</button>} />
      {menu && (
        <div class="menu" onClick={() => setMenu(false)}>
          <button onClick={() => go({ name: 'builder', repId, fen: rep.rootFen })}>Ver/editar a árvore de lances</button>
          <button onClick={exportRep}>Exportar PGN</button>
          {entry && <button onClick={rebuild}>Atualizar com o Lichess</button>}
          <button class="danger" onClick={remove}>Apagar abertura</button>
        </div>
      )}

      <div class="card mastery">
        <div class="mastery-row">
          <div>
            <div class="big-num">{pct(r.learned, r.total)}%</div>
            <div class="muted small">dominado · {r.learned} de {r.total} posições</div>
          </div>
          <div class="muted small right">{rep.color === 'white' ? 'Brancas' : 'Pretas'}<br />{SOURCE[rep.source]}</div>
        </div>
        <div class="bar"><div style={{ width: `${pct(r.learned, r.total)}%` }} /></div>
      </div>

      <div class="seg">
        <button class={tab === 'path' ? 'on' : ''} onClick={() => setTab('path')}>Aprender</button>
        <button class={tab === 'lines' ? 'on' : ''} onClick={() => setTab('lines')}>Linhas que sei</button>
      </div>

      {!lessons.length && <p class="muted center">Esta abertura ainda não tem lances.</p>}

      {tab === 'path' && (
        <div class="path">
          {lessons.map((l, i) => {
            const st = statuses[i];
            const part = parts.get(i);
            const offset = [0, 1, 2, 1][i % 4];
            return (
              <div key={l.id}>
                {part && (
                  <div class="part">
                    <b>Parte {part.n}</b>
                    <span>{part.text}</span>
                  </div>
                )}
                <div class={`node-row o${offset}`}>
                  <button class={`node ${st}`} onClick={() => openLesson(l, i)}>
                    {st === 'done' ? <><Ring value={lessonMastery(l, o.cards)} /><span>✓</span></> : st === 'current' ? '★' : '🔒'}
                    {st === 'current' && <span class="bubble">COMEÇAR</span>}
                  </button>
                  <div class="node-label">
                    <b>{l.name}</b>
                    <span class="muted small">{l.tail} · {l.newKeys.length} {l.newKeys.length === 1 ? 'lance novo' : 'lances novos'}</span>
                  </div>
                </div>
              </div>
            );
          })}
          {job && <p class="muted center small">{job.label} · {job.msg}</p>}
        </div>
      )}

      {tab === 'lines' && (
        <div>
          {[...groups].map(([name, g]) => {
            const learnedIdx = g.idx.filter((i) => statuses[i] === 'done');
            const m = g.lessons.reduce((a, l) => a + lessonMastery(l, o.cards), 0) / g.lessons.length;
            return (
              <div class="card line-group" key={name}>
                <div class="lg-head">
                  <div><b>{name}</b><div class="muted small">{learnedIdx.length}/{g.lessons.length} linhas aprendidas · {Math.round(m * 100)}% dominado</div></div>
                  {learnedIdx.length > 0 && (
                    <button class="small-btn" onClick={() => go({ name: 'train', plan: { kind: 'practice', repId, lessonIds: learnedIdx.map((i) => lessons[i].id), label: name } })}>Praticar</button>
                  )}
                </div>
                <ul class="lines">
                  {g.lessons.map((l, j) => (
                    <li key={l.id} class={statuses[g.idx[j]]} onClick={() => go({ name: 'builder', repId, fen: l.edges[l.edges.length - 1].toFen })}>
                      <span class="dot" />
                      <span class="san-line">{l.edges[l.edges.length - 1].line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      {cta && <div class="cta-bar"><button class="cta big" onClick={cta.run}>{cta.label}</button></div>}
    </div>
  );
}
