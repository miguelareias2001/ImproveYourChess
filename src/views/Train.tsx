import { useEffect, useRef, useState } from 'preact/hooks';
import { useApp, type TrainPlan } from '../app';
import { Board, type Arrow } from '../components/Board';
import { lichessLookup } from '../lib/autorep';
import { pvScore } from '../lib/candidates';
import { adoptMove } from '../lib/catalog';
import { loadGameStats } from '../lib/chesscom';
import { db } from '../lib/db';
import { explain } from '../lib/explain';
import { applyMove, START, turnOf, type Color } from '../lib/fen';
import { buildLessons, nextLesson, recapLessons, type Lesson } from '../lib/lessons';
import { cloudEval, explorer } from '../lib/lichess';
import { explainMistake } from '../lib/mistakeExplain';
import { focusRep, loadOverview } from '../lib/overview';
import { patternTitle, type PatternFilter } from '../lib/patterns';
import { ending } from '../lib/play';
import type { Edge } from '../lib/repertoire';
import { DrillSession, LineSession, MistakeSession, type Trainer } from '../lib/session';
import { isNew } from '../lib/srs';
import { streak } from '../lib/stats';
import { allCards, loadGraph, logReview, mistakesToday, newIntroducedToday, patternMistakes, putCard, streakLogs } from '../lib/store';
import type { Mistake, Settings } from '../lib/types';
import { FullscreenButton } from '../components/FullscreenButton';

type Stage =
  | { kind: 'review'; colors: Color[]; repId?: string; rootFen?: string; intro?: Intro }
  | { kind: 'guided' | 'recall'; repId: string; lesson: Lesson; intro?: Intro }
  | { kind: 'mistakes'; pattern?: PatternFilter; intro?: Intro };

interface Intro { title: string; text: string }

interface PlayFrom { fen: string; color: Color; ply: number }

interface Msg { kind: 'ok' | 'bad' | 'new' | 'info'; text: string }

interface Alt { fen: string; played: string; playedSan: string; playedCp: number; exp: Edge; expCp: number }

interface Ui {
  phase: 'loading' | 'intro' | 'play' | 'alt' | 'busy' | 'done' | 'empty';
  fen: string;
  orientation: Color;
  interactive: boolean;
  lastMove?: string;
  arrows: Arrow[];
  line: string;
  msg: Msg | null;
  note: string;
  nonce: number;
  squares: ('todo' | 'ok' | 'bad')[] | null;
  stageTitle: string;
  next: boolean; // exercício respondido: espera pelo "Seguinte" para dar tempo de ler a explicação
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (ts: number) => new Date(ts).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short', year: 'numeric' });
/** De onde vem o exercício: abertura e data da partida. */
const origin = (m: Mistake) => `Da tua partida de ${day(m.endTime)}${m.opening ? ` · ${m.opening}` : ''}`;
const pawns = (cp: number) => `${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(2)}`;
const COLORS: Color[] = ['white', 'black'];
/** Porquê dos lances da seta verde; com várias setas, diz de que lance é cada frase. */
const why = (es: Edge[]) => es.map((e) => { const t = explain(e.fen, e.uci, e.comment); return t && es.length > 1 ? `${e.san}: ${t}` : t; }).filter(Boolean).join(' | ');

async function lessonFor(repId: string, lessonId?: string): Promise<{ l: Lesson; lessons: Lesson[] } | undefined> {
  const rep = await (await db()).get('repertoires', repId);
  if (!rep) return undefined;
  const lessons = buildLessons(await loadGraph(rep.color, repId), rep.rootFen, rep.variants);
  const l = lessonId ? lessons.find((x) => x.id === lessonId) : nextLesson(lessons, new Map((await allCards()).map((c) => [c.key, c])));
  return l && { l, lessons };
}

/** Lição nova: com setas, de memória, 2-3 linhas antigas pelo meio (`recap`) e a nova outra vez, já com uns minutos de intervalo. */
function lessonStages(repId: string, l: Lesson, replay: boolean, recap: Lesson[] = []): Stage[] {
  const guided: Stage = { kind: 'guided', repId, lesson: l, intro: { title: l.name, text: `${l.tail}\n\nSegue as setas verdes: aprendes ${l.newKeys.length === 1 ? '1 lance novo' : `${l.newKeys.length} lances novos`}. O adversário joga sozinho.` } };
  const recall: Stage = { kind: 'recall', repId, lesson: l, intro: { title: replay ? l.name : 'Agora de memória', text: replay ? 'Joga a linha de memória.' : 'Joga a mesma linha sem ajuda.' } };
  if (replay) return [recall];
  if (!recap.length) return [guided, recall];
  return [
    guided,
    recall,
    ...recap.map((r, i): Stage => ({ kind: 'recall', repId, lesson: r, intro: { title: `Recapitular · ${i + 1}/${recap.length}`, text: `${r.name}\n\nJoga de memória uma linha que já aprendeste.` } })),
    { kind: 'recall', repId, lesson: l, intro: { title: 'Outra vez a linha nova', text: 'Passaram uns minutos: joga-a de novo de memória.' } },
  ];
}

/** Traduz o plano em etapas. A lição do treino do dia só entra se ainda houver novos por hoje. */
async function planStages(plan: TrainPlan, settings: Settings): Promise<Stage[]> {
  const cards = new Map((await allCards()).map((c) => [c.key, c]));
  const isLearned = (l: Lesson) => l.newKeys.every((k) => { const c = cards.get(k); return !!c && !isNew(c); });
  if (plan.kind === 'review' && plan.rootFen) {
    // posição escolhida por ti: treina já as linhas que passam por ela, venham ou não para revisão hoje
    const fen = plan.rootFen;
    const reps = (await (await db()).getAll('repertoires')).filter((r) => (!plan.repId || r.id === plan.repId) && (!plan.color || r.color === plan.color));
    const found: Stage[] = [];
    for (const rep of reps) {
      const ls = buildLessons(await loadGraph(rep.color, rep.id), rep.rootFen, rep.variants).filter((l) => l.edges.some((e) => e.fen === fen));
      // uma lição cortada em blocos repete a linha: fica só o bloco mais longo
      const prefixOf = (a: Lesson, b: Lesson) => b.edges.length > a.edges.length && a.edges.every((e, i) => b.edges[i] === e);
      for (const l of ls) if (!ls.some((m) => prefixOf(l, m))) found.push({ kind: 'recall', repId: rep.id, lesson: l, intro: { title: l.name, text: 'Joga de memória a linha que passa por esta posição.' } });
    }
    if (found.length) return found.slice(0, 3).map((s, i, a) => ({ ...s, intro: { ...s.intro!, title: `${plan.label || s.intro!.title} · ${i + 1}/${a.length}` } }));
  }
  if (plan.kind === 'mistakes') return [{ kind: 'mistakes', pattern: plan.pattern }];
  if (plan.kind === 'review') return [{ kind: 'review', colors: plan.color ? [plan.color] : COLORS, repId: plan.repId, rootFen: plan.rootFen }];
  if (plan.kind === 'practice') {
    const rep = await (await db()).get('repertoires', plan.repId);
    if (!rep) return [];
    const lessons = buildLessons(await loadGraph(rep.color, plan.repId), rep.rootFen, rep.variants).filter((l) => plan.lessonIds.includes(l.id));
    return lessons.map((l, i) => ({ kind: 'recall', repId: plan.repId, lesson: l, intro: { title: `${plan.label} · ${i + 1}/${lessons.length}`, text: 'Joga a linha de memória.' } }));
  }
  if (plan.kind === 'lesson') {
    const found = await lessonFor(plan.repId, plan.lessonId);
    if (!found) return [];
    const { l, lessons } = found;
    return [...lessonStages(plan.repId, l, isLearned(l), recapLessons(lessons, l, cards, settings.desiredRetention)), { kind: 'review', colors: COLORS, repId: plan.repId, intro: { title: 'Bom trabalho!', text: 'Agora uma revisão rápida das posições desta abertura que estão a fugir-te.' } }];
  }
  // treino do dia: revisões + exercícios das tuas partidas + uma linha nova da abertura em foco
  const o = await loadOverview();
  const out: Stage[] = [
    { kind: 'review', colors: COLORS },
    { kind: 'mistakes', intro: { title: 'Erros das tuas partidas', text: 'Posições onde erraste nas tuas partidas. Encontra o melhor lance; depois de responderes, vês porquê.' } },
  ];
  const f = focusRep(o, settings.focusRepId);
  if (f?.next && settings.newPerDay - o.newToday > 0) out.push(...lessonStages(f.rep.id, f.next, false, recapLessons(f.lessons, f.next, cards, settings.desiredRetention)));
  return out;
}

export function TrainView({ plan }: { plan: TrainPlan }) {
  const { settings, go, back, replace, bump, runJob } = useApp();
  const [ui, setUi] = useState<Ui>({ phase: 'loading', fen: '', orientation: 'white', interactive: false, arrows: [], line: '', msg: null, note: '', nonce: 0, squares: null, stageTitle: '', next: false });
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const patch = (p: Partial<Ui>) => setUi((x) => ({ ...x, ...p }));

  const stages = useRef<Stage[]>([]);
  const si = useRef(-1);
  const trainer = useRef<Trainer | null>(null);
  const run = useRef({ id: 0, alive: true });
  const firstTry = useRef(true);
  const square = useRef(0);
  const tally = useRef({ total: 0, ok: 0 });
  const started = useRef(false);
  const opp = useRef(new Map<string, Map<string, number>>());
  const habits = useRef(new Map<string, string>()); // FEN → lance (SAN) que costumas jogar no lugar do do repertório
  const [alt, setAlt] = useState<Alt | null>(null);
  const [end, setEnd] = useState<{ streak: ReturnType<typeof streak>; next?: { repId: string; name: string }; play?: PlayFrom } | null>(null);

  useEffect(() => {
    run.current.alive = true;
    (async () => {
      const gs = await loadGameStats();
      opp.current = gs.opp;
      habits.current = gs.habits;
      stages.current = await planStages(plan, settings);
      nextStage();
    })();
    return () => { run.current.alive = false; };
  }, []);

  const save = async (c: Parameters<typeof putCard>[0], correct: boolean, wasNew: boolean) => { await putCard(c); await logReview(c.key, correct, wasNew); };
  const saveMistake = async (m: Mistake, correct: boolean, wasNew: boolean) => { await (await db()).put('mistake', m); await logReview(m.key, correct, wasNew, 'mistake'); };

  async function makeTrainer(s: Stage): Promise<Trainer | null> {
    if (s.kind === 'mistakes') {
      const list = s.pattern ? await patternMistakes(s.pattern) : await mistakesToday(settings.mistakesPerDay);
      return list.length ? new MistakeSession({ retention: settings.desiredRetention, save: saveMistake }, list) : null;
    }
    const cards = await allCards();
    if (s.kind === 'review') {
      const [white, black, newToday] = await Promise.all([loadGraph('white', s.repId), loadGraph('black', s.repId), newIntroducedToday()]);
      const t = new DrillSession({ graphs: { white, black }, cards, newToday, newPerDay: 0, retention: settings.desiredRetention, save }, { colors: s.colors, rootFen: s.rootFen });
      const q = t.queue();
      return q.due.length + q.fresh.length ? t : null;
    }
    return new LineSession({ cards, retention: settings.desiredRetention, save }, s.lesson.edges, s.kind);
  }

  function stageTitle(s: Stage) {
    if (s.kind === 'review') return 'Revisão';
    if (s.kind === 'mistakes') return s.pattern ? patternTitle(s.pattern) : 'Erros das tuas partidas';
    return s.kind === 'guided' ? `Nova linha · ${s.lesson.name}` : `De memória · ${s.lesson.name}`;
  }

  async function nextStage(skipLesson = false) {
    if (!run.current.alive) return;
    for (;;) {
      si.current++;
      const s = stages.current[si.current];
      if (!s) return finish();
      if (skipLesson && s.kind !== 'review') continue;
      const t = await makeTrainer(s);
      if (!t) continue;
      trainer.current = t;
      started.current = true;
      const squares = 'lesson' in s ? s.lesson.edges.filter((e) => e.mine).map(() => 'todo' as const) : null;
      square.current = 0;
      patch({ stageTitle: stageTitle(s), squares, orientation: t.color });
      if (s.intro) {
        patch({ phase: 'intro', fen: 'lesson' in s ? s.lesson.edges[0].fen : uiRef.current.fen || START, arrows: [], lastMove: undefined, msg: null, note: '', line: '', interactive: false });
        return;
      }
      patch({ phase: 'play' });
      nextLine();
      return;
    }
  }

  async function finish() {
    trainer.current = null;
    const logs = await streakLogs();
    let next: { repId: string; name: string } | undefined;
    if (plan.kind === 'lesson' || plan.kind === 'daily') {
      const o = await loadOverview(plan.kind === 'lesson' ? plan.repId : undefined);
      const f = plan.kind === 'lesson' ? o.reps.find((r) => r.rep.id === plan.repId) : focusRep(o, settings.focusRepId);
      if (f?.next) next = { repId: f.rep.id, name: f.next.name };
    }
    if (!started.current) { patch({ phase: 'empty' }); return; }
    setEnd({ streak: streak(logs), next, play: lineEnd() });
    patch({ phase: 'done', interactive: false });
    bump();
  }

  /** Fim da linha treinada (a primeira lição da sessão), para continuar contra o Maia. */
  function lineEnd(): PlayFrom | undefined {
    const s = stages.current.find((x) => 'lesson' in x);
    if (!s || !('lesson' in s)) return undefined;
    const { edges } = s.lesson;
    const last = edges[edges.length - 1];
    const fen = applyMove(last.fen, last.uci)?.toFen;
    const mine = edges.find((e) => e.mine);
    return fen && mine ? { fen, color: turnOf(mine.fen), ply: edges.length } : undefined;
  }

  function nextLine() {
    const t = trainer.current!;
    if (!run.current.alive) return;
    if (!t.startLine()) { nextStage(); return; }
    run.current.id++;
    patch({ fen: t.fen, orientation: t.color, lastMove: t.lastMove, arrows: [], note: '', line: '', msg: null, interactive: false, next: false });
    loop(run.current.id);
  }

  /** Lances dos teus adversários no Chess.com; sem partidas nesta posição, Explorer do Lichess. */
  async function opponentGames(fen: string, options: Edge[]): Promise<Map<string, number> | undefined> {
    if (settings.opponentWeighting !== 'explorer') return undefined;
    const own = opp.current.get(fen);
    if (own && options.some((o) => own.has(o.uci))) return own;
    try {
      const ex = await explorer(fen, settings, { timeoutMs: 1500 });
      return ex ? new Map(ex.moves.map((m) => [m.uci, m.white + m.draws + m.black])) : undefined;
    } catch {
      return undefined;
    }
  }

  function habitArrow(fen: string, expected: Edge[]): { uci: string; san: string } | undefined {
    const san = habits.current.get(fen);
    if (!san || expected.some((e) => e.san === san)) return undefined;
    const m = applyMove(fen, san);
    return m ? { uci: m.uci, san } : undefined;
  }

  async function loop(id: number) {
    const t = trainer.current!;
    const alive = () => run.current.alive && run.current.id === id && trainer.current === t;
    const stage = stages.current[si.current];
    while (alive()) {
      const step = t.step();
      if (step.type === 'end') {
        if (stage.kind === 'mistakes') { patch({ interactive: false, next: true }); return; }
        patch({ interactive: false });
        await sleep(Math.max(500, settings.autoplayDelayMs * 2));
        if (alive()) nextLine();
        return;
      }
      if (step.type === 'quiz') {
        const q = t.quiz!;
        firstTry.current = true;
        if (t instanceof MistakeSession) {
          patch({ interactive: true, arrows: [], line: origin(t.mistake!), msg: { kind: 'info', text: 'Encontra o melhor lance.' } });
          return;
        }
        const blunder = q.opponentBlunder ? `⚠ ${q.opponentBlunder.san} é um erro — pune-o! ` : '';
        const habit = q.isNew ? habitArrow(q.fen, q.expected) : undefined;
        const arrows: Arrow[] = q.isNew ? q.expected.map((x) => ({ uci: x.uci, brush: 'green' as const })) : [];
        if (habit) arrows.push({ uci: habit.uci, brush: 'red' });
        const text = q.isNew
          ? habit ? `Nas tuas partidas jogas ${habit.san} aqui. O melhor é ${q.expected[0].san} — joga-o.` : 'Joga o lance da seta.'
          : stage.kind === 'review' ? 'Qual é o teu lance?' : 'A tua vez.';
        patch({ interactive: true, arrows, msg: { kind: q.isNew ? 'new' : 'info', text: blunder + text }, ...(q.isNew && { note: why(q.expected) }) });
        return; // espera pelo utilizador
      }
      const edge = step.type === 'auto' ? step.edge : t.pickOpponent(step.options, step.options.length > 1 ? await opponentGames(t.fen, step.options) : undefined);
      await sleep(settings.autoplayDelayMs);
      if (!alive()) return;
      t.play(edge);
      patch({ fen: edge.toFen, lastMove: edge.uci, note: edge.comment, line: edge.line, arrows: [] });
    }
  }

  /** O lance jogado não é o do repertório: se for igualmente bom (cloud eval), propõe adotá-lo. */
  async function goodAlternative(fen: string, played: string, expected: Edge[]): Promise<Alt | null> {
    if (!navigator.onLine || played === '0000') return null;
    try {
      const ev = await Promise.race([cloudEval(fen, settings, 5), sleep(2500).then(() => undefined)]);
      if (!ev) return null;
      const white = turnOf(fen) === 'white';
      const score = new Map(ev.pvs.map((p) => [p.moves.split(' ')[0], pvScore(p, white).cp]));
      const pc = score.get(played);
      const exp = expected[0];
      const ec = score.get(exp.uci) ?? Math.max(...score.values());
      if (pc === undefined || pc < ec - 15) return null;
      return { fen, played, playedSan: applyMove(fen, played)?.san ?? played, playedCp: pc, exp, expCp: ec };
    } catch {
      return null;
    }
  }

  function mark(ok: boolean) {
    const sq = uiRef.current.squares;
    if (!sq || square.current >= sq.length) return;
    const next = [...sq];
    next[square.current] = ok ? 'ok' : 'bad';
    patch({ squares: next });
  }

  async function onUserMove(uci: string) {
    const t = trainer.current;
    const q = t?.quiz;
    if (!t || !q) return;
    const m = t instanceof MistakeSession ? t.mistake : null;
    if (!m && !q.expected.some((e) => e.uci === uci) && firstTry.current) {
      patch({ interactive: false });
      const a = await goodAlternative(q.fen, uci, q.expected);
      if (a) { setAlt(a); patch({ phase: 'alt' }); return; }
    }
    const r = await t.answer(uci);
    if (r.kind === 'correct') {
      if (firstTry.current) { tally.current.total++; tally.current.ok++; mark(true); }
      square.current++;
      const e = r.edge;
      const habit = !q.isNew && !m ? habitArrow(q.fen, q.expected) : undefined;
      patch({
        interactive: false,
        fen: e.toFen,
        lastMove: e.uci,
        note: m ? explainMistake(m) : e.comment,
        line: m ? uiRef.current.line : e.line,
        arrows: [],
        msg: { kind: 'ok', text: habit ? `✓ ${e.san} — nas tuas partidas costumas jogar ${habit.san} aqui.` : `✓ ${e.san}` },
      });
      loop(run.current.id);
    } else if (r.kind === 'wrong') {
      if (firstTry.current) { tally.current.total++; mark(false); }
      firstTry.current = false;
      patch({
        interactive: true,
        nonce: uiRef.current.nonce + 1,
        arrows: [...r.expected.map((x) => ({ uci: x.uci, brush: 'green' as const })), ...(uci === '0000' ? [] : [{ uci, brush: 'red' as const }])],
        msg: { kind: 'bad', text: uci === '0000' ? `É ${r.expected.map((x) => x.san).join(' ou ')} — joga-o.` : 'Não é esse. Joga o lance da seta.' },
        note: m ? explainMistake(m) : why(r.expected),
      });
    }
  }

  function keepCourse() {
    const a = alt!;
    setAlt(null);
    firstTry.current = true; // não conta como erro: o teu lance também era bom
    patch({ phase: 'play', interactive: true, nonce: uiRef.current.nonce + 1, arrows: [{ uci: a.exp.uci, brush: 'green' }], msg: { kind: 'new', text: `Joga ${a.exp.san}, o lance do teu repertório.` }, note: why([a.exp]) });
  }

  async function adopt() {
    const a = alt!;
    const grows = !!settings.lichessToken && navigator.onLine;
    if (!confirm(`Adotar ${a.playedSan}? Apaga as linhas do repertório que vinham depois de ${a.exp.san}.${grows ? ` A app monta as novas a partir de ${a.playedSan}.` : ' Depois podes acrescentar lances no Explorador.'}`)) return;
    setAlt(null);
    patch({ phase: 'busy', interactive: false });
    const lookup = settings.lichessToken && navigator.onLine ? lichessLookup(settings) : undefined;
    await runJob(`A adotar ${a.playedSan}`, async (p) => {
      p('A atualizar o repertório…');
      await adoptMove(a.exp.repIds, a.fen, a.exp.uci, a.played, lookup);
      return `${a.playedSan} adotado no teu repertório ✓`;
    });
    if (!run.current.alive) return;
    patch({ phase: 'play' });
    // as linhas mudaram: refaz a revisão atual; numa lição, salta para a revisão final
    const s = stages.current[si.current];
    if (s?.kind === 'review') si.current--;
    nextStage(true);
  }

  function startStage() {
    patch({ phase: 'play' });
    nextLine();
  }

  if (ui.phase === 'empty') {
    return (
      <div class="page train-end">
        <div class="fs-corner"><FullscreenButton /></div>
        <div class="end-emoji">✅</div>
        <h1>Nada para treinar agora</h1>
        <p class="muted">Estás em dia. Volta mais tarde ou aprende uma linha nova.</p>
        <button class="cta big" onClick={back}>Voltar</button>
      </div>
    );
  }

  if (ui.phase === 'done' && end) {
    const acc = tally.current.total ? Math.round((tally.current.ok / tally.current.total) * 100) : 100;
    const days = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
    const today = new Date().getDay();
    return (
      <div class="page train-end">
        <div class="fs-corner"><FullscreenButton /></div>
        <div class="end-emoji">🔥</div>
        <h1>{end.streak.days} {end.streak.days === 1 ? 'dia seguido' : 'dias seguidos'}</h1>
        <div class="week">
          {end.streak.week.map((on, i) => <div key={i} class={on ? 'on' : ''}><span>{days[(today - 6 + i + 7) % 7]}</span><i /></div>)}
        </div>
        <div class="end-stats">
          <div><b>{tally.current.total}</b><span>posições</span></div>
          <div><b>{acc}%</b><span>à primeira</span></div>
        </div>
        <p class="muted small">Treina amanhã para não perderes a sequência.</p>
        {end.next && <button class="cta big" onClick={() => replace({ name: 'train', plan: { kind: 'lesson', repId: end.next!.repId } })}>Próxima linha: {end.next.name}</button>}
        {end.play && <button class="ghost big" onClick={() => replace({ name: 'play', ...end.play! })}>Jogar contra o Maia desta posição</button>}
        <button class={end.next ? 'ghost big' : 'cta big'} onClick={back}>Terminar</button>
      </div>
    );
  }

  const stage = stages.current[si.current];
  const intro = ui.phase === 'intro' ? stage?.intro : undefined;
  const mistake = trainer.current instanceof MistakeSession ? trainer.current.mistake : null;
  return (
    <div class="train">
      <div class="train-top">
        <button class="icon" onClick={back} aria-label="Sair">✕</button>
        <div class="stage-title">{ui.stageTitle}</div>
        <div class="score">{tally.current.ok}/{tally.current.total}</div>
        <FullscreenButton />
      </div>
      <div class="train-board">
        <Board fen={ui.fen || START} orientation={ui.orientation} interactive={ui.phase === 'play' && ui.interactive} onMove={onUserMove} lastMove={ui.lastMove} arrows={ui.arrows} blind={settings.blindMode} nonce={ui.nonce} />
        {intro && (
          <div class="overlay">
            <div class="overlay-card">
              <h2>{intro.title}</h2>
              <p>{intro.text}</p>
              <button class="cta big" onClick={startStage}>Continuar</button>
            </div>
          </div>
        )}
      </div>
      {ui.squares && <div class="squares">{ui.squares.map((s, i) => <i key={i} class={s} />)}</div>}
      <div class="train-info">
        {ui.msg && <div class={`msg ${ui.msg.kind}`}>{ui.msg.text}</div>}
        {ui.note && <div class="note">💡 {ui.note}</div>}
        <div class="line">{ui.line}</div>
        {ui.phase === 'loading' && <p class="muted center">A preparar…</p>}
        {ui.phase === 'busy' && <p class="muted center">A atualizar o repertório…</p>}
        {ui.phase === 'play' && ui.interactive && <button class="text-btn" onClick={() => onUserMove('0000')}>Não sei</button>}
        {ui.next && <button class="cta big" onClick={nextLine}>Seguinte</button>}
        {ui.next && mistake && !ending(ui.fen, mistake.color) && <button class="ghost big" onClick={() => go({ name: 'play', fen: ui.fen, color: mistake.color, ply: mistake.ply + 1 })}>Continuar contra o Maia</button>}
      </div>
      {alt && (
        <div class="sheet-bg">
          <div class="sheet">
            <h2>{alt.playedSan} também é bom!</h2>
            <p class="muted">Queres mudar o teu repertório para jogar {alt.playedSan} aqui?</p>
            <div class="evals">
              <div><span>O teu lance</span><b>{alt.playedSan}</b><em>{pawns(alt.playedCp)}</em></div>
              <div><span>Repertório</span><b>{alt.exp.san}</b><em>{pawns(alt.expCp)}</em></div>
            </div>
            <button class="cta big" onClick={keepCourse}>Manter {alt.exp.san}</button>
            <button class="ghost big" onClick={adopt}>Adotar {alt.playedSan}</button>
          </div>
        </div>
      )}
    </div>
  );
}
