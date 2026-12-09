import { buildLessons, lessonStatuses, nextLesson, type Lesson, type LessonStatus } from './lessons';
import { activeCardKeys, isNew, State } from './srs';
import { trainedWeek } from './stats';
import { RepGraph } from './repertoire';
import { allCards, getRepMoves, listRepertoires, newIntroducedToday, weekLogs } from './store';
import type { Repertoire, SrsCard } from './types';

/** Tudo o que o ecrã inicial e o de uma abertura mostram, calculado de uma vez. */
export interface RepOverview {
  rep: Repertoire;
  lessons: Lesson[];
  statuses: LessonStatus[];
  next?: Lesson;
  learned: number; // teus lances em revisão de longo prazo
  total: number;
  due: number;
  previewFen: string;
}

export interface Overview {
  reps: RepOverview[];
  cards: Map<string, SrsCard>;
  dueTotal: number;
  newToday: number;
  week: boolean[]; // treino em cada um dos últimos 7 dias
}

const isDue = (c: SrsCard, now: Date) => !isNew(c) && (new Date(c.card.due) <= now || c.priority > 0);

/** Com `repId`, só essa abertura (o ecrã de uma abertura não precisa das outras). */
export async function loadOverview(repId?: string, now = new Date()): Promise<Overview> {
  const [all, list, newToday, logs] = await Promise.all([listRepertoires(), allCards(), newIntroducedToday(), weekLogs(now)]);
  const reps = all.filter((r) => !repId || r.id === repId);
  const moves = await Promise.all(reps.map((r) => getRepMoves(r.id)));
  const cards = new Map(list.map((c) => [c.key, c]));
  const dueKeys = new Set<string>();
  const out: RepOverview[] = [];
  for (const [i, rep] of reps.entries()) {
    const graph = new RepGraph(rep.color, moves[i], [rep.rootFen]);
    const keys = activeCardKeys(graph);
    let learned = 0;
    let due = 0;
    for (const k of keys) {
      const c = cards.get(k);
      if (!c) continue;
      if (c.card.state === State.Review) learned++;
      if (isDue(c, now)) { due++; dueKeys.add(k); }
    }
    const lessons = buildLessons(graph, rep.rootFen, rep.variants);
    const first = lessons[0]?.edges ?? [];
    out.push({
      rep,
      lessons,
      statuses: lessonStatuses(lessons, cards),
      next: nextLesson(lessons, cards),
      learned,
      total: keys.size,
      due,
      previewFen: first.length ? first[Math.min(first.length, 6) - 1].toFen : rep.rootFen,
    });
  }
  return { reps: out, cards, dueTotal: dueKeys.size, newToday, week: trainedWeek(logs, now) };
}

/** Abertura de onde sai a próxima lição: a escolhida, senão a mais avançada que ainda tem lições, senão a primeira. */
export function focusRep(o: Overview, focusId?: string): RepOverview | undefined {
  const open = o.reps.filter((r) => r.next);
  return open.find((r) => r.rep.id === focusId) ?? [...open].sort((a, b) => b.learned - a.learned)[0];
}
