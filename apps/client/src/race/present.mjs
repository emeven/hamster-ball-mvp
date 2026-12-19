import {progress} from './pacing.mjs';
import {drive} from '/v3/shared/race/sim.mjs';
import {LAP,laneAt,lapAt,local,key,items,itemAt,windowRows,windowSeeds} from '/v3/shared/race/course.mjs';

export const names={banana:'香蕉皮',lightning:'闪电',magnet:'磁铁',chili:'魔鬼辣椒',shield:'泡泡护盾',ram:'野蛮冲撞',mystery:'神秘礼盒'};
const race={lap:LAP,rows:windowRows,seeds:windowSeeds};
export const lane=x=>['左道','中道','右道'][laneAt(x)];

// Predict only free motion. Results, obstacle destruction and collected items
// always come from the last sealed world. No speculative one-shots.
export function project(world,i,at,inputs,intro=false,countdownMs,previous) {
  const mobile=world.players.map(p=>{
    const next={...p};
    if(at>p.t) {
      drive(next,at-p.t,p.i===i?inputs:[]);
      next.s=p.s+p.speed*(at-p.t)/1000;
    }
    if(previous) {
      // Never rewind the track when a sealed slowdown replaces extrapolated
      // velocity. Smooth only the other seat's unpredicted steering edges.
      const dt=Math.max(0,at-previous.t)/1000;
      const peer=p.i!==i;
      next.s=progress(next.s,previous.total+(peer?previous.delta:0),next.speed,dt);
      if(peer) {
        const dx=next.x-previous.other.x;
        next.x=previous.other.x+Math.sign(dx)*Math.min(Math.abs(dx),dt*10);
      }
    }
    if(countdownMs!=null) next.countdownMs=countdownMs;
    return next;
  });
  const p=mobile[i],other=mobile[1-i];
  const total=p.s,delta=other?other.s-total:0,lap=lapAt(total);
  const r={...p.loot,broken:{},taken:[],dominoAt:world.domino[lap]??null};
  if(lap!==lapAt(world.players[i].s)) r.collected=Array(7).fill(0);
  for(const [id,stamp] of Object.entries(world.broken)){
    const [n,part]=id.split('/');
    if(+n===lap) r.broken[part]=stamp;
    if(+n===lap+1) r.broken['next/'+part]=stamp;
  }
  const pads=[];
  for(let n=lap;n<=lap+1;n++) for(const o of items) {
    const s=n*LAP+o.s;
    if(s>total+42) break;
    if(s<total-.375) continue;
    const type=itemAt(o,n,i,delta,world.claims[key(n,o.id)],world.t,!other);
    if(type) pads.push({...o,s:s-lap*LAP,type});
  }
  p.s=local(total);
  if(other) other.s=p.s+delta;
  if(intro && other) {p.x=-.61;other.x=.61;p.countdownMs=other.countdownMs=2500;}
  return {...p,race,other,pads,total,delta,lead:p.s+Math.max(0,delta),intro,
    hazards:world.attacks.filter(a=>a.from!==i).map(a=>({...a,s:a.s==null?null:a.s-lap*LAP})),rewards:r};
}
