import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { importPgn, allCards, loadGraph, addMove, removeMoveSubtree, putCard, weekLogs } from '../src/lib/store';
import { db, getSettings, saveSettings } from '../src/lib/db';
import { pruneCache } from '../src/lib/http';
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

describe('dados que crescem', () => {
  it('o treino da semana só lê os últimos 7 dias', async () => {
    const d = await db();
    await d.clear('reviews');
    const now = new Date(2026, 9, 2, 12);
    const at = (back: number) => new Date(2026, 9, 2 - back, 10).getTime();
    for (const back of [0, 1, 2, 5, 40, 41]) await d.add('reviews', { cardKey: 'k', ts: at(back), correct: true, wasNew: false });
    for (const back of [6, 7]) await d.add('reviews', { cardKey: 'k', ts: at(back), correct: true, wasNew: false });
    expect((await weekLogs(now)).map((l) => l.ts).sort()).toEqual([at(6), at(5), at(2), at(1), at(0)]);
  });

  it('a cache do Lichess perde as posições antigas', async () => {
    const d = await db();
    await d.put('cache', { key: 'eval|old', ts: 0, data: 1 });
    await d.put('cache', { key: 'eval|new', ts: 1000, data: 1 });
    await d.put('cache', { key: 'cc|old', ts: 0, data: 1 });
    await pruneCache('eval|', 500, 1200);
    expect((await d.getAllKeys('cache')).sort()).toEqual(['cc|old', 'eval|new']);
  });

  it('restaurar um backup mantém o Lichess ligado e ignora definições estragadas', async () => {
    await saveSettings({ ...(await getSettings()), lichessToken: 'lip_meu' });
    const json = JSON.parse(await exportBackup());
    json.kv = [['settings', { newPerDay: 'x', ratings: 5, lichessToken: 'lip_outro', blindMode: true }]];
    await importBackup(JSON.stringify(json));
    const s = await getSettings();
    expect(s).toMatchObject({ lichessToken: 'lip_meu', newPerDay: 10, blindMode: true });
    expect(Array.isArray(s.ratings)).toBe(true);
  });

  it('um backup antigo com a expedição e as posições vistas restaura sem erros', async () => {
    const json = JSON.parse(await exportBackup());
    json.kv = [...json.kv, ['nemesis', { version: 1, seen: ['a'] }], ['seen-positions', ['x']]];
    await importBackup(JSON.stringify(json));
    expect(await (await db()).get('kv', 'seen-positions')).toEqual(['x']);
  });

  it('um backup antigo com chefes e som restaura sem erros: os chefes ficam na base, o som sai', async () => {
    const json = JSON.parse(await exportBackup());
    json.boss = [{ key: 'tactic|', duel: [true], updatedAt: 1 }];
    json.kv = [['settings', { blindMode: true, sound: false }]];
    await importBackup(JSON.stringify(json));
    expect(await (await db()).get('boss', 'tactic|')).toMatchObject({ duel: [true] });
    expect(await getSettings()).not.toHaveProperty('sound');
    await (await db()).put('kv', { blindMode: true, sound: true }, 'settings'); // gravado por uma versão antiga
    expect(await getSettings()).toMatchObject({ blindMode: true });
  });

  it('um backup sem exercícios das partidas volta a pôr as partidas por analisar', async () => {
    const json = JSON.parse(await exportBackup());
    delete json.mistake;
    json.games = [{ url: 'g1', analysed: 1 }];
    await importBackup(JSON.stringify(json));
    expect((await (await db()).get('games', 'g1'))?.analysed).toBeUndefined();
  });
});
