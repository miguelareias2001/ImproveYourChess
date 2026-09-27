import { useEffect, useRef, useState } from 'preact/hooks';
import { useApp, type DrillScope } from '../app';
import { Board, type Arrow } from '../components/Board';
import { turnOf, type Color } from '../lib/fen';
import { advance, canReachSet, makeLine, nextStep, weightedPick, type LineCtx } from '../lib/drill';
import { explorer } from '../lib/lichess';
import { cardKey, type Edge, type RepGraph } from '../lib/repertoire';
import { activeCardKeys, buildQueue, gradeCard, isNew, type QueueInfo } from '../lib/srs';
import { allCards, listRepertoires, loadGraph, logReview, newIntroducedToday, putCard } from '../lib/store';
import type { Repertoire, SrsCard } from '../lib/types';

interface Engine {
  graphs: Record<Color, RepGraph>;
  cards: Map<string, SrsCard>;
  active: Set<string>;
  skip: Set<string>;
  newToday: number;
  color: Color;
  fen: string;
  ctx: LineCtx | null;
  expected: Edge[];
  wrong: boolean;
  awaiting: boolean; // à espera de um lance do utilizador
  running: boolean;
  lineId: number;
}

interface View {
  phase: 'setup' | 'running' | 'done';
  fen: string;
  orientation: Color;
  interactive: boolean;
  lastMove?: string;
  arrows: Arrow[];
  comment: string;
  line: string;
  feedback: { kind: 'ok' | 'bad' | 'new' | 'info'; text: string } | null;
  nonce: number;
  counts: { due: number; fresh: number; done: number; correct: number };
  nextDue?: Date;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function describeScope(s: DrillScope, reps: Repertoire[]) {
  const parts: string[] = [];
  if (s.repId) parts.push(reps.find((r) => r.id === s.repId)?.name ?? '?');
  else if (s.color) parts.push(s.color === 'white' ? 'Brancas' : 'Pretas');
  else parts.push('Todo o repertório');
  if (s.rootFen) parts.push(`ramo: ${s.label ?? '…'}`);
  return parts.join(' · ');
}

export function DrillView() {
  const { settings, nav, go, bump, dataVersion } = useApp();
  const [reps, setReps] = useState<Repertoire[]>([]);
  const [scope, setScope] = useState<DrillScope>(nav.drill ?? {});
  const [summary, setSummary] = useState<Record<Color, QueueInfo> | null>(null);
  const eng = useRef<Engine | null>(null);
  const [v, setV] = useState<View>({ phase: 'setup', fen: '', orientation: 'white', interactive: false, arrows: [], comment: '', line: '', feedback: null, nonce: 0, counts: { due: 0, fresh: 0, done: 0, correct: 0 } });
  const patch = (p: Partial<View>) => setV((x) => ({ ...x, ...p }));

  // Resumo para o ecrã inicial (RF-30)
  useEffect(() => {
    let alive = true;
    (async () => {
      const rs = await listRepertoires();
      const cards = await allCards();
      const nt = await newIntroducedToday();
      const out = {} as Record<Color, QueueInfo>;
      for (const c of ['white', 'black'] as Color[]) {
        const g = await loadGraph(c);
        const act = activeCardKeys(g);
        out[c] = buildQueue(cards.filter((k) => act.has(k.key)), new Date(), settings.newPerDay - nt, () => 0);
      }
      if (alive) { setReps(rs); setSummary(out); }
    })();
    return () => { alive = false; if (eng.current) eng.current.running = false; };
  }, [dataVersion, settings.newPerDay]);

  useEffect(() => { if (nav.drill) setScope(nav.drill); }, [nav.drill]);

  async function start() {
    const colors: Color[] = scope.repId ? [reps.find((r) => r.id === scope.repId)!.color] : scope.color ? [scope.color] : ['white', 'black'];
    const graphs = { white: await loadGraph('white', scope.repId), black: await loadGraph('black', scope.repId) } as Record<Color, RepGraph>;
    const active = new Set<string>();
    for (const c of colors) for (const k of activeCardKeys(graphs[c], scope.rootFen)) active.add(k);
    const cards = new Map((await allCards()).map((c) => [c.key, c]));
    eng.current = { graphs, cards, active, skip: new Set(), newToday: await newIntroducedToday(), color: colors[0], fen: '', ctx: null, expected: [], wrong: false, awaiting: false, running: true, lineId: 0 };
    patch({ phase: 'running', counts: { due: 0, fresh: 0, done: 0, correct: 0 } });
    nextLine();
  }

  function queue(): QueueInfo {
    const e = eng.current!;
    const list = [...e.active].map((k) => e.cards.get(k)).filter((c): c is SrsCard => !!c && !e.skip.has(c.key));
    const depth = (c: SrsCard) => e.graphs[turnOf(c.fen)].edges(c.fen).find((x) => x.uci === c.uci)?.ply ?? 99;
    return buildQueue(list, new Date(), settings.newPerDay - e.newToday, depth, 20 * 60 * 1000);
  }

  function nextLine() {
    const e = eng.current!;
    if (!e.running) return;
    const q = queue();
    patch({ counts: { ...vRef.current.counts, due: q.due.length, fresh: q.fresh.length } });
    const target = q.due[0] ?? q.fresh[0];
    if (!target) {
      e.running = false;
      patch({ phase: 'done', nextDue: q.nextDue, interactive: false });
      bump();
      return;
    }
    const color = turnOf(target.fen);
    const graph = e.graphs[color];
    const queuedFens = new Set([...q.due, ...q.fresh].filter((c) => turnOf(c.fen) === color).map((c) => c.fen));
    const root = scope.rootFen && graph.reachable(scope.rootFen).has(target.fen) ? scope.rootFen : undefined;
    const ctx = makeLine(graph, target.fen, queuedFens, root);
    if (!ctx) { e.skip.add(target.key); nextLine(); return; }
    e.color = color;
    e.ctx = ctx;
    e.fen = ctx.path[0]?.fen ?? target.fen;
    e.lineId++;
    patch({ fen: e.fen, orientation: color, lastMove: undefined, arrows: [], comment: '', line: '', feedback: null, interactive: false });
    run(e.lineId);
  }

  const vRef = useRef(v);
  vRef.current = v;

  async function chooseOpponent(fen: string, options: Edge[]): Promise<Edge> {
    if (options.length === 1) return options[0];
    if (settings.opponentWeighting === 'explorer') {
      try {
        const ex = await explorer(fen, settings, { timeoutMs: 1500 });
        if (ex && ex.moves.length) {
          const games = new Map(ex.moves.map((m) => [m.uci, m.white + m.draws + m.black]));
          if (options.some((o) => (games.get(o.uci) ?? 0) > 0)) return weightedPick(options, (o) => (games.get(o.uci) ?? 0) + 1);
        }
      } catch { /* sem rede: usa pesos do PGN */ }
    }
    return weightedPick(options, (o) => o.weight);
  }

  async function run(lineId: number) {
    const e = eng.current!;
    while (e.running && e.lineId === lineId) {
      const graph = e.graphs[e.color];
      const step = nextStep(graph, e.fen, e.ctx!);
      if (step.type === 'end') {
        patch({ interactive: false, feedback: vRef.current.feedback ?? { kind: 'info', text: 'Linha concluída' } });
        await sleep(Math.max(600, settings.autoplayDelayMs * 2));
        if (e.lineId === lineId) nextLine();
        return;
      }
      if (step.type === 'quiz') {
        e.expected = step.expected;
        e.wrong = false;
        e.awaiting = true;
        const cards = step.expected.map((x) => e.cards.get(cardKey(e.fen, x.uci))).filter(Boolean) as SrsCard[];
        const fresh = cards.length > 0 && cards.every(isNew);
        patch({
          interactive: true,
          arrows: fresh ? step.expected.map((x) => ({ uci: x.uci, brush: 'green' as const })) : [],
          feedback: fresh ? { kind: 'new', text: `Lance novo: ${step.expected.map((x) => x.san).join(' ou ')} — joga-o.` } : { kind: 'info', text: 'A tua vez.' },
        });
        return; // espera pelo utilizador
      }
      const edge = step.type === 'auto' ? step.edge : await chooseOpponent(e.fen, step.options);
      await sleep(settings.autoplayDelayMs);
      if (!e.running || e.lineId !== lineId) return;
      playEdge(edge);
    }
  }

  function playEdge(edge: Edge) {
    const e = eng.current!;
    advance(e.ctx!, e.fen, edge);
    e.fen = edge.toFen;
    patch({ fen: edge.toFen, lastMove: edge.uci, comment: edge.comment, line: edge.line, arrows: [] });
  }

  async function grade(c: SrsCard, correct: boolean) {
    const e = eng.current!;
    const wasNew = isNew(c);
    const upd = gradeCard(c, correct, settings.desiredRetention);
    e.cards.set(upd.key, upd);
    if (wasNew) e.newToday++;
    await putCard(upd);
    await logReview(upd.key, correct, wasNew);
  }

  async function onUserMove(uci: string) {
    const e = eng.current;
    if (!e || !e.awaiting) return;
    const match = e.expected.find((x) => x.uci === uci);
    if (match) e.awaiting = false;
    const counts = { ...vRef.current.counts };
    if (match) {
      const c = e.cards.get(cardKey(e.fen, match.uci));
      if (!e.wrong && c && e.ctx!.queued.has(e.fen)) {
        await grade(c, true);
        counts.done++;
        if (!isNew(c)) counts.correct++;
      }
      e.ctx!.queued.delete(e.fen);
      e.ctx!.canReach = canReachSet(e.graphs[e.color], e.ctx!.queued);
      const wasWrong = e.wrong;
      patch({ interactive: false, counts, feedback: wasWrong ? { kind: 'info', text: `${match.san} — vai voltar a aparecer em breve.` } : { kind: 'ok', text: `✓ ${match.san}` } });
      playEdge(match);
      run(e.lineId);
      return;
    }
    // Erro (RF-12): mostra o lance correto, obriga a jogá-lo e reagenda.
    if (!e.wrong) {
      e.wrong = true;
      const c = e.expected.map((x) => e.cards.get(cardKey(e.fen, x.uci))).find((x) => !!x);
      if (c && e.ctx!.queued.has(e.fen)) {
        await grade(c, false);
        counts.done++;
      }
    }
    patch({
      counts,
      nonce: vRef.current.nonce + 1,
      arrows: [...e.expected.map((x) => ({ uci: x.uci, brush: 'green' as const })), ...(uci === '0000' ? [] : [{ uci, brush: 'red' as const }])],
      feedback: { kind: 'bad', text: `✗ Correto: ${e.expected.map((x) => x.san).join(' ou ')}. Joga-o.` },
      comment: e.expected.map((x) => x.comment).filter(Boolean).join(' | '),
    });
  }

  function giveUp() {
    const e = eng.current;
    if (!e || !e.awaiting) return;
    onUserMove('0000');
  }

  function stop() {
    if (eng.current) eng.current.running = false;
    patch({ phase: 'setup', interactive: false });
    bump();
  }

  if (v.phase === 'setup' || v.phase === 'done') {
    const total = (k: 'due' | 'fresh') => (summary ? summary.white[k].length + summary.black[k].length : 0);
    return (
      <div class="page">
        <h1>Treino</h1>
        {v.phase === 'done' && (
          <div class="card ok">
            <b>Sessão concluída.</b> {v.counts.done} respostas, {v.counts.correct} revisões certas.
            {v.nextDue && <div>Próximo cartão: {v.nextDue.toLocaleString('pt-PT')}</div>}
          </div>
        )}
        {summary && (
          <div class="counters">
            <div><b>{total('due')}</b><span>em atraso</span></div>
            <div><b>{total('fresh')}</b><span>novos hoje</span></div>
            <div><b>{summary.white.newAvailable + summary.black.newAvailable}</b><span>por aprender</span></div>
            <div><b>{summary.white.learnedCount + summary.black.learnedCount}</b><span>aprendidos</span></div>
          </div>
        )}
        <div class="card">
          <label>Âmbito</label>
          <div class="chips">
            {([['Tudo', undefined], ['Brancas', 'white'], ['Pretas', 'black']] as const).map(([l, c]) => (
              <button key={l} class={!scope.repId && scope.color === c && !scope.rootFen ? 'chip on' : 'chip'} onClick={() => setScope({ color: c })}>{l}</button>
            ))}
          </div>
          <select value={scope.repId ?? ''} onChange={(ev) => { const id = (ev.target as HTMLSelectElement).value; setScope(id ? { repId: id } : {}); }}>
            <option value="">— qualquer abertura —</option>
            {reps.map((r) => <option key={r.id} value={r.id}>{r.color === 'white' ? '⚪' : '⚫'} {r.name}</option>)}
          </select>
          <p class="muted">{describeScope(scope, reps)}</p>
          {scope.rootFen && <button class="link" onClick={() => setScope({ ...scope, rootFen: undefined, label: undefined })}>remover filtro de ramo</button>}
        </div>
        {reps.length === 0 ? (
          <div class="card">Ainda não tens repertório. <button class="link" onClick={() => go({ tab: 'rep' })}>Importar PGN</button></div>
        ) : (
          <button class="primary big" onClick={start}>Começar sessão</button>
        )}
      </div>
    );
  }

  return (
    <div class="page drill">
      <div class="drill-top">
        <span>⏰ {v.counts.due} · 🆕 {v.counts.fresh} · ✓ {v.counts.done}</span>
        <button class="link" onClick={stop}>Terminar</button>
      </div>
      <Board fen={v.fen} orientation={v.orientation} interactive={v.interactive} onMove={onUserMove} lastMove={v.lastMove} arrows={v.arrows} blind={settings.blindMode} nonce={v.nonce} />
      <div class="line">{v.line || ' '}</div>
      {v.feedback && <div class={`feedback ${v.feedback.kind}`}>{v.feedback.text}</div>}
      {v.comment && <div class="comment">💡 {v.comment}</div>}
      {v.interactive && <button class="secondary" onClick={giveUp}>Não sei — mostrar</button>}
    </div>
  );
}
