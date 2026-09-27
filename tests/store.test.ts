import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { importPgn, allCards, loadGraph, addMove, removeMoveSubtree, putCard } from '../src/lib/store';
import { exportBackup, importBackup } from '../src/lib/backup';
import { gradeCard } from '../src/lib/srs';
import { START, applyMove } from '../src/lib/fen';

describe('store', () => {
  it('importa, deteta conflitos entre repertórios e reimporta mantendo o histórico', async () => {
    const r1 = await importPgn({ text: '1. e4 e5 2. Nf3 Nc6 3. Bb5 *', name: 'Ruy', color: 'white' });
    expect(r1.newCards).toBe(3);
    expect(r1.conflicts).toHaveLength(0);

    // treina o cartão 1.e4
    const cards = await allCards();
    const e4 = cards.find((c) => c.fen === START)!;
    await putCard(gradeCard(e4, true, 0.9));

    const r2 = await importPgn({ text: '1. e4 e5 2. Nf3 Nc6 3. Bc4 *', name: 'Ita', color: 'white' });
    expect(r2.conflicts).toHaveLength(1);

    // reimporta o Ruy com uma alteração no fim
    const r3 = await importPgn({ text: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 *', name: 'Ruy', color: 'white', replaceId: r1.repertoire.id });
    expect(r3.keptCards).toBe(3);
    expect(r3.newCards).toBe(1);
    const again = (await allCards()).find((c) => c.fen === START)!;
    expect(again.card.reps).toBe(1);

    const g = await loadGraph('white');
    expect(g.myEdges(applyMove(applyMove(applyMove(applyMove(START, 'e4')!.toFen, 'e5')!.toFen, 'Nf3')!.toFen, 'Nc6')!.toFen).map((e) => e.san).sort()).toEqual(['Bb5', 'Bc4']);
  });

  it('adiciona e remove lances; backup ida e volta', async () => {
    const r = await importPgn({ text: '1. d4 d5 *', name: 'QG', color: 'white' });
    const fen = applyMove(applyMove(START, 'd4')!.toFen, 'd5')!.toFen;
    const c4 = applyMove(fen, 'c4')!;
    await addMove(r.repertoire, { fen, uci: c4.uci, san: c4.san, toFen: c4.toFen, comment: '', nags: [], main: true, ply: 3, line: '1. d4 d5 2. c4' });
    let g = await loadGraph('white', r.repertoire.id);
    expect(g.myEdges(fen).map((e) => e.san)).toEqual(['c4']);
    const json = await exportBackup();
    expect(await removeMoveSubtree(r.repertoire.id, START, 'd2d4')).toBe(3);
    g = await loadGraph('white', r.repertoire.id);
    expect(g.edges(START)).toHaveLength(0);
    await importBackup(json);
    g = await loadGraph('white', r.repertoire.id);
    expect(g.myEdges(fen).map((e) => e.san)).toEqual(['c4']);
    const cards = await allCards();
    expect(cards.every((c) => c.card.due instanceof Date)).toBe(true);
  });
});
