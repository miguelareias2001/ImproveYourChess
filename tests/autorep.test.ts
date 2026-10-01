import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { buildAutoRepertoires, buildTree, groupTree, type Lookup } from '../src/lib/autorep';
import { applyMove, START } from '../src/lib/fen';
import { cardKey } from '../src/lib/repertoire';
import { allCards, listRepertoires } from '../src/lib/store';
import type { ChessComGameRecord } from '../src/lib/types';

const after = (...sans: string[]) => sans.reduce((f, s) => applyMove(f, s)!.toFen, START);

/** Cloud eval fictícia: melhor lance por posição; Explorer com nomes de abertura. */
const BEST: Record<string, string> = {
  [START]: 'e2e4',
  [after('e4', 'c5')]: 'g1f3',
  [after('e4', 'e5')]: 'g1f3',
  [after('e4', 'e5', 'Nf3', 'Nc6')]: 'f1b5',
};
const NAMES: Record<string, string> = {
  [after('e4', 'c5')]: 'Sicilian Defense',
  [after('e4', 'e5')]: "King's Pawn Game",
  [after('e4', 'e5', 'Nf3', 'Nc6', 'Bb5')]: 'Ruy Lopez',
  [after('e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6')]: 'Ruy Lopez: Morphy Defense',
};
const EXPLORER: Record<string, { uci: string; games: number }[]> = {
  [after('e4', 'e5', 'Nf3', 'Nc6', 'Bb5')]: [{ uci: 'a7a6', games: 900 }, { uci: 'g8f6', games: 100 }],
};
const lookup: Lookup = async (fen) => ({ best: BEST[fen], moves: EXPLORER[fen] ?? [], name: NAMES[fen] });

/** Tu de brancas: jogas sempre 1.e4 (e às vezes 2.Bc4, que não é o melhor); adversários: 1...c5 e 1...e5 2...Nc6. */
function records(): ChessComGameRecord[] {
  const out: ChessComGameRecord[] = [];
  const opp = (...sans: string[]) => sans.map((s, i) => {
    const before = after(...sans.slice(0, i).flatMap((x, j) => [MY[j], x]), MY[i]);
    return `${before}|${applyMove(before, s)!.uci}`;
  });
  const MY = ['e4', 'Nf3'];
  for (let i = 0; i < 6; i++) out.push({ url: `a${i}`, endTime: 0, color: 'white', result: 'win', opening: '', lastBookLine: '', oppMoves: opp('e5', 'Nc6') });
  for (let i = 0; i < 4; i++) out.push({ url: `b${i}`, endTime: 0, color: 'white', result: 'win', opening: '', lastBookLine: '', oppMoves: opp('c5') });
  return out;
}

describe('repertórios automáticos', () => {
  it('teus lances = melhor; adversário = as tuas partidas e, fora delas, o Explorer', async () => {
    const recs = records();
    const { opponentMoveCounts } = await import('../src/lib/chesscom');
    const tree = await buildTree('white', opponentMoveCounts(recs), recs.length, lookup);
    const lines = tree.moves.map((m) => m.line);
    expect(lines).toContain('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6');
    expect(lines).not.toContain('1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6'); // 10 partidas × 10% = 1 < mínimo
    expect(lines).toContain('1. e4 c5 2. Nf3');
    const groups = groupTree('white', tree);
    expect(groups.map((g) => g.name)).toEqual(["King's Pawn Game", 'Sicilian Defense']);
    expect(groups[0].variants.map((v) => v.name)).toEqual(['Ruy Lopez', 'Ruy Lopez: Morphy Defense']);
    expect(groups[1].moves.every((m) => !m.line.includes('e5'))).toBe(true);
  });

  it('grava os repertórios, cria cartões e mantém o histórico ao reconstruir', async () => {
    expect(await buildAutoRepertoires(records(), lookup)).toBe(2);
    const reps = await listRepertoires();
    expect(reps.filter((r) => r.source === 'auto')).toHaveLength(2);
    const k = cardKey(after('e4', 'e5', 'Nf3', 'Nc6'), 'f1b5');
    const card = (await allCards()).find((c) => c.key === k)!;
    expect(card).toBeTruthy();
    // sem partidas de c5 a abertura desaparece; a outra mantém id e cartões
    const only = records().filter((r) => r.url.startsWith('a'));
    expect(await buildAutoRepertoires(only, lookup)).toBe(1);
    expect((await listRepertoires()).filter((r) => r.source === 'auto').map((r) => r.name)).toEqual(["King's Pawn Game"]);
    expect((await allCards()).find((c) => c.key === k)).toEqual(card);
  });
});
