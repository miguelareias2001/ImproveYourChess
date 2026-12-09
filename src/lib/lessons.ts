import { san, t } from './i18n';
import { cardKey, type Edge, type RepGraph } from './repertoire';
import { isNew, scheduler, State } from './srs';
import type { SrsCard, Variant } from './types';

/**
 * Lições de uma abertura (o "caminho" ao estilo Lotus): cada lição é uma linha completa desde a raiz,
 * por ordem de frequência (probabilidade de a encontrares), e ensina os teus lances dessa linha
 * que ainda não apareceram numa lição anterior — no máximo `MAX_NEW` de cada vez.
 */
export interface Lesson {
  id: string;
  name: string; // variante com nome (Explorer) ou "Linha principal"
  tail: string; // últimos lances da linha, para mostrar
  edges: Edge[]; // caminho desde a raiz
  newKeys: string[]; // cartões ensinados nesta lição
  keys: string[]; // todos os teus cartões na linha
  level: number; // nível de teoria (0 = montagem inicial; os seguintes vêm depois, mais fundo)
}

const MAX_NEW = 4;

interface RawLine { edges: Edge[]; p: number }

/** Linhas raiz→folha de uma árvore de cobertura (BFS: cada posição expande-se uma só vez), com a probabilidade, só com lances até `level`. */
function lines(graph: RepGraph, root: string, level: number): RawLine[] {
  const out: RawLine[] = [];
  const seen = new Set([root]);
  const queue: { fen: string; path: Edge[]; p: number }[] = [{ fen: root, path: [], p: 1 }];
  for (let i = 0; i < queue.length; i++) {
    const { fen, path, p } = queue[i];
    const edges = graph.edges(fen).filter((e) => e.level <= level);
    if (!edges.length) { if (path.length) out.push({ edges: path, p }); continue; }
    const total = edges.reduce((a, e) => a + (e.mine ? 1 : Math.max(1, e.weight)), 0);
    for (const e of edges) {
      const q = p * (e.mine ? 1 / edges.length : Math.max(1, e.weight) / total);
      if (seen.has(e.toFen)) { out.push({ edges: [...path, e], p: q }); continue; }
      seen.add(e.toFen);
      queue.push({ fen: e.toFen, path: [...path, e], p: q });
    }
  }
  return out;
}

/** Nome de uma linha sem variante com nome: o último lance do adversário que sai da linha principal ("com 3...Nf6"). */
function branchName(graph: RepGraph, edges: Edge[]): string {
  for (let i = edges.length - 1; i >= 0; i--) {
    const e = edges[i];
    if (e.mine || graph.edges(e.fen)[0] === e) continue;
    const n = Math.ceil(e.ply / 2);
    return t('lessons.against', { move: san(`${e.ply % 2 ? `${n}.` : `${n}...`}${e.san}`) });
  }
  return t('lessons.mainLine');
}

/** Fim da linha para mostrar: os últimos ~4 lances, a começar num número de lance. */
function tailOf(edges: Edge[]): string {
  const last = edges[edges.length - 1];
  if (!last) return '';
  const parts = last.line.split(' ');
  if (parts.length <= 9) return last.line;
  let i = parts.length - 7;
  while (i > 0 && !/^\d+\.+$/.test(parts[i])) i--;
  return `… ${parts.slice(i).join(' ')}`;
}

/** Lições nível a nível: primeiro a teoria inicial por frequência, depois o que cada nível seguinte acrescentou. */
export function buildLessons(graph: RepGraph, root: string, variants: Variant[] = []): Lesson[] {
  const names = new Map(variants.map((v) => [v.fen, v.name]));
  let top = 0;
  for (const edges of graph.byFen.values()) for (const e of edges) top = Math.max(top, e.level);
  const taught = new Set<string>();
  const out: Lesson[] = [];
  for (let level = 0; level <= top; level++) out.push(...levelLessons(graph, root, level, names, taught));
  return out;
}

function levelLessons(graph: RepGraph, root: string, level: number, names: Map<string, string>, taught: Set<string>): Lesson[] {
  const sorted = lines(graph, root, level).sort((a, b) => b.p - a.p || a.edges.length - b.edges.length);
  const out: Lesson[] = [];
  for (const l of sorted) {
    const mine = l.edges.filter((e) => e.mine).map((e) => cardKey(e.fen, e.uci));
    let fresh = mine.filter((k) => !taught.has(k));
    let part = 0;
    while (fresh.length) {
      const chunk = fresh.slice(0, MAX_NEW);
      fresh = fresh.slice(MAX_NEW);
      // a lição vai até ao último lance novo do bloco (as continuações vêm a seguir)
      const lastKey = chunk[chunk.length - 1];
      const edges = fresh.length ? l.edges.slice(0, l.edges.findIndex((e) => e.mine && cardKey(e.fen, e.uci) === lastKey) + 1) : l.edges;
      const last = edges[edges.length - 1];
      for (const k of chunk) taught.add(k);
      let name = branchName(graph, edges);
      for (const e of edges) name = names.get(e.toFen) ?? name;
      out.push({
        id: `${last.fen}|${last.uci}#${part}`,
        name: part ? t('lessons.continued', { name }) : name,
        tail: tailOf(edges),
        edges,
        newKeys: chunk,
        keys: edges.filter((e) => e.mine).map((e) => cardKey(e.fen, e.uci)),
        level,
      });
      part++;
    }
  }
  return out;
}

export type LessonStatus = 'done' | 'current' | 'locked';

export function lessonLearned(l: Lesson, cards: Map<string, SrsCard>): boolean {
  return l.newKeys.every((k) => { const c = cards.get(k); return !!c && !isNew(c); });
}

/** Domínio (0..1): parte dos teus lances da linha já em revisão de longo prazo. */
export function lessonMastery(l: Lesson, cards: Map<string, SrsCard>): number {
  if (!l.keys.length) return 0;
  return l.keys.filter((k) => cards.get(k)?.card.state === State.Review).length / l.keys.length;
}

/** Estado de cada lição: feitas, a primeira por fazer é a atual, o resto está bloqueado. */
export function lessonStatuses(lessons: Lesson[], cards: Map<string, SrsCard>): LessonStatus[] {
  let current = false;
  return lessons.map((l) => {
    if (lessonLearned(l, cards)) return 'done';
    if (!current) { current = true; return 'current'; }
    return 'locked';
  });
}

export function nextLesson(lessons: Lesson[], cards: Map<string, SrsCard>): Lesson | undefined {
  return lessons.find((l) => !lessonLearned(l, cards));
}

/**
 * Linhas antigas a recapitular logo a seguir a uma lição nova (intercalar): das lições já aprendidas
 * da mesma abertura, as `n` mais frágeis (menor probabilidade de te lembrares, pelo FSRS), por ordem baralhada.
 * Uma linha cortada em blocos conta uma vez (o bloco mais longo); as que a lição atual já cobre ficam de fora.
 */
export function recapLessons(lessons: Lesson[], current: Lesson, cards: Map<string, SrsCard>, retention: number, now = new Date(), n = 3, rnd = Math.random): Lesson[] {
  const own = new Set(current.keys);
  const learned = lessons.filter((l) => l.id !== current.id && lessonLearned(l, cards) && l.keys.some((k) => !own.has(k)));
  const prefixOf = (a: Lesson, b: Lesson) => b.edges.length > a.edges.length && a.edges.every((e, i) => b.edges[i] === e);
  const f = scheduler(retention);
  const recall = (l: Lesson) => Math.min(...l.keys.map((k) => { const c = cards.get(k); return c?.card.last_review ? f.get_retrievability(c.card, now, false) : 1; }));
  const picked = learned
    .filter((l) => !learned.some((m) => prefixOf(l, m)))
    .map((l) => ({ l, r: recall(l) }))
    .sort((a, b) => a.r - b.r)
    .slice(0, n)
    .map((x) => x.l);
  for (let i = picked.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [picked[i], picked[j]] = [picked[j], picked[i]];
  }
  return picked;
}
