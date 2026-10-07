import type { Step } from './drill';
import { applyMove, turnOf, type Color } from './fen';
import { ending } from './play';
import type { Edge } from './repertoire';
import { looseEdge, type AnswerResult, type Quiz, type Trainer } from './session';

/**
 * Problemas offline (`public/puzzles.txt`, gerado por `scripts/puzzles.mjs` da base de problemas do Lichess, CC0):
 * uma linha por problema, "id fen lances rating competência motivo" separados por tabs. A FEN é a posição antes do
 * lance do adversário (o primeiro dos lances); depois alternam o teu lance e a resposta.
 */
export type Skill = 'tactic' | 'calc' | 'endgame' | 'opening' | 'safety' | 'time';
/** As competências que têm problemas próprios; a gestão do tempo usa os de tática com relógio. */
export type PackSkill = Exclude<Skill, 'time'>;

export interface Puzzle {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  skill: PackSkill;
  motif: string; // tema do Lichess (`puzzle.motif.*`), vazio se nenhum dos conhecidos
}

export type Pack = Map<PackSkill, Puzzle[]>;

export function parsePack(text: string): Pack {
  const pack: Pack = new Map();
  for (const line of text.split('\n')) {
    const [id, fen, moves, rating, skill, motif] = line.split('\t');
    if (!moves) continue;
    const s = skill as PackSkill;
    let list = pack.get(s);
    if (!list) pack.set(s, (list = []));
    list.push({ id, fen, moves: moves.split(' '), rating: +rating, skill: s, motif: motif ?? '' });
  }
  return pack;
}

let loading: Promise<Pack> | undefined;

/** Os problemas, descarregados no primeiro pedido (ficam na cache do service worker); se falhar, tenta de novo no pedido seguinte. */
export function puzzlePack(): Promise<Pack> {
  return (loading ??= fetch(new URL('puzzles.txt', document.baseURI))
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    })
    .then(parsePack)
    .catch((e) => {
      loading = undefined;
      throw e;
    }));
}

/** Janelas de procura à volta do rating pretendido: a primeira com problemas por ver decide. */
const WINDOWS = [75, 150, 300];

/** Um problema por ver de `skill` perto de `target`, à sorte dentro da janela; sem nada perto, o mais próximo. */
export function pickPuzzle(pack: Pack, skill: PackSkill, target: number, seen: Set<string>, rnd = Math.random): Puzzle | undefined {
  const fresh = (pack.get(skill) ?? []).filter((p) => !seen.has(p.id));
  for (const w of WINDOWS) {
    const near = fresh.filter((p) => Math.abs(p.rating - target) <= w);
    if (near.length) return near[Math.floor(rnd() * near.length)];
  }
  return fresh.reduce<Puzzle | undefined>((a, p) => (!a || Math.abs(p.rating - target) < Math.abs(a.rating - target) ? p : a), undefined);
}

/** Lances que faltam ao resolvedor (para o relógio da gestão do tempo). */
export const solverMoves = (p: Puzzle) => Math.floor(p.moves.length / 2);

/**
 * Um problema no ecrã de treino: o lance do adversário e as respostas jogam-se sozinhos, os teus são perguntas.
 * No último lance aceita outro mate. O resultado (`failed`) grava-o quem chama.
 */
export class PuzzleSession implements Trainer {
  readonly color: Color;
  fen: string;
  lastMove?: string;
  quiz: Quiz | null = null;
  failed = false;
  private i = 0;
  private started = false;

  constructor(readonly puzzle: Puzzle) {
    this.fen = puzzle.fen;
    this.color = turnOf(puzzle.fen) === 'white' ? 'black' : 'white';
  }

  get done() {
    return this.i >= this.puzzle.moves.length;
  }

  startLine(): boolean {
    if (this.started) return false;
    this.started = true;
    return true;
  }

  step(): Step {
    const uci = this.puzzle.moves[this.i];
    if (!uci) return { type: 'end' };
    const edge = looseEdge(this.fen, uci, this.i);
    if (this.i % 2 === 0) return { type: 'auto', edge };
    this.quiz = { fen: this.fen, expected: [edge], isNew: false };
    return { type: 'quiz', expected: [edge] };
  }

  pickOpponent(options: Edge[]): Edge {
    return options[0];
  }

  play(edge: Edge) {
    this.i++;
    this.fen = edge.toFen;
    this.lastMove = edge.uci;
  }

  async answer(uci: string): Promise<AnswerResult> {
    const q = this.quiz;
    if (!q) return { kind: 'ignored' };
    const last = this.i === this.puzzle.moves.length - 1;
    const alt = last && uci !== '0000' ? applyMove(q.fen, uci) : null;
    const match = q.expected.find((e) => e.uci === uci) ?? (alt && ending(alt.toFen, this.color) === 'win' ? looseEdge(q.fen, alt.uci, this.i) : undefined);
    if (match) {
      this.quiz = null;
      this.play(match);
      return { kind: 'correct', edge: match, graded: false };
    }
    this.failed = true;
    return { kind: 'wrong', expected: q.expected, graded: false };
  }
}
