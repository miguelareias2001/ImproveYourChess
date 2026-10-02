import { turnOf, type Color } from './fen';
import { advance, canReachSet, makeLine, nextStep, weightedPick, type LineCtx, type Step } from './drill';
import { cardKey, type Edge, type RepGraph } from './repertoire';
import { activeCardKeys, buildQueue, gradeCard, isNew, State, type QueueInfo } from './srs';
import type { SrsCard } from './types';

export interface SessionScope {
  colors: Color[];
  rootFen?: string; // RF-16
}

export interface SessionDeps {
  graphs: Record<Color, RepGraph>;
  cards: SrsCard[];
  newToday: number;
  newPerDay: number;
  retention: number;
  learnAheadMs?: number;
  now?: () => Date;
  /** Persistência (IndexedDB na app; memória nos testes). */
  save?: (c: SrsCard, correct: boolean, wasNew: boolean) => Promise<void> | void;
}

export type AnswerResult =
  | { kind: 'correct'; edge: Edge; graded: boolean }
  | { kind: 'wrong'; expected: Edge[]; graded: boolean }
  | { kind: 'ignored' };

export interface Quiz {
  fen: string;
  expected: Edge[];
  isNew: boolean; // todas as respostas são cartões novos → mostrar a solução
  opponentBlunder?: Edge; // último lance do adversário marcado como erro (? / ??) no PGN
}

/**
 * Sessão de drill sem UI (RNF-07): fila diária, linhas, avaliação das respostas e FSRS.
 * A UI só trata de animação/tempo e da escolha ponderada do adversário (que pode ir à rede).
 */
export class DrillSession implements Trainer {
  readonly cards = new Map<string, SrsCard>();
  private active = new Set<string>();
  private skip = new Set<string>();
  private newToday: number;
  color: Color = 'white';
  fen = '';
  ctx: LineCtx | null = null;
  quiz: Quiz | null = null;
  lastEdge: Edge | null = null;
  private wrong = false;
  stats = { answered: 0, correct: 0, wrong: 0 };

  constructor(private deps: SessionDeps, readonly scope: SessionScope) {
    for (const c of deps.cards) this.cards.set(c.key, c);
    for (const col of scope.colors) for (const k of activeCardKeys(deps.graphs[col], scope.rootFen)) this.active.add(k);
    this.newToday = deps.newToday;
  }

  private now() {
    return this.deps.now?.() ?? new Date();
  }

  graph(): RepGraph {
    return this.deps.graphs[this.color];
  }

  queue(): QueueInfo {
    const list: SrsCard[] = [];
    for (const k of this.active) {
      const c = this.cards.get(k);
      if (c && !this.skip.has(k)) list.push(c);
    }
    const depth = (c: SrsCard) => this.deps.graphs[turnOf(c.fen)].edges(c.fen).find((x) => x.uci === c.uci)?.ply ?? 99;
    return buildQueue(list, this.now(), this.deps.newPerDay - this.newToday, depth, this.deps.learnAheadMs ?? 20 * 60_000);
  }

  /** Prepara a próxima linha. false = sessão terminada. */
  startLine(): boolean {
    for (;;) {
      const q = this.queue();
      const target = q.due[0] ?? q.fresh[0];
      if (!target) return false;
      const color = turnOf(target.fen);
      const graph = this.deps.graphs[color];
      const queued = new Set([...q.due, ...q.fresh].filter((c) => turnOf(c.fen) === color).map((c) => c.fen));
      const root = this.scope.rootFen && graph.reachable(this.scope.rootFen).has(target.fen) ? this.scope.rootFen : undefined;
      const ctx = makeLine(graph, target.fen, queued, root);
      if (!ctx) { this.skip.add(target.key); continue; }
      this.color = color;
      this.ctx = ctx;
      this.fen = ctx.path[0]?.fen ?? target.fen;
      this.quiz = null;
      this.lastEdge = null;
      return true;
    }
  }

  /** Próximo passo da linha atual. Em 'quiz', prepara `this.quiz`. */
  step(): Step {
    const s = nextStep(this.graph(), this.fen, this.ctx!);
    if (s.type === 'quiz') {
      const cards = s.expected.map((x) => this.cards.get(cardKey(this.fen, x.uci))).filter((c): c is SrsCard => !!c);
      const last = this.lastEdge;
      this.quiz = {
        fen: this.fen,
        expected: s.expected,
        isNew: cards.length > 0 && cards.every(isNew),
        opponentBlunder: last && !last.mine && last.nags.some((n) => n === 2 || n === 4) ? last : undefined,
      };
      this.wrong = false;
    }
    return s;
  }

  /** Escolhe um lance do adversário com pesos (frequência real, se houver) — RF-13. */
  pickOpponent(options: Edge[], games?: Map<string, number>, rnd = Math.random): Edge {
    if (options.length === 1) return options[0];
    if (games && options.some((o) => (games.get(o.uci) ?? 0) > 0)) return weightedPick(options, (o) => (games.get(o.uci) ?? 0) + 1, rnd);
    return weightedPick(options, (o) => o.weight, rnd);
  }

  play(edge: Edge) {
    advance(this.ctx!, this.fen, edge);
    this.fen = edge.toFen;
    this.lastEdge = edge;
  }

  private async grade(c: SrsCard, correct: boolean) {
    const wasNew = isNew(c);
    const upd = gradeCard(c, correct, this.deps.retention, this.now());
    this.cards.set(upd.key, upd);
    if (wasNew) this.newToday++;
    await this.deps.save?.(upd, correct, wasNew);
  }

  /** Resposta do utilizador (RF-12): certo avança; errado reagenda e obriga a jogar o correto. */
  async answer(uci: string): Promise<AnswerResult> {
    const q = this.quiz;
    const ctx = this.ctx;
    if (!q || !ctx) return { kind: 'ignored' };
    const queued = ctx.queued.has(q.fen);
    const match = q.expected.find((x) => x.uci === uci);
    if (match) {
      this.quiz = null;
      const c = this.cards.get(cardKey(q.fen, match.uci));
      const graded = !this.wrong && !!c && queued;
      if (graded) {
        const wasNew = isNew(c!);
        await this.grade(c!, true);
        this.stats.answered++;
        if (!wasNew) this.stats.correct++;
      }
      ctx.queued.delete(q.fen);
      ctx.canReach = canReachSet(this.graph(), ctx.queued);
      this.play(match);
      return { kind: 'correct', edge: match, graded };
    }
    let graded = false;
    if (!this.wrong) {
      this.wrong = true;
      const c = q.expected.map((x) => this.cards.get(cardKey(q.fen, x.uci))).find((x): x is SrsCard => !!x);
      if (c && queued) {
        await this.grade(c, false);
        this.stats.answered++;
        this.stats.wrong++;
        graded = true;
      }
    }
    return { kind: 'wrong', expected: q.expected, graded };
  }
}

/** O que o ecrã de treino precisa de uma sessão (revisão FSRS ou linha fixa de uma lição). */
export interface Trainer {
  color: Color;
  fen: string;
  quiz: Quiz | null;
  startLine(): boolean;
  step(): Step;
  pickOpponent(options: Edge[], games?: Map<string, number>, rnd?: () => number): Edge;
  play(edge: Edge): void;
  answer(uci: string): Promise<AnswerResult>;
}

export interface LineDeps {
  cards: SrsCard[];
  retention: number;
  now?: () => Date;
  save?: SessionDeps['save'];
}

/**
 * Uma linha fixa de uma lição, jogada uma vez. `guided`: os teus lances novos aparecem com seta;
 * `recall`: a mesma linha de memória. Cartões novos, em aprendizagem ou em atraso são avaliados;
 * os que ainda não venceram só contam se errares (esqueceste-te).
 */
export class LineSession implements Trainer {
  readonly cards = new Map<string, SrsCard>();
  readonly color: Color;
  fen: string;
  quiz: Quiz | null = null;
  private i = 0;
  private started = false;
  private wrong = false;
  private lastEdge: Edge | null = null;

  constructor(private deps: LineDeps, readonly edges: Edge[], readonly mode: 'guided' | 'recall') {
    for (const c of deps.cards) this.cards.set(c.key, c);
    const first = edges[0];
    this.fen = first?.fen ?? '';
    const own = edges.find((e) => e.mine);
    this.color = own ? turnOf(own.fen) : first && turnOf(first.fen) === 'white' ? 'black' : 'white';
  }

  private now() {
    return this.deps.now?.() ?? new Date();
  }

  startLine(): boolean {
    if (this.started || !this.edges.length) return false;
    this.started = true;
    return true;
  }

  step(): Step {
    const e = this.edges[this.i];
    if (!e) return { type: 'end' };
    if (!e.mine) return { type: 'opponent', options: [e] };
    const c = this.cards.get(cardKey(e.fen, e.uci));
    const last = this.lastEdge;
    this.quiz = {
      fen: e.fen,
      expected: [e],
      isNew: this.mode === 'guided' && !!c && isNew(c),
      opponentBlunder: last && !last.mine && last.nags.some((n) => n === 2 || n === 4) ? last : undefined,
    };
    this.wrong = false;
    return { type: 'quiz', expected: [e] };
  }

  pickOpponent(options: Edge[]): Edge {
    return options[0];
  }

  play(edge: Edge) {
    this.i++;
    this.fen = edge.toFen;
    this.lastEdge = edge;
  }

  private gradable(c: SrsCard, correct: boolean): boolean {
    if (isNew(c) || c.card.state !== State.Review) return true;
    return !correct || new Date(c.card.due) <= this.now();
  }

  private async grade(c: SrsCard, correct: boolean): Promise<boolean> {
    if (!this.gradable(c, correct)) return false;
    const wasNew = isNew(c);
    const upd = gradeCard(c, correct, this.deps.retention, this.now());
    this.cards.set(upd.key, upd);
    await this.deps.save?.(upd, correct, wasNew);
    return true;
  }

  async answer(uci: string): Promise<AnswerResult> {
    const q = this.quiz;
    if (!q) return { kind: 'ignored' };
    const e = q.expected[0];
    const c = this.cards.get(cardKey(e.fen, e.uci));
    if (uci === e.uci) {
      this.quiz = null;
      const graded = !this.wrong && !!c && (await this.grade(c, true));
      this.play(e);
      return { kind: 'correct', edge: e, graded };
    }
    let graded = false;
    if (!this.wrong) {
      this.wrong = true;
      if (c) graded = await this.grade(c, false);
    }
    return { kind: 'wrong', expected: q.expected, graded };
  }
}
