import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useApp } from '../app';
import { loadGameStats } from '../lib/chesscom';
import { db } from '../lib/db';
import { START } from '../lib/fen';
import { buildFeed, itemKey, type FeedItem } from '../lib/feed';
import { date, t, type Key } from '../lib/i18n';
import { explainMistake } from '../lib/mistakeExplain';
import { focusRep, loadOverview, type Overview } from '../lib/overview';
import { currentRating } from '../lib/play';
import { pickPuzzle, puzzlePack, PuzzleSession, solverMoves, type Pack, type Puzzle, type Skill } from '../lib/puzzles';
import { DrillSession, MistakeSession, type Trainer } from '../lib/session';
import { sfx } from '../lib/sfx';
import { DEFAULT_START, PLACEMENT_STEPS, placementRating, placementSkill, placementStart, skillSheet, SKILLS, timeLimit, type SkillRating } from '../lib/skills';
import { allCards, allPuzzles, getPlacement, loadGraph, loadLastGame, logReview, mistakesToday, newIntroducedToday, putCard, recordPuzzle, setPlacement, startOfToday } from '../lib/store';
import type { Mistake, PuzzleRecord, Settings } from '../lib/types';
import { Board, type Arrow, type BoardFx } from './Board';
import { fightFor, FightHud, hitBoss, loadFights, missBoss, type Fight } from './BossHud';
import { Hooks } from './Hooks';

type Sheet = Map<Skill, SkillRating>;

/** A ronda de hoje: fica enquanto a app está aberta (sair do Hoje e voltar continua onde ias). */
interface Round {
  day: number;
  items: FeedItem[];
  i: number;
  ok: number;
  total: number;
  before: Sheet; // a ficha no início da ronda (o cartão final mostra o que mudou)
  shields: number; // escudos partidos
  seen: Set<string>; // itens das rondas anteriores de hoje
  fights: Map<string, Fight>;
}
let round: Round | null = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const saveMistake = async (m: Mistake, correct: boolean, wasNew: boolean) => { await (await db()).put('mistake', m); await logReview(m.key, correct, wasNew, 'mistake'); };
const skillName = (s: Skill) => t(`skill.${s}` as Key);
const motifName = (p: Puzzle) => (p.motif ? t(`puzzle.motif.${p.motif}` as Key) : '');
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** O Hoje: uma posição de cada vez, sem escolhas tuas. Sem teste de nível feito, começa por ele. */
export function Feed() {
  const { settings, dataVersion, setBusy, bump } = useApp();
  const [pack, setPack] = useState<Pack | null | undefined>(undefined); // null: não carregou
  const [records, setRecords] = useState<PuzzleRecord[] | null>(null);
  const [start, setStart] = useState<number | undefined | null>(null); // null: a carregar; undefined: teste por fazer
  const [r, setR] = useState<Round | null>(() => (round?.day === startOfToday() ? round : null));
  const [opp, setOpp] = useState(new Map<string, Map<string, number>>());
  const [gameRating, setGameRating] = useState<number | undefined>();
  const drill = useRef<DrillSession | null>(null);

  const load = async () => {
    setPack(undefined);
    const [p, recs, placed, games, gs] = await Promise.all([
      puzzlePack().catch(() => null),
      allPuzzles(),
      getPlacement(),
      (await db()).getAll('games'),
      loadGameStats(),
    ]);
    setPack(p);
    setRecords(recs);
    setStart(placed);
    setOpp(gs.opp);
    setGameRating(currentRating(games));
  };
  useEffect(() => { load(); }, []);

  const sheet = useMemo(() => records && skillSheet(records, start ?? DEFAULT_START), [records, start]);
  const placing = pack && start === undefined;
  const active = !!r && r.i < r.items.length;
  useEffect(() => { setBusy(active || !!placing); return () => setBusy(false); }, [active, placing]);

  const update = (x: Round) => { round = x; setR({ ...x }); };

  async function newRound(seen: Set<string>) {
    if (!sheet || pack === undefined || start === null) return;
    const [last, mistakes, o, fights] = await Promise.all([loadLastGame(), mistakesToday(settings.mistakesPerDay), loadOverview(), loadFights()]);
    const items = buildFeed({ lastGame: last?.todo ?? [], mistakes, puzzles: records!, dueLines: o.dueTotal, sheet, pack, exclude: seen });
    drill.current = null;
    update({ day: startOfToday(), items, i: 0, ok: 0, total: 0, before: sheet, shields: 0, seen, fights });
  }

  // a ronda faz-se uma vez por dia; enquanto não começaste, refaz-se quando chegam dados novos (a última partida analisada)
  useEffect(() => {
    if (!sheet || pack === undefined || placing) return;
    const today = r?.day === startOfToday();
    if (!today || (r.i === 0 && r.total === 0)) newRound(today ? r.seen : new Set());
  }, [dataVersion, !!sheet, pack, placing]);

  async function lineTrainer(): Promise<DrillSession> {
    if (!drill.current) {
      const [white, black, cards, newToday] = await Promise.all([loadGraph('white'), loadGraph('black'), allCards(), newIntroducedToday()]);
      const save = async (c: Parameters<typeof putCard>[0], correct: boolean, wasNew: boolean) => { await putCard(c); await logReview(c.key, correct, wasNew); };
      drill.current = new DrillSession({ graphs: { white, black }, cards, newToday, newPerDay: 0, retention: settings.desiredRetention, save }, { colors: ['white', 'black'] });
    }
    return drill.current;
  }

  /** Grava o problema; devolve a frase com o que mudou na ficha (nada nas revisões). */
  async function onPuzzle(p: Puzzle, skill: Skill, ok: boolean, review: boolean, placement = false): Promise<string> {
    const first = !records!.some((x) => x.id === p.id);
    const rec = await recordPuzzle(p, skill, ok, settings.desiredRetention, placement);
    const next = [...records!.filter((x) => x.id !== p.id), rec];
    setRecords(next);
    if (review || placement || !first) return '';
    const was = sheet!.get(skill)!.rating;
    const now = skillSheet(next, start ?? DEFAULT_START).get(skill)!.rating;
    return `${skillName(skill)} ${now} (${signed(now - was)})`;
  }

  if (pack === undefined || !sheet || start === null) return <div class="card feed-card"><p class="muted center">{t('feed.loading')}</p></div>;

  if (placing) return <Placement pack={pack} start={placementStart(gameRating)} settings={settings} onPuzzle={onPuzzle} onDone={async (rating) => { await setPlacement(rating); setStart(rating); }} />;

  if (!r) return <div class="card feed-card"><p class="muted center">{t('feed.loading')}</p></div>;

  if (!r.items.length) {
    return (
      <div class="card feed-card">
        <h2>{t('feed.emptyTitle')}</h2>
        <p class="muted">{pack ? t('feed.empty') : t('feed.noPack')}</p>
        {!pack && <button class="cta big" onClick={load}>{t('feed.retry')}</button>}
      </div>
    );
  }

  if (r.i >= r.items.length) return <Finish r={r} after={sheet} onMore={() => newRound(new Set([...r.seen, ...r.items.map(itemKey).filter(Boolean)]))} />;

  const item = r.items[r.i];
  const advance = () => {
    update({ ...r, i: r.i + 1 });
    if (r.i + 1 >= r.items.length) bump(); // as estatísticas e o caminho dos chefes contam com a ronda
  };
  return (
    <div class="feed">
      <div class="feed-progress" aria-label={t('feed.progress', { i: r.i + 1, n: r.items.length })}>
        {r.items.map((_, i) => <i key={i} class={i < r.i ? 'done' : i === r.i ? 'now' : ''} />)}
      </div>
      <Position
        key={`${r.day}-${r.i}-${itemKey(item)}`}
        item={item}
        settings={settings}
        opp={opp}
        fights={r.fights}
        lineTrainer={lineTrainer}
        onPuzzle={onPuzzle}
        onResult={(ok) => { r.total++; if (ok) r.ok++; round = r; }}
        onShield={() => { r.shields++; round = r; }}
        onNext={advance}
      />
    </div>
  );
}

/** Teste de nível: 10 problemas; cada resposta sobe ou desce o seguinte, cada vez menos. */
function Placement({ pack, start, settings, onPuzzle, onDone }: { pack: Pack; start: number; settings: Settings; onPuzzle: (p: Puzzle, s: Skill, ok: boolean, review: boolean, placement: boolean) => Promise<string>; onDone: (rating: number) => void }) {
  const [answers, setAnswers] = useState<boolean[]>([]);
  const [intro, setIntro] = useState(true);
  const seen = useRef(new Set<string>());
  const rating = placementRating(start, answers);
  const finished = answers.length >= PLACEMENT_STEPS.length;
  const puzzle = useMemo(() => {
    if (finished) return undefined;
    const p = pickPuzzle(pack, placementSkill(answers.length), rating, seen.current);
    if (p) seen.current.add(p.id);
    return p;
  }, [answers.length]);
  const result = useRef<boolean | null>(null);

  if (intro) {
    return (
      <div class="card feed-card hero">
        <h2>{t('placement.title')}</h2>
        <p class="muted">{t('placement.text', { n: PLACEMENT_STEPS.length })}</p>
        <button class="cta big" onClick={() => setIntro(false)}>{t('placement.start')}</button>
        <button class="text-btn" onClick={() => onDone(start)}>{t('placement.skip')}</button>
      </div>
    );
  }
  if (finished || !puzzle) {
    return (
      <div class="card feed-card hero">
        <h2>{t('placement.done', { rating })}</h2>
        <p class="muted">{t('placement.doneText')}</p>
        <button class="cta big" onClick={() => onDone(rating)}>{t('placement.go')}</button>
      </div>
    );
  }
  return (
    <div class="feed">
      <div class="feed-progress">{PLACEMENT_STEPS.map((_, i) => <i key={i} class={i < answers.length ? 'done' : i === answers.length ? 'now' : ''} />)}</div>
      <Position
        key={puzzle.id}
        item={{ kind: 'puzzle', p: puzzle, skill: puzzle.skill }}
        settings={settings}
        title={t('placement.step', { i: answers.length + 1, n: PLACEMENT_STEPS.length })}
        onPuzzle={(p, s, ok) => { result.current = ok; return onPuzzle(p, s, ok, false, true); }}
        onNext={() => { const ok = result.current ?? false; result.current = null; setAnswers((a) => [...a, ok]); }}
      />
      <button class="text-btn" onClick={() => onDone(rating)}>{t('placement.skip')}</button>
    </div>
  );
}

interface Msg { kind: 'ok' | 'bad' | 'new' | 'info'; text: string }

interface PositionProps {
  item: FeedItem;
  settings: Settings;
  title?: string;
  opp?: Map<string, Map<string, number>>;
  fights?: Map<string, Fight>;
  lineTrainer?: () => Promise<DrillSession>;
  onPuzzle: (p: Puzzle, skill: Skill, ok: boolean, review: boolean) => Promise<string>;
  onResult?: (ok: boolean) => void;
  onShield?: () => void;
  onNext: () => void;
}

/** Uma posição do feed: um erro teu, um problema ou uma linha das aberturas. Acabada, "Seguinte" ou deslizar para cima. */
function Position({ item, settings, title, opp, fights, lineTrainer, onPuzzle, onResult, onShield, onNext }: PositionProps) {
  const [fen, setFen] = useState('');
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [lastMove, setLastMove] = useState<string | undefined>();
  const [interactive, setInteractive] = useState(false);
  const [arrows, setArrows] = useState<Arrow[]>([]);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [note, setNote] = useState('');
  const [nonce, setNonce] = useState(0);
  const [fx, setFx] = useState<BoardFx | undefined>();
  const [done, setDone] = useState(false);
  const [after, setAfter] = useState(''); // o que mudou na ficha
  const [fight, setFight] = useState<Fight | null>(null);
  const [clock, setClock] = useState<number | null>(null); // segundos que faltam (gestão do tempo)
  const tr = useRef<Trainer | null>(null);
  const alive = useRef(true);
  const firstTry = useRef(true);
  const failed = useRef(false);
  const resolved = useRef(false);
  const touchY = useRef<number | null>(null);
  const puzzle = item.kind === 'puzzle' ? item : null;

  /** O resultado do item conta uma vez: à primeira falha (ou fim do tempo) ou no fim sem falhas. */
  async function resolve(ok: boolean) {
    if (resolved.current) return;
    resolved.current = true;
    onResult?.(ok);
    if (puzzle) setAfter(await onPuzzle(puzzle.p, puzzle.skill, ok, !!puzzle.review));
  }

  useEffect(() => {
    alive.current = true;
    (async () => {
      let t0: Trainer;
      if (item.kind === 'mistake') {
        t0 = new MistakeSession({ retention: settings.desiredRetention, save: saveMistake }, [item.m]);
        const f = fights && fightFor(fights, item.m);
        if (f) setFight(f);
      } else if (item.kind === 'puzzle') {
        t0 = new PuzzleSession(item.p);
      } else {
        t0 = await lineTrainer!();
      }
      if (!alive.current) return;
      if (!t0.startLine()) { onNext(); return; }
      tr.current = t0;
      setFen(t0.fen);
      setOrientation(t0.color);
      setLastMove(t0.lastMove);
      loop();
    })();
    return () => { alive.current = false; };
  }, []);

  // relógio dos problemas de gestão do tempo: acabado, conta como falhado, mas podes acabar o problema
  useEffect(() => {
    if (clock === null || done) return;
    if (clock <= 0) {
      failed.current = true;
      resolve(false);
      setMsg({ kind: 'bad', text: t('feed.timeUp') });
      return;
    }
    const id = setTimeout(() => setClock((c) => (c === null ? c : c - 1)), 1000);
    return () => clearTimeout(id);
  }, [clock, done]);

  async function loop() {
    const s = tr.current!;
    while (alive.current) {
      const step = s.step();
      if (step.type === 'end') {
        setInteractive(false);
        setDone(true);
        await resolve(!failed.current);
        return;
      }
      if (step.type === 'quiz') {
        firstTry.current = true;
        if (puzzle?.skill === 'time') setClock((c) => c ?? timeLimit(solverMoves(puzzle.p)));
        const q = s.quiz!;
        const isNew = item.kind === 'line' && q.isNew;
        setInteractive(true);
        setArrows(isNew ? q.expected.map((x) => ({ uci: x.uci, brush: 'green' as const })) : []);
        setMsg({ kind: isNew ? 'new' : 'info', text: t(isNew ? 'train.playArrow' : item.kind === 'line' ? 'train.whatMove' : 'train.findBest') });
        return;
      }
      const edge = step.type === 'auto' ? step.edge : s.pickOpponent(step.options, opp?.get(s.fen));
      await sleep(settings.autoplayDelayMs);
      if (!alive.current) return;
      s.play(edge);
      setFen(edge.toFen);
      setLastMove(edge.uci);
      setArrows([]);
    }
  }

  const strike = (fn: (f: Fight) => Fight) => setFight((f) => { if (!f) return f; const n = fn(f); fights?.set(n.key, n); return n; });

  async function onMove(uci: string) {
    const s = tr.current;
    if (!s?.quiz) return;
    const m = item.kind === 'mistake' ? item.m : null;
    const r = await s.answer(uci);
    if (r.kind === 'correct') {
      if (firstTry.current && fight && m) {
        sfx(fight.left === 1 ? 'break' : 'hit', settings.sound);
        if (fight.left > 0) onShield?.();
        strike(hitBoss);
        setFx({ uci: r.edge.uci, kind: 'hit', id: Date.now() });
      }
      setInteractive(false);
      setFen(r.edge.toFen);
      setLastMove(r.edge.uci);
      setArrows([]);
      setMsg({ kind: 'ok', text: `✓ ${r.edge.san}` });
      if (m) setNote(explainMistake(m));
      loop();
    } else if (r.kind === 'wrong') {
      if (firstTry.current) {
        failed.current = true;
        if (puzzle || m) resolve(false);
        if (fight && m) {
          sfx('miss', settings.sound);
          strike(missBoss);
          if (uci !== '0000') setFx({ uci, kind: 'miss', id: Date.now() });
        }
      }
      firstTry.current = false;
      setNonce((n) => n + 1);
      setArrows([...r.expected.map((x) => ({ uci: x.uci, brush: 'green' as const })), ...(uci === '0000' ? [] : [{ uci, brush: 'red' as const }])]);
      setMsg({ kind: 'bad', text: uci === '0000' ? t('train.itIs', { moves: r.expected.map((x) => x.san).join(t('train.or')) }) : t('train.wrong') });
      if (m) setNote(explainMistake(m));
    }
  }

  const head = title ?? (item.kind === 'mistake'
    ? item.last ? t('feed.lastGame') : t('feed.fromGames', { date: date(item.m.endTime, { day: 'numeric', month: 'long' }) })
    : item.kind === 'puzzle' ? `${skillName(item.skill)}${item.review ? ` · ${t('feed.review')}` : ''}` : t('feed.line'));

  return (
    <div class="feed-card card">
      <div class="feed-head">
        <span class={`feed-kind ${item.kind}`}>{head}</span>
        {clock !== null && !done && <span class={clock <= 5 ? 'feed-clock low' : 'feed-clock'}>{clock}s</span>}
      </div>
      {fight && <FightHud f={fight} />}
      <div class="feed-board">
        <Board fen={fen || START} orientation={orientation} interactive={interactive} onMove={onMove} lastMove={lastMove} arrows={arrows} blind={settings.blindMode} nonce={nonce} fx={fx} />
      </div>
      <div
        class="feed-info"
        onTouchStart={(e) => { touchY.current = e.touches[0].clientY; }}
        onTouchEnd={(e) => { if (done && touchY.current !== null && e.changedTouches[0].clientY - touchY.current < -60) onNext(); touchY.current = null; }}
      >
        {msg && <div class={`msg ${msg.kind}`}>{msg.text}</div>}
        {note && <div class="note">💡 {note}</div>}
        {done && puzzle && <div class="feed-after small">{[`${t('feed.puzzleRating', { n: puzzle.p.rating })}`, motifName(puzzle.p), after].filter(Boolean).join(' · ')}</div>}
        {interactive && <button class="text-btn" onClick={() => onMove('0000')}>{t('train.dontKnow')}</button>}
        {done && <button class="cta big" onClick={onNext}>{t('train.next')}</button>}
        {done && <p class="muted small center feed-swipe">{t('feed.swipe')}</p>}
      </div>
    </div>
  );
}

/** Fim da ronda: o resultado, o que mudou na ficha, os desafios e o que fazer a seguir. */
function Finish({ r, after, onMore }: { r: Round; after: Sheet; onMore: () => void }) {
  const { settings, go, tab } = useApp();
  const [o, setO] = useState<Overview | null>(null);
  useEffect(() => { loadOverview().then(setO); }, []);
  const changed = SKILLS.filter((s) => after.get(s)!.rating !== r.before.get(s)!.rating);
  const days = t('train.weekdays').split(' ');
  const today = new Date().getDay();
  const focus = o && focusRep(o, settings.focusRepId);
  const noAccount = !settings.chesscomUsername && !settings.lichessUsername;
  return (
    <div class="card feed-card feed-end">
      <div class="end-emoji">🔥</div>
      {o && <h2>{t('train.streakDays', { n: o.streak.days })}</h2>}
      {o && <div class="week">{o.streak.week.map((on, i) => <div key={i} class={on ? 'on' : ''}><span>{days[(today - 6 + i + 7) % 7]}</span><i /></div>)}</div>}
      <div class="end-stats">
        <div><b>{r.ok}/{r.total}</b><span>{t('train.firstTry')}</span></div>
        {r.shields > 0 && <div><b>{r.shields}</b><span>{t('feed.shields', { n: r.shields })}</span></div>}
      </div>
      {changed.length > 0 && (
        <ul class="feed-deltas">
          {changed.map((s) => {
            const d = after.get(s)!.rating - r.before.get(s)!.rating;
            return <li key={s}><span>{skillName(s)}</span><b class={d > 0 ? 'up' : 'down'}>{after.get(s)!.rating} ({signed(d)})</b></li>;
          })}
        </ul>
      )}
      <Hooks />
      {focus?.next && <button class="ghost big" onClick={() => go({ name: 'train', plan: { kind: 'lesson', repId: focus.rep.id } })}>{t('train.nextLine', { name: focus.next.name })}</button>}
      {noAccount && <button class="ghost big" onClick={() => tab({ name: 'games' })}>{t('feed.connect')}</button>}
      {o && !o.reps.length && <button class="ghost big" onClick={() => go({ name: 'add' })}>{t('feed.pickOpenings')}</button>}
      <button class="cta big" onClick={onMore}>{t('feed.more')}</button>
    </div>
  );
}
