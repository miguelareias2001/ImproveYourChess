import { useEffect, useRef, useState } from 'preact/hooks';
import { useApp } from '../app';
import { Board, type Arrow } from '../components/Board';
import { Devourer } from '../components/Devourer';
import { stockfish } from '../lib/engine';
import { applyMove, posFromFen, turnOf, uciToSan, normalizeFen } from '../lib/fen';
import { advance, choosePath, currentEncounter, changeEncounter, linePositions, predict, useHint, judgeSafety, type Campaign, type Encounter } from '../lib/expedition';
import { commitCampaign, loadCampaign, startExpedition, knownPositions } from '../lib/expeditionStore';
import { puzzlePack, type Pack } from '../lib/puzzles';
import { date, t, type Key } from '../lib/i18n';
import { sfx } from '../lib/sfx';

const STAGES: Key[] = Array.from({ length: 8 }, (_, i) => `nemesis.stage${i}` as Key);
function notation(fen: string, line: string[]) {
  const out: string[] = [];
  for (const uci of line) { const m = applyMove(fen, uci); if (!m) break; out.push(m.san); fen = m.toFen; }
  return out.join(' → ');
}

export function ExpeditionEntry() {
  const { go, dataVersion } = useApp();
  const [c, setC] = useState<Campaign | null>(null);
  useEffect(() => { loadCampaign().then(setC); }, [dataVersion]);
  return <section class="exp-entry">
    <div class="exp-entry-art"><Devourer large phase={c?.masteryAt ? 1 : 0} /></div>
    <div class="exp-entry-copy"><h1>{t('nemesis.name')}</h1><h2>{t('nemesis.chapter')}</h2>
      <p>{t('nemesis.intro')}</p><p class="small">{t('nemesis.chapterHelp')}</p>
      {c?.masteryAt && <div class="exp-earned">◇ {t('nemesis.wonBefore')}</div>}
      <button class="cta big" onClick={() => go({ name:'expedition' })}>{t(c?.run?.status === 'active' ? 'nemesis.resume' : 'nemesis.start')}</button>
    </div>
  </section>;
}

export function ExpeditionView() {
  const { settings, back, bump, tab } = useApp();
  const [c, setC] = useState<Campaign | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'engine' | 'save' | null>(null);
  const [nonce, setNonce] = useState(0);
  const [victim, setVictim] = useState('');
  const [loss, setLoss] = useState('');
  const [inspectAt, setInspectAt] = useState<number | null>(null);
  const [hintMove, setHintMove] = useState('');
  const [pendingMove, setPendingMove] = useState<string | null>(null);
  const [mood, setMood] = useState<'idle' | 'hit' | 'miss'>('idle');
  const lock = useRef(false);
  const alive = useRef(true);
  const packRef = useRef<Pack | null>(null);
  const cRef = useRef<Campaign | null>(null);
  const setCampaign = (next: Campaign) => { cRef.current = next; if (alive.current) setC(next); };
  const evaluate = (fen: string) => stockfish().analyse(fen, { nodes:200000 });
  const effect = (ok: boolean, end = false) => {
    if (!alive.current) return;
    setMood(ok ? 'hit' : 'miss');
    sfx(end ? ok ? 'win' : 'lose' : ok ? 'hit' : 'miss', settings.sound);
  };

  async function work(fn: () => Promise<void>, engine = false) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try { await fn(); }
    catch { if (alive.current) { setError(engine ? 'engine' : 'save'); setNonce((n) => n+1); try { setCampaign(await loadCampaign()); } catch { /* Keep the last verified checkpoint. */ } } }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  async function save(next: Campaign, grade?: boolean) {
    const saved = await commitCampaign(cRef.current!, next, settings.desiredRetention, grade);
    setCampaign(saved);
    return saved;
  }
  async function start() {
    await work(async () => {
      const previous = await loadCampaign();
      setCampaign(await startExpedition(previous, settings, packRef.current));
      setInspectAt(null); setHintMove(''); setMood('idle'); setPendingMove(null);
      bump();
    });
  }
  useEffect(() => {
    alive.current = true;
    work(async () => {
      try { packRef.current = await puzzlePack(); } catch { packRef.current = null; }
      const saved = await loadCampaign();
      setCampaign(saved.run ? saved : await startExpedition(saved, settings, packRef.current));
    });
    return () => { alive.current = false; };
  }, []);
  useEffect(() => { setVictim(''); setLoss(''); setHintMove(''); setInspectAt(null); setMood('idle'); setPendingMove(null); }, [c?.run?.id, c?.run?.cursor]);

  async function onMove(uci: string) {
    const state = cRef.current, e = state && currentEncounter(state);
    if (!state?.run || !e || !['move','continue'].includes(e.phase)) return;
    setPendingMove(uci);
    await work(async () => {
      const verdict = await judgeSafety(e.fen, uci, evaluate);
      let next: Campaign;
      if (!verdict.ok) {
        const bad: Encounter = { ...e, failed:true, phase:'feedback', feedback:{ reason:'move', ok:false, line:verdict.line, fen:e.fen, loss:verdict.loss } };
        next = changeEncounter(state, bad);
        next.seen = [...new Set([...next.seen, ...linePositions(e.fen,verdict.line)])];
        await save(next, e.review ? false : undefined);
        setInspectAt(0); setNonce((n) => n + 1); effect(false);
      } else if (((e.boss && state.run!.cursor === 7 && e.phase === 'move') || (e.review && e.moves.length / 2 + 1 < (e.review.movesLeft ?? 1))) && verdict.reply.pv[0]) {
        const response = applyMove(verdict.toFen,verdict.reply.pv[0]);
        if (!response) throw new Error('Illegal engine continuation');
        const known = await knownPositions(packRef.current);
        const fresh = e.fresh && !known.has(response.toFen);
        next = changeEncounter(state, { ...e, fresh, phase:'continue', fen:response.toFen, moves:[...e.moves,uci,verdict.reply.pv[0]] });
        next.seen = [...new Set([...next.seen,normalizeFen(verdict.toFen),response.toFen])];
        await save(next); effect(true);
      } else {
        next = changeEncounter(state, { ...e, phase:'complete', fen:verdict.toFen, moves:[...e.moves,uci], proof:e.boss && e.fresh && !e.failed && !e.helped,
          feedback:{ ok:true, line:verdict.line, fen:e.fen, loss:verdict.loss } });
        next.seen = [...new Set([...next.seen, verdict.toFen])];
        await save(next, e.review ? true : undefined); effect(true);
      }
      setPendingMove(null); setHintMove(''); bump();
    }, true);
  }
  async function hint() {
    await work(async () => {
      const next = useHint(cRef.current!);
      await save(next);
      const e = currentEncounter(next)!;
      const best = await evaluate(e.fen);
      if (!best[0]?.pv[0]) throw new Error('No hint');
      setHintMove(best[0].pv[0]);
    }, true);
  }
  async function continueAfterFeedback() {
    await work(async () => {
      const state = cRef.current!, e = currentEncounter(state)!;
      if (state.run!.lives === 0) {
        await save({ ...state, run:{ ...state.run!, status:'lost' } }); setInspectAt(null); effect(false,true); bump(); return;
      }
      const phase = e.moves.length && (state.run!.cursor === 7 || e.review) ? 'continue' : 'move';
      await save(changeEncounter(state, { ...e, phase, helped:true, feedback:undefined }));
      setNonce((n) => n+1); setInspectAt(null);
    });
  }
  async function next() {
    await work(async () => {
      const saved = await save(advance(cRef.current!));
      if (saved.run?.status !== 'active') effect(saved.run?.status === 'won',true);
      bump();
    });
  }

  if (!c?.run) return <div class="exp-page"><p role="status">{t(error ? 'nemesis.error' : 'nemesis.loading')}</p>{error && <button onClick={start}>{t('nemesis.retry')}</button>}</div>;
  const run = c.run, e = currentEncounter(c)!;
  const isChoosing = run.status === 'active' && run.cursor === 2 && !run.path;
  const finished = run.status !== 'active';
  const feedback = e.feedback;
  const tutorial = run.cursor === 0 && e.phase === 'forecast';
  const inspectLine = feedback && !feedback.ok ? feedback.line : e.position.refutation;
  const inspectFen = feedback && !feedback.ok ? feedback.fen : e.position.fen;
  const showing = inspectAt !== null;
  const replay = linePositions(inspectFen, inspectLine);
  const boardFen = showing ? replay[Math.min(inspectAt!,replay.length-1)] : e.fen;
  const proposal = uciToSan(e.position.fen,e.position.proposal) ?? '';
  const arrows: Arrow[] = hintMove && !showing ? [{ uci:hintMove, brush:'green' }] : tutorial && !showing ? [{ uci:e.position.proposal, brush:'red' }] : [];
  const pieces = posFromFen(applyMove(e.position.fen,e.position.proposal)?.toFen ?? e.position.fen).board().flat().filter((p) => p && p.color === (turnOf(e.position.fen) === 'white' ? 'w' : 'b') && !['p','k'].includes(p.type));

  return <div class="exp-page">
    <header class="exp-top"><button disabled={busy} onClick={() => { bump(); back(); }}>{t('nemesis.pause')}</button><span>{t('nemesis.lives',{n:run.lives})}</span></header>
    {error && <div class="msg bad" role="alert"><p>{t(error === 'engine' ? 'nemesis.engineError' : 'nemesis.error')}</p>
      <button onClick={() => pendingMove ? onMove(pendingMove) : work(async () => { setCampaign(await loadCampaign()); })}>{t('nemesis.retryCheck')}</button></div>}
    {finished ? <section class="exp-result">
      <Devourer large mood={run.status === 'won' ? 'hit' : 'miss'} phase={1} />
      <h1>{t(run.status === 'won' ? 'nemesis.win' : 'nemesis.lose')}</h1><p>{t(run.status === 'won' ? 'nemesis.winText' : 'nemesis.loseText')}</p>
      {run.status === 'lost' && feedback && <details class="exp-failure"><summary>{t('nemesis.inspect')}</summary>
        <div class="exp-board"><Board trackSeen={false} fen={replay[Math.min(inspectAt ?? 0,replay.length-1)]} orientation={turnOf(e.position.fen)} interactive={false} /></div>
        <p>{notation(inspectFen,inspectLine.slice(0,inspectAt ?? 0)) || t('nemesis.feedback')}</p><p>{t('nemesis.lossLine',{n:feedback.loss})}</p>
        <button disabled={(inspectAt ?? 0) >= replay.length-1} onClick={() => setInspectAt((n) => (n ?? 0)+1)}>{t('nemesis.replayNext')}</button><button onClick={() => setInspectAt(0)}>{t('nemesis.replayReset')}</button>
      </details>}
      <div class="exp-reward"><h2>{t(run.encounters.slice(6).every((e) => e.proof) && run.status === 'won' ? 'nemesis.mastery' : run.status === 'won' ? 'nemesis.noMastery' : 'nemesis.masteryPending')}</h2>
        <p>{t(run.encounters.slice(6).every((e) => e.proof) && run.status === 'won' ? 'nemesis.masteryText' : 'nemesis.noMasteryText')}</p>
        {c.masteryAt && <p>{t('nemesis.kept')}</p>}<strong>{t('nemesis.technique')}</strong></div>
      <ul class="exp-summary"><li>{t('nemesis.performance',{ok:run.encounters.filter((e) => e.phase === 'complete' && !e.failed).length,total:run.encounters.filter((e) => e.phase === 'complete' || e.failed).length})}</li>
        <li>{t('nemesis.memory',{n:run.encounters.filter((e) => e.reviewRecorded).length})}</li><li>{t('nemesis.proof',{n:run.encounters.filter((e) => e.proof).length})}</li></ul>
      {!run.personal && <p>{t('nemesis.diagnosticResult',{n:run.encounters.slice(0,2).filter((e) => e.phase === 'complete' && !e.failed).length})}</p>}
      <p>{t('nemesis.nextChallenge',{path:t(run.path === 'watch' ? 'nemesis.shelter' : 'nemesis.watch')})}</p>
      <button class="cta big" disabled={busy} onClick={start}>{t('nemesis.retry')}</button><button class="ghost big" onClick={() => tab({name:'daily'})}>{t('nemesis.study')}</button>
    </section> : isChoosing ? <section class="exp-choice">
      <Devourer large /><h1>{t('nemesis.routeTitle')}</h1><p>{t('nemesis.routeText')}</p>
      {(['watch','shelter'] as const).map((path) => <button class="exp-route" disabled={busy} onClick={() => work(async () => { await save(choosePath(cRef.current!,path)); })}>
        <b>{t(`nemesis.${path}`)}</b><span>{t(path === 'watch' ? 'nemesis.watchText' : 'nemesis.shelterText')}</span></button>)}
    </section> : <>
      <ol class="exp-progress" aria-label={t('nemesis.step',{i:run.cursor+1})}>{run.encounters.map((_,i) => <li class={i < run.cursor ? 'done' : i === run.cursor ? 'now' : ''}>{i+1}</li>)}</ol>
      <div class={`exp-boss ${mood}`}><Devourer mood={mood} phase={run.cursor === 7 ? 1 : 0} /><div><h1>{t('nemesis.boss')}</h1>
        <p aria-live="polite">{t(mood === 'hit' ? e.task === 'forecast' && e.phase === 'move' && !e.moves.length ? 'nemesis.predictionGood' : 'nemesis.reactionHit' : mood === 'miss' ? 'nemesis.reactionMiss' : run.cursor === 7 ? 'nemesis.boss2' : 'nemesis.reactionReady')}</p></div></div>
      <div class="exp-stage"><h2>{t(STAGES[run.cursor])}</h2><span>{e.helped ? t('nemesis.assisted') : e.boss ? t(e.fresh ? 'nemesis.fresh' : 'nemesis.practice') : ''}</span></div>
      {e.boss && !e.fresh && <p class="exp-notice">{t('nemesis.exhausted')}</p>}
      <div class="exp-board"><Board trackSeen={false} fen={boardFen} orientation={turnOf(e.position.fen)} interactive={!busy && !showing && ['move','continue'].includes(e.phase)} onMove={onMove} arrows={arrows} nonce={nonce} lastMove={showing && inspectAt! > 0 ? inspectLine[inspectAt!-1] : e.moves[e.moves.length-1]} /></div>
      <div class="exp-controls" aria-busy={busy}>
        {busy && <p role="status">{t('nemesis.checking')}</p>}
        {showing ? <>{e.phase === 'feedback' && <><p class="msg bad">{t(feedback?.reason === 'prediction' ? 'nemesis.predictionBad' : feedback?.reason === 'diagnosis' ? 'nemesis.quietExplain' : 'nemesis.wrong')}</p><p>{t('nemesis.lossLine', { n: feedback?.loss ?? e.position.loss })}</p></>}<p>{notation(inspectFen,inspectLine.slice(0,inspectAt!)) || t('nemesis.feedback')}</p><div class="row">
          <button disabled={busy || inspectAt! >= replay.length-1} onClick={() => setInspectAt((n) => (n ?? 0)+1)}>{t('nemesis.replayNext')}</button><button onClick={() => setInspectAt(0)}>{t('nemesis.replayReset')}</button></div>
          <p class="small">{t('nemesis.lineFacts')}</p><button class="ghost big" disabled={busy} onClick={() => e.phase === 'feedback' ? continueAfterFeedback() : setInspectAt(null)}>{t(run.lives === 0 ? 'nemesis.defeatNow' : 'nemesis.backBoard')}</button></> : <>
          {e.phase === 'diagnose' && <><p>{t('nemesis.quiet')}</p>
            <button class="ghost big" disabled={busy} onClick={() => work(async () => { await save(changeEncounter(cRef.current!, { ...e, phase: 'move' })); })}>{t('nemesis.quietGood')}</button>
            <button class="ghost big" disabled={busy} onClick={() => work(async () => { await save(changeEncounter(cRef.current!, { ...e, phase: 'feedback', failed: true, feedback: { reason: 'diagnosis', ok: false, line: e.position.best.pv.slice(0,4), fen: e.fen, loss: 0 } })); effect(false); })}>{t('nemesis.quietBad')}</button></>}
          {e.phase === 'forecast' && <><p><b>{t('nemesis.proposal',{move:proposal})}</b></p><p>{t('nemesis.forecast')}</p><p class="small">{t('nemesis.horizon')}</p>
            {tutorial && <p class="exp-notice">{t('nemesis.tutorial',{line:notation(e.position.fen,e.position.refutation),square:e.position.victim,loss:e.position.loss})}</p>}
            <div class="exp-prediction"><label>{t('nemesis.victim')}<select value={victim} disabled={busy} onChange={(ev) => setVictim(ev.currentTarget.value)}><option value="">—</option>{pieces.map((p) => p && <option value={p.square}>{p.type.toUpperCase()} {p.square}</option>)}</select></label>
              <label>{t('nemesis.balance')}<select value={loss} disabled={busy} onChange={(ev) => setLoss(ev.currentTarget.value)}><option value="">—</option>{[0,1,2,3,4,5,6,7,8,9].map((n) => <option value={String(n)}>{n}</option>)}</select></label></div>
            <button class="cta big" disabled={busy || !victim || !loss} onClick={() => work(async () => { const ok = victim === e.position.victim && Number(loss) === e.position.loss; await save(predict(cRef.current!,victim,Number(loss))); if (!ok) setInspectAt(0); effect(ok); })}>{t('nemesis.confirm')}</button>
            {!tutorial && <button class="text-btn" disabled={busy} onClick={() => work(async () => { const helped = await save(useHint(cRef.current!)); helped.seen = [...new Set([...helped.seen,...linePositions(e.position.fen,e.position.refutation)])]; await save(helped); setInspectAt(0); })}>{t('nemesis.inspect')}</button>}
          </>}
          {['move','continue'].includes(e.phase) && <><p>{t(e.phase === 'continue' ? 'nemesis.continue' : e.task === 'review' ? e.review ? 'nemesis.review' : 'nemesis.personalPractice' : 'nemesis.safe',{move: e.moves.length > 1 ? uciToSan(applyMove(e.position.fen,e.moves[0])!.toFen,e.moves[1]) ?? e.moves[1] : ''})}</p>
            {run.cursor === 1 && !e.review && e.task !== 'review' && <p class="small">{t('nemesis.diagnosis')}</p>}
            {run.cursor === 4 && <p class="exp-notice">{t('nemesis.quietExplain')}</p>}
            {e.helped && <p class="small">{t('nemesis.hintNote')}</p>}{hintMove && <p>{t('nemesis.helpMove',{move:uciToSan(e.fen,hintMove) ?? hintMove})}</p>}
            <button class="text-btn" disabled={busy} onClick={hint}>{t('nemesis.hint')}</button></>}
          {e.phase === 'feedback' && <><p class="msg bad">{t('nemesis.wrong')}</p><p>{feedback && feedback.loss > 0 ? t('nemesis.lossLine',{n:feedback.loss}) : t('nemesis.noLoss')}</p><button class="cta big" disabled={busy} onClick={() => setInspectAt(0)}>{t('nemesis.inspect')}</button><button class="ghost big" disabled={busy} onClick={continueAfterFeedback}>{t(run.lives === 0 ? 'nemesis.defeatNow' : 'nemesis.backBoard')}</button></>}
          {e.phase === 'complete' && <><p class="msg ok">{t('nemesis.correct')}</p><button class="cta big" disabled={busy} onClick={next}>{t(run.cursor === 7 ? 'nemesis.finish' : 'nemesis.next')}</button></>}
        </>}
        {run.cursor === 0 && <p class="small exp-personal">{run.personal ? t('nemesis.personal',{date:date(run.personal.date),opening:run.personal.opening,move:uciToSan(run.personal.fen,run.personal.played) ?? run.personal.played}) : t('nemesis.noGames')}</p>}
        <p class="small exp-save">{t('nemesis.saved')}</p>
      </div>
    </>}
  </div>;
}
