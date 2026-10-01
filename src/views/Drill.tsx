import { useEffect, useRef, useState } from 'preact/hooks';
import { useApp, type DrillScope } from '../app';
import { Board, type Arrow } from '../components/Board';
import type { Color } from '../lib/fen';
import { opponentMoveCounts } from '../lib/chesscom';
import { db } from '../lib/db';
import { explorer } from '../lib/lichess';
import { DrillSession } from '../lib/session';
import { loadSummary, type DrillSummary } from '../lib/stats';
import { allCards, listRepertoires, loadGraph, logReview, newIntroducedToday, putCard } from '../lib/store';
import type { Edge } from '../lib/repertoire';
import type { Repertoire } from '../lib/types';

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
  const [summary, setSummary] = useState<DrillSummary | null>(null);
  const sess = useRef<DrillSession | null>(null);
  const run = useRef({ id: 0, running: false });
  const oppCounts = useRef(new Map<string, Map<string, number>>());
  const [v, setV] = useState<View>({ phase: 'setup', fen: '', orientation: 'white', interactive: false, arrows: [], comment: '', line: '', feedback: null, nonce: 0, counts: { due: 0, fresh: 0, done: 0, correct: 0 } });
  const vRef = useRef(v);
  vRef.current = v;
  const patch = (p: Partial<View>) => setV((x) => ({ ...x, ...p }));

  // Resumo para o ecrã inicial (RF-30)
  useEffect(() => {
    let alive = true;
    (async () => {
      const [rs, sum] = await Promise.all([listRepertoires(), loadSummary(settings.newPerDay)]);
      if (alive) { setReps(rs); setSummary(sum); }
    })();
    return () => { alive = false; run.current.running = false; };
  }, [dataVersion, settings.newPerDay]);

  useEffect(() => { if (nav.drill) setScope(nav.drill); }, [nav.drill]);

  async function start() {
    const colors: Color[] = scope.repId ? [reps.find((r) => r.id === scope.repId)!.color] : scope.color ? [scope.color] : ['white', 'black'];
    const [white, black, cards, newToday, games] = await Promise.all([loadGraph('white', scope.repId), loadGraph('black', scope.repId), allCards(), newIntroducedToday(), db().then((d) => d.getAll('games'))]);
    oppCounts.current = opponentMoveCounts(games);
    sess.current = new DrillSession(
      {
        graphs: { white, black },
        cards,
        newToday,
        newPerDay: settings.newPerDay,
        retention: settings.desiredRetention,
        save: async (c, correct, wasNew) => { await putCard(c); await logReview(c.key, correct, wasNew); },
      },
      { colors, rootFen: scope.rootFen },
    );
    run.current = { id: run.current.id + 1, running: true };
    patch({ phase: 'running', counts: { due: 0, fresh: 0, done: 0, correct: 0 } });
    nextLine();
  }

  function counts() {
    const s = sess.current!;
    const q = s.queue();
    return { due: q.due.length, fresh: q.fresh.length, done: s.stats.answered, correct: s.stats.correct };
  }

  function nextLine() {
    const s = sess.current!;
    if (!run.current.running) return;
    if (!s.startLine()) {
      run.current.running = false;
      patch({ phase: 'done', nextDue: s.queue().nextDue, interactive: false, counts: counts() });
      bump();
      return;
    }
    run.current.id++;
    patch({ fen: s.fen, orientation: s.color, lastMove: undefined, arrows: [], comment: '', line: '', feedback: null, interactive: false, counts: counts() });
    loop(run.current.id);
  }

  /** Lances dos teus adversários no Chess.com; sem partidas nesta posição, Explorer do Lichess. */
  async function opponentGames(fen: string, options: Edge[]): Promise<Map<string, number> | undefined> {
    if (settings.opponentWeighting !== 'explorer') return undefined;
    const own = oppCounts.current.get(fen);
    if (own && options.some((o) => own.has(o.uci))) return own;
    try {
      const ex = await explorer(fen, settings, { timeoutMs: 1500 });
      return ex ? new Map(ex.moves.map((m) => [m.uci, m.white + m.draws + m.black])) : undefined;
    } catch {
      return undefined; // sem rede ou limite atingido: pesos do PGN
    }
  }

  async function loop(id: number) {
    const s = sess.current!;
    const alive = () => run.current.running && run.current.id === id;
    while (alive()) {
      const step = s.step();
      if (step.type === 'end') {
        patch({ interactive: false, feedback: vRef.current.feedback ?? { kind: 'info', text: 'Linha concluída' } });
        await sleep(Math.max(600, settings.autoplayDelayMs * 2));
        if (alive()) nextLine();
        return;
      }
      if (step.type === 'quiz') {
        const q = s.quiz!;
        const sans = q.expected.map((x) => x.san).join(' ou ');
        const blunder = q.opponentBlunder ? `⚠ ${q.opponentBlunder.san} é um erro — pune-o!` : '';
        patch({
          interactive: true,
          arrows: q.isNew ? q.expected.map((x) => ({ uci: x.uci, brush: 'green' as const })) : [],
          feedback: q.isNew
            ? { kind: 'new', text: `${blunder} Lance novo: ${sans} — joga-o.`.trim() }
            : { kind: 'info', text: blunder || 'A tua vez.' },
        });
        return; // espera pelo utilizador
      }
      const edge = step.type === 'auto' ? step.edge : s.pickOpponent(step.options, step.options.length > 1 ? await opponentGames(s.fen, step.options) : undefined);
      await sleep(settings.autoplayDelayMs);
      if (!alive()) return;
      s.play(edge);
      patch({ fen: edge.toFen, lastMove: edge.uci, comment: edge.comment, line: edge.line, arrows: [] });
    }
  }

  async function onUserMove(uci: string) {
    const s = sess.current;
    if (!s || !s.quiz) return;
    const r = await s.answer(uci);
    if (r.kind === 'correct') {
      const e = r.edge;
      patch({
        interactive: false,
        counts: counts(),
        fen: e.toFen,
        lastMove: e.uci,
        comment: e.comment,
        line: e.line,
        arrows: [],
        feedback: r.graded || s.stats.answered === 0 ? { kind: 'ok', text: `✓ ${e.san}` } : { kind: 'info', text: `${e.san} — vai voltar a aparecer em breve.` },
      });
      loop(run.current.id);
    } else if (r.kind === 'wrong') {
      // RF-12: mostra o lance correto e obriga a jogá-lo
      patch({
        counts: counts(),
        nonce: vRef.current.nonce + 1,
        arrows: [...r.expected.map((x) => ({ uci: x.uci, brush: 'green' as const })), ...(uci === '0000' ? [] : [{ uci, brush: 'red' as const }])],
        feedback: { kind: 'bad', text: `✗ Correto: ${r.expected.map((x) => x.san).join(' ou ')}. Joga-o.` },
        comment: r.expected.map((x) => x.comment).filter(Boolean).join(' | '),
      });
    }
  }

  function stop() {
    run.current.running = false;
    patch({ phase: 'setup', interactive: false });
    bump();
  }

  if (v.phase === 'setup' || v.phase === 'done') {
    const total = (k: 'due' | 'fresh' | 'newAvailable' | 'learned') => (summary ? summary.white[k] + summary.black[k] : 0);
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
            <div><b>{total('newAvailable')}</b><span>por aprender</span></div>
            <div><b>{total('learned')}</b><span>aprendidos</span></div>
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
      {v.interactive && <button class="secondary" onClick={() => onUserMove('0000')}>Não sei — mostrar</button>}
    </div>
  );
}
