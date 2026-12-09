import { describe, expect, it } from 'vitest';
import type { FeedItem } from '../src/lib/feed';
import { insertMine, mineNow } from '../src/lib/feedInsert';
import type { Mistake } from '../src/lib/types';

const m = (key: string) => ({ key }) as Mistake;
const line: FeedItem = { kind: 'line' };

describe('exercícios das tuas partidas no Hoje sem esperar pela ronda seguinte', () => {
  it('a última partida primeiro, sem repetidos nem já vistos, no máximo 3', () => {
    expect(mineNow([m('a'), m('b')], [m('b'), m('c'), m('d'), m('e')], new Set(['c'])).map((x) => x.key)).toEqual(['a', 'b', 'd']);
  });

  it('entram a seguir à posição atual, sem mexer no que já fizeste', () => {
    const items = [line, line, line];
    const out = insertMine(items, 1, [m('a'), m('b')])!;
    expect(out.map((x) => x.kind)).toEqual(['line', 'line', 'mistake', 'mistake', 'line']);
  });

  it('não mexe numa ronda que já os tem, acabada ou sem nada novo', () => {
    expect(insertMine([{ kind: 'mistake', m: m('x') }, line], 0, [m('a')])).toBeNull();
    expect(insertMine([line], 1, [m('a')])).toBeNull();
    expect(insertMine([line], 0, [])).toBeNull();
  });
});
