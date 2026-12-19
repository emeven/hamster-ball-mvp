import {getRows} from '../levels/index.mjs';
import {pickups} from '../sim/rewards.mjs';

// GD-006 distance convention: one road unit is one displayed metre.
// Join on a flat 6 U tile boundary, after the last gate and before the exit.
export const LAP=1104;
export const rules=Object.freeze({
  tick:5, share:50, simultaneous:20, startSafe:5000, cartGap:8,
  leadSoft:14, leadLimit:20, clean:1100, recovery:1400, damageGrace:1050,
  boost:5000, magnet:6000, chili:3200, arm:1450, notice:650, ram:4000,
  slow:1250, refill:12, chaseStart:10, chaseHigh:20, chaseLowRate:.03, chaseHighRate:.05
});
export const clamp=x=>Math.max(0,Math.min(1,x));
export const smooth=x=>clamp(x)**2*(3-2*clamp(x));
export function catchUp(d) {
  // Two short ramps, no discrete buff to re-trigger on overtakes.
  return rules.chaseLowRate*smooth((d-rules.chaseStart)/2)
    +(rules.chaseHighRate-rules.chaseLowRate)*smooth((d-rules.chaseHigh)/2);
}
export const laneX=i=>(i-1)*1.25;
export const laneAt=x=>Math.round(x/1.25)+1;
export const lapAt=s=>Math.floor(s/LAP);
export const local=s=>s-lapAt(s)*LAP;
export const key=(lap,id)=>lap+'/'+id;
export const rows=getRows().map((row,i)=>i?row:{...row,lanes:[null,'wall',null]});

// A mirrored pair is one collection opportunity. At a fork only the chosen
// line counts towards the streak. Both clients see the same baked sections.
export const seeds=[6,10,14,18,22,26].map((s,i)=>({
  s,lane:0,id:'s'+(201+i),height:.34,range:[0,1.62],path:'shared',pair:true
})).concat(pickups.seeds.map(o=>o.group<=2?{...o,pair:true}:o));
export const forks=pickups.splits;
export const seedModels=seeds.flatMap(o=>o.pair?[o,{...o,lane:2}]:[o]);

// Fixed points in the spaces between gates. Attack pads use the live order
// at contact, the icon only forecasts the outcome. Boxes never award double.
const types=['chili','attack','ram','shield','mystery','attack','magnet','ram','attack','mystery'];
const extras=[ [52,1],[60,0],[89,1],[113,2],[134,1],[160,2],
  [197,1],[226,2],[261,0],[282,1],[315,1],[346,2],[381,0],[410,2],
  [442,1],[477,2],[504,0],[537,1],[580,2],[612,1],[650,0],[682,1],
  [726,2],[761,0],[796,1],[830,2],[877,1],[934,1],[962,2],[1030,0],[1096,1] ];
export const items=pickups.items.map(o=>o.type==='double'?{...o,type:'chili'}:o)
  .concat(extras.map(([s,lane],i)=>({id:'r'+i,s,lane,type:types[i%types.length]})))
  .sort((a,b)=>a.s-b.s).map((o,i)=>({...o,index:i}));

// Deterministic point-specific thresholds. As the gap closes fewer points
// qualify for a defensive/speed substitution or a second, private pickup.
export function itemAt(o,lap,i,d,claim,now,solo=false) {
  // A single runner has no target and no trailing-player refills.
  if(solo){
    if(claim) return null;
    return o.type==='attack'?'magnet':o.type==='ram'?'shield':o.type;
  }
  const rank=((o.index*37+lap*17)%100)/100;
  const aid=(o.index+lap)%2?'shield':'chili';
  if(claim){
    if(claim.mask & (1<<i)) return null;
    if(now-claim.at>rules.share)
      return d>=rules.refill && rank<.72*smooth((d-10)/10)?aid:null;
  }
  let type=o.type;
  if(d>10 && rank<.5*smooth((d-10)/10)) type=aid;
  if(type==='attack') return now<rules.startSafe || Math.abs(d)<1e-6?'magnet':d>0?'lightning':'banana';
  return type;
}
export function unbox(o,lap,d,now) {
  const choice=(o.index+lap)%4;
  if(choice===0) return 'magnet';
  if(choice===1) return 'shield';
  if(choice===2 || now<rules.startSafe || Math.abs(d)<1e-6) return 'chili';
  return d>0?'lightning':'banana';
}

// Static templates for the active lap and the approach to the next one.
export const windowRows=rows.concat(rows.filter(o=>o.start<90).map(o=>({
  ...o,start:LAP+o.start,end:LAP+o.end,id:'next/'+o.id
})));
export const windowSeeds=seedModels.concat(seedModels.filter(o=>o.s<45)
  .map(o=>({...o,s:LAP+o.s,next:true})));
