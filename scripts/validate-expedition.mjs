import { readFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { expeditionEngine } from './expedition-engine.mjs';
const pack=JSON.parse(readFileSync('src/data/expedition.json'));
const values={p:1,n:3,b:3,r:5,q:9,k:0};
const material=(c,color)=>c.board().flat().filter(Boolean).reduce((n,p)=>n+values[p.type]*(p.color===color?1:-1),0);
const loss=(fen,line)=>{const c=new Chess(fen),color=c.turn(),before=material(c,color); for(const uci of line)c.move(uci);return before-material(c,color);};
const engine=await expeditionEngine();
let failures=0;
try {
  for(const p of pack.positions) {
    const root=await engine.analyse(p.fen);
    const c=new Chess(p.fen);c.move(root.pv[0]);const base=await engine.analyse(c.fen());
    const good=new Chess(p.fen);good.move(p.best.pv[0]);const reply=await engine.analyse(good.fen());
    const bestLoss=loss(p.fen,[root.pv[0],...base.pv.slice(0,3)]);
    const goodLoss=loss(p.fen,[p.best.pv[0],...reply.pv.slice(0,3)]);
    const safe=base.cp-reply.cp>=-80 && !(reply.mate>0) && goodLoss<=Math.max(0,bestLoss)+1;
    let unsafe=true;
    if(p.kind!=='quiet') {
      const trial=new Chess(p.fen);trial.move(p.proposal);const bad=await engine.analyse(trial.fen());
      const badLoss=loss(p.fen,[p.proposal,...bad.pv.slice(0,3)]);
      unsafe=base.cp-bad.cp < -80 || bad.mate>0 || badLoss>Math.max(0,bestLoss)+1;
      if(loss(p.fen,p.refutation)!==p.loss)throw new Error('Invalid material explanation '+p.id);
    }
    if(!safe || !unsafe || root.mate || Math.abs(root.cp)>300) {failures++;console.error('FAIL',p.id,{safe,unsafe,cp:root.cp});}
  }
  if(failures)process.exitCode=1;
  console.log(`${pack.positions.length} curated positions checked with live Stockfish; ${failures} failures.`);
} finally {engine.close();}
