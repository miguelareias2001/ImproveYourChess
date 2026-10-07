import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { createEmptyCard } from 'ts-fsrs';
import { SAFETY_PACK, immediateThreat, advance, choosePath, currentEncounter, changeEncounter, predict, useHint, linePositions, judgeSafety, lineLoss, type Campaign } from '../src/lib/expedition';
import { buildExpedition, commitCampaign, startExpedition, knownPositions } from '../src/lib/expeditionStore';
import { emptyCampaign, loadCampaign, mergeCampaign } from '../src/lib/expeditionState';
import { db } from '../src/lib/db';
import { exportBackup, importBackup } from '../src/lib/backup';
import { DEFAULT_SETTINGS, type Mistake } from '../src/lib/types';
import { applyMove, normalizeFen } from '../src/lib/fen';
import { State } from '../src/lib/srs';
import { rememberPosition, presentedPositions } from '../src/lib/positionHistory';
import type { EngineLine } from '../src/lib/uci';

function expedition(known = new Set<string>()) { return buildExpedition(emptyCampaign(),known,1000); }
function complete(c: Campaign, proof = false) { return changeEncounter(c,{...currentEncounter(c)!,phase:'complete',proof}); }
function through(c: Campaign) { c = advance(complete(c)); c = advance(complete(c)); return choosePath(c,'watch'); }
beforeEach(async () => { const d=await db(); await Promise.all(['kv','mistake','puzzle','cards','reviews'].map((s) => d.clear(s as 'kv'))); });

describe('curated safety content', () => {
  it('contains legal balanced threats with exact material predictions and legal continuations', () => {
    expect(SAFETY_PACK).toHaveLength(57);
    expect(new Set(SAFETY_PACK.map((p) => normalizeFen(p.fen))).size).toBe(57);
    for (const p of SAFETY_PACK) {
      const c=new Chess(p.fen);
      expect(c.isAttacked(c.findPiece({type:'k',color:c.turn()==='w'?'b':'w'})[0],c.turn())).toBe(false);
      expect(applyMove(p.fen,p.best.pv[0])).not.toBeNull();
      expect(Math.abs(p.best.cp)).toBeLessThanOrEqual(220);
      expect(linePositions(p.fen,p.refutation)).toHaveLength(p.refutation.length+1);
      expect(new Chess(p.continuationFen).isGameOver()).toBe(false);
      if (p.kind !== 'quiet') {
        expect(lineLoss(p.fen,p.refutation)).toBe(p.loss);
        let victim:string|undefined;
        for(const uci of p.refutation) { const m=c.move(uci); if(m.color !== p.fen.split(' ')[1] && m.captured && ['b','n','r','q'].includes(m.captured) && !victim) victim=m.to; }
        expect(victim).toBe(p.victim);
      } else {
        expect(c.moves({verbose:true}).some((m) => m.captured)).toBe(false);
        expect(p.best.mate).toBeUndefined();
      }
    }
  });
});

describe('expedition state', () => {
  it('has eight encounters, a quiet position, and two genuinely different paths', () => {
    let c=through(expedition());
    const tutorial = expedition();
    for (const f of linePositions(currentEncounter(tutorial)!.fen,currentEncounter(tutorial)!.position.refutation)) expect(tutorial.seen).toContain(f);
    expect(c.run!.encounters).toHaveLength(8);
    expect(c.run!.encounters[4].position.kind).toBe('quiet');
    const base=advance(complete(advance(complete(expedition()))));
    const shelter=choosePath(base,'shelter');
    expect(c.run!.encounters.slice(2,4).map((e) => e.position.id)).not.toEqual(shelter.run!.encounters.slice(2,4).map((e) => e.position.id));
    expect(c.run!.encounters[6].fresh).toBe(true);
    expect(c.run!.encounters[7].fresh).toBe(true);
    for(const e of [...c.run!.encounters,...c.run!.branches.shelter]) if(e.task==='forecast') expect(immediateThreat(e.position)).toBe(true);
    const training=c.run!.encounters.slice(0,6).flatMap((e) => linePositions(e.position.fen,e.position.best.pv.slice(0,4)));
    expect(training).not.toContain(normalizeFen(c.run!.encounters[6].position.fen));
    expect(advance(c)).toEqual(c); // cannot skip an unanswered encounter
    expect(choosePath(c,'shelter')).toEqual(c); // cannot switch after commitment
    c=through(expedition(new Set(SAFETY_PACK.map((p) => normalizeFen(p.fen)))));
    expect(c.run!.encounters.slice(6).every((e) => !e.fresh)).toBe(true);
  });
  it('damage happens once per encounter, defeat is retryable, achievements persist', () => {
    let c=expedition();
    const damage=() => { c=predict(c,'a1',0); expect(c.run!.lives).toBeGreaterThanOrEqual(0); };
    damage(); expect(c.run!.lives).toBe(2);
    c=changeEncounter(c,{...currentEncounter(c)!,phase:'forecast'}); damage(); expect(c.run!.lives).toBe(2);
    c=advance(complete(c)); damage(); c=advance(complete(c)); c=choosePath(c,'watch'); damage();
    c=advance(complete(c)); expect(c.run!.status).toBe('lost');
    c.masteryAt=100;
    const retry=buildExpedition(c,new Set(c.seen),1000);
    expect(retry.run!.status).toBe('active'); expect(retry.run!.lives).toBe(3); expect(retry.masteryAt).toBe(100); expect(retry.attempts).toBe(2);
  });
  it('mastery requires both fresh unassisted first attempts, separately from completion', () => {
    let c=through(expedition());
    for(let i=2;i<8;i++) c=advance(complete(c,i>=6));
    expect(c.run!.status).toBe('won'); expect(c.masteryAt).toBeDefined(); expect(c.wins).toBe(1);
    let assisted=through(expedition());
    for(let i=2;i<8;i++) { if(i===6) assisted=useHint(assisted); const e=currentEncounter(assisted)!; assisted=advance(complete(assisted,i>=6 && e.fresh && !e.helped && !e.failed)); }
    expect(assisted.run!.status).toBe('won'); expect(assisted.masteryAt).toBeUndefined();
  });
});

describe('engine safety acceptance', () => {
  const fen='6k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1';
  it('accepts a different legal defence, rejects excessive loss, never requires a win', async () => {
    const best='g1f1', alt='g1h1';
    const bestFen=applyMove(fen,best)!.toFen,altFen=applyMove(fen,alt)!.toFen;
    const evalFor=(alternative:EngineLine) => async (f:string):Promise<EngineLine[]> => normalizeFen(f)===normalizeFen(fen)?[{cp:0,pv:[best]}]:f===bestFen?[{cp:0,pv:['g8f8']}]:f===altFen?[alternative]:[];
    expect((await judgeSafety(fen,alt,evalFor({cp:40,pv:['g8f8']}))).ok).toBe(true);
    expect((await judgeSafety(fen,alt,evalFor({cp:120,pv:['g8f8']}))).ok).toBe(false);
    expect((await judgeSafety(fen,alt,evalFor({cp:9998,mate:2,pv:['g8f8']}))).ok).toBe(false);
    await expect(judgeSafety(fen,'a1a8',evalFor({cp:0,pv:[]}))).rejects.toThrow('Illegal');
    await expect(judgeSafety(fen,alt,async()=>[])).rejects.toThrow('evidence');
  });
});

describe('durable campaign and FSRS', () => {
  it('saves intermediate forecast, path and continuation, restores backup and rejects stale writes', async () => {
    const c=expedition(), prev=emptyCampaign();
    const saved=await commitCampaign(prev,c,.9);
    const e=currentEncounter(saved)!;
    const next=await commitCampaign(saved,predict(saved,e.position.victim,e.position.loss),.9);
    expect((await loadCampaign()).run!.encounters[0].phase).toBe('move');
    await expect(commitCampaign(saved,next,.9)).rejects.toThrow('changed');
    const backup=await exportBackup(); await (await db()).delete('kv','nemesis'); await importBackup(backup);
    expect(await loadCampaign()).toEqual(next);
    let resumed=await commitCampaign(next,through(next),.9);
    expect((await loadCampaign()).run!.path).toBe('watch');
    resumed={...resumed,run:{...resumed.run!,cursor:7}};
    const final=currentEncounter(resumed)!;
    const continuation=applyMove(applyMove(final.fen,final.position.best.pv[0])!.toFen,final.position.best.pv[1])!.toFen;
    resumed=await commitCampaign(await loadCampaign(),changeEncounter(resumed,{...final,phase:'continue',fen:continuation,moves:final.position.best.pv.slice(0,2)}),.9);
    expect(currentEncounter(await loadCampaign())!.phase).toBe('continue');
    expect(currentEncounter(await loadCampaign())!.fen).toBe(continuation);
  });
  it('grades an eligible real review once, keeps completed and future schedules intact', async () => {
    const card=createEmptyCard();
    const p=SAFETY_PACK[0];
    const m:Mistake={key:'game|12',fen:p.fen,played:p.proposal,best:[p.best.pv[0]],pv:p.best.pv,reply:p.refutation.slice(1),category:'hanging',loss:.4,gameUrl:'test',ply:12,endTime:1000,opening:'Italian',color:'white',card,errors:0};
    const d=await db(); await d.put('mistake',m);
    let c=await startExpedition(emptyCampaign(),DEFAULT_SETTINGS,null);
    c=await commitCampaign(c,advance(complete(c)),.9);
    expect(currentEncounter(c)!.review?.key).toBe(m.key);
    c=await commitCampaign(c,complete(c),.9,true);
    expect((await d.get('mistake',m.key))!.card.reps).toBe(1);
    expect((await d.getAll('reviews')).filter((r)=>r.cardKey===m.key)).toHaveLength(1);
    c=await commitCampaign(c,c,.9,true);
    expect((await d.get('mistake',m.key))!.card.reps).toBe(1);
    const before=(await d.get('mistake',m.key))!;
    await d.put('mistake',{...before,card:{...before.card,state:State.Review,due:new Date(Date.now()+86400000)}});
    const future=await d.get('mistake',m.key);
    c=await startExpedition(c,DEFAULT_SETTINGS,null);
    expect(currentEncounter(c)!.review).toBeUndefined();
    expect(await d.get('mistake',m.key)).toEqual(future);
  });
  it('excludes previously seen puzzles, own errors and opening cards', async () => {
    const p=SAFETY_PACK[20];
    await (await db()).put('puzzle',{id:p.puzzleId!,skill:'safety',rating:1000,ts:1,ok:true});
    const known=await knownPositions(null);
    expect(known.has(normalizeFen(p.fen))).toBe(true);
    const c=buildExpedition(emptyCampaign(),known,p.rating);
    expect(c.run!.encounters.slice(6).some((e)=>e.position.id===p.id)).toBe(false);
  });
  it('unions mastery and known boards without replacing a local active attempt', () => {
    const local=expedition(),remote=expedition(); remote.masteryAt=10;remote.seen=['remote'];remote.wins=2;
    const merged=mergeCampaign(local,remote);
    expect(merged.masteryAt).toBe(10);expect(merged.seen).toContain('remote');expect(merged.run?.id).toBe(local.run!.id);
    expect(mergeCampaign(merged,remote)).toBe(merged);
  });
  it('remembers unanswered boards and excludes them from fresh proof', async () => {
    const p=SAFETY_PACK[24];
    await Promise.all([rememberPosition(p.fen),rememberPosition(p.fen)]);
    expect(await presentedPositions()).toEqual([normalizeFen(p.fen)]);
    const known=await knownPositions(null);
    expect(known.has(normalizeFen(p.fen))).toBe(true);
    expect(buildExpedition(emptyCampaign(),known,p.rating).run!.encounters.slice(6).some((e)=>e.position.id===p.id&&e.fresh)).toBe(false);
  });
  it('a hinted eligible review records Again, never a successful memory review', async () => {
    const p=SAFETY_PACK[0], d=await db();
    const m:Mistake={key:'hint|12',fen:p.fen,played:p.proposal,best:[p.best.pv[0]],pv:p.best.pv,reply:p.refutation.slice(1),category:'hanging',loss:.4,gameUrl:'test',ply:12,endTime:1000,opening:'Italian',color:'white',card:createEmptyCard(),errors:0};
    await d.put('mistake',m);
    let c=await startExpedition(emptyCampaign(),DEFAULT_SETTINGS,null);
    c=await commitCampaign(c,advance(complete(c)),.9);
    c=await commitCampaign(c,useHint(c),.9);
    await commitCampaign(c,complete(c),.9,true);
    const log=await d.getAll('reviews');
    expect(log).toHaveLength(1);expect(log[0].correct).toBe(false);
    expect((await d.get('mistake',m.key))!.errors).toBe(1);
  });
});
