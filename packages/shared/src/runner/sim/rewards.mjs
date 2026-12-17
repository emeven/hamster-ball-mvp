// A single, versioned set of sections feeds the server, prediction and renderer.
const url = new URL(import.meta.url);
export const pickups = url.protocol === 'file:'
  ? JSON.parse(await (await import('node:fs/promises')).readFile(
      new URL('../../../../../apps/client/public/assets/level-004/pickups.json',url),'utf8'))
  : await fetch('/v3/assets/level-004/pickups.json').then(r=>r.json());

const EPS = 1e-8, HALF = .375;
const required = new Set([4,5,9,10,14,15,19,20,24,25,29,30,34,39]);
const order = (a,b) => a.s-b.s || Number(a.id.slice(1))-Number(b.id.slice(1));
const sections = [...pickups.seeds,...pickups.items].sort(order);
export const comboFactor = n => Math.min(5,1+Math.floor(n/10));
export const bursting = (r,t) => r && t < r.burstAt+5000-EPS;
export function multiplier(r,t) {
  if (!bursting(r,t)) return 1;
  const a=t-r.burstAt, u=Math.max(0,Math.min(1,a/400,(5000-a)/600));
  return 1+.1*u*u*(3-2*u);
}

export function openBox(seed,id) {
  let h=2166136261;
  for(const c of seed+'/'+id+'/GD-005.1') h=Math.imul(h^c.charCodeAt(0),16777619);
  return ['magnet','double','shield','bomb'][h>>>30];
}

// The authority seals a reproducible draw table when creating a round.
// Replay reads this table from the snapshot and never performs a new draw.
export function newRewards(seed) {
  return {
    version:'GD-005.1', boxes:Object.fromEntries(pickups.items.filter(o=>o.type==='mystery')
      .map(o=>[o.id,openBox(seed,o.id)])),
    seeds:0, combo:0, score:0, energy:0, item:null, expires:0, burstAt:-10000, bursts:0,
    warned:false, broken:{}, split:0, path:null, next:0, taken:[], collected:Array(7).fill(0),
    cleared:0, entryLane:1, moved:false, failed:false, near:{}, dominoAt:null
  };
}

function event(p,events,type,key,data={}) {
  events.push({type,id:++p.eventId,at:p.t,key:type+'/'+key,gap:p.gap,
    multiplier:multiplier(p.rewards,p.t),...data});
}

function award(p,events,type,key,value,energy,data) {
  const r=p.rewards, points=value*(r.item==='double'?2:1);
  const before=r.energy;
  r.score+=points;
  if(!bursting(r,p.t)) r.energy+=energy;
  event(p,events,type,key,{...data,points,score:r.score,before,energy:r.energy});
}

// Limit one integration interval to a single polynomial and one continuous
// pickup/obstacle region. Movement during a tick may enter from either side.
export function rewardBoundary(p,rows,split,boundary) {
  const r=p.rewards;
  if(r.expires) split(r.expires);
  for(const ms of [400,4000,4400,5000,5500]) split(r.burstAt+ms);
  const fork=pickups.splits[r.split];
  if(fork) boundary=Math.min(boundary,r.path ? fork.mergeS : fork.selectS);
  if(r.dominoAt===null) boundary=Math.min(boundary,660);
  const row=rows[r.cleared];
  if(row) boundary=Math.min(boundary,row.end+HALF);
  for(let i=r.next;i<sections.length;i++){
    const o=sections[i];
    if(o.s-HALF>p.s+EPS) { boundary=Math.min(boundary,o.s-HALF); break; }
    boundary=Math.min(boundary,o.s+HALF);
    if(p.vx) {
      const x=pickups.laneCenters[o.lane]-Math.sign(p.vx)*HALF;
      split(p.t+(x-p.x)*1000/p.vx);
    }
    for(const height of o.range) {
      const h=height-p.height/2;
      if(p.pose==='jump' && h>=0 && h<=1) {
        const d=375*Math.sqrt(1-h);
        split(p.jumpAt+375-d);
        split(p.jumpAt+375+d);
      } else if(p.pose==='drop') split(p.landAt-150*h);
    }
  }
  return boundary;
}

function choose(p,fork) {
  const {riskLane:a,safeLane:b}=fork, centers=pickups.laneCenters;
  const delta=Math.abs(p.x-centers[a])-Math.abs(p.x-centers[b]);
  const tie=Math.abs(p.target+1-a)-Math.abs(p.target+1-b);
  return (Math.abs(delta)>EPS ? delta : tie || a-b)<0 ? 'risk' : 'safe';
}

function inReach(p,o) {
  const y=p.y+p.height/2;
  return Math.abs(p.x-pickups.laneCenters[o.lane])<=HALF+EPS &&
    y>=o.range[0]-EPS && y<=o.range[1]+EPS;
}

function collect(p,events) {
  const r=p.rewards, fork=pickups.splits[r.split];
  if(fork && !r.path && p.s>=fork.selectS-EPS) {
    r.path=choose(p,fork);
    event(p,events,'fork',fork.group,{path:r.path});
  }
  if(fork && p.s>=fork.mergeS-EPS) { r.path=null; r.split++; }
  let bomb=null;
  // Overlapping slices are small. Keep spent indices until the rear clears.
  let end=r.next;
  while(end<sections.length && sections[end].s<=p.s+HALF+EPS) end++;
  for(let i=r.next;i<end;i++){
    const o=sections[i];
    if(!o.type || r.taken.includes(o.id) || !inReach(p,o)) continue;
    r.taken.push(o.id);
    const result=o.type==='mystery' ? r.boxes[o.id] : o.type;
    const previous=r.item;
    if(result==='bomb') bomb=o.id;
    else {
      r.item=result;
      r.expires=result==='shield'?0:p.t+(result==='double'?8000:6000);
    }
    event(p,events,'item',o.id,{object:o.id,previous,result,expires:r.expires});
  }
  for(let i=r.next;i<end;i++){
    const o=sections[i], out=p.s>=o.s+HALF-EPS;
    if(!o.type && !r.taken.includes(o.id)){
      const owed=o.path==='shared'||o.path===r.path;
      if(r.item==='magnet'||(owed&&inReach(p,o))) {
        r.seeds++;
        r.combo++;
        r.taken.push(o.id);
        const n=Number(o.id.slice(1))-1;
        r.collected[n>>>5]|=1<<(n&31);
        award(p,events,'seed',o.id,10*comboFactor(r.combo),1,{object:o.id,combo:r.combo});
      } else if(out && owed) {
        r.combo=0;
        event(p,events,'miss',o.id,{object:o.id,reason:'outside pickup volume'});
      }
    }
    if(out) {
      r.next=i+1;
      const j=r.taken.indexOf(o.id);
      if(j>=0) r.taken.splice(j,1);
    }
  }
  return bomb;
}

// On an overlap interval x is linear, jump is concave, and recovery and
// drop are linear. Endpoints plus face crossings suffice for closest gaps.
export function sampleFace(p,row,j,side,vertical) {
  const r=p.rewards, key=row.id+':'+j;
  if(side<=0 && vertical<=0) { r.failed=true; return; }
  const gap=side>0 && vertical<=0 && p.vx ? side :
    side<=0 && vertical>0 && p.pose!=='run' ? vertical : Infinity;
  if(gap>0 && gap<=.08+EPS && !p.contacts.includes(key))
    r.near[key]=Math.min(gap,r.near[key]??Infinity);
}

function clearRows(p,rows,events,touches) {
  const r=p.rewards;
  while(rows[r.cleared] && p.s>=rows[r.cleared].end+HALF-1e-10) {
    const row=rows[r.cleared++];
    for(let j=0;j<3;j++){
      const key=row.id+':'+j;
      if(r.near[key] && !p.contacts.includes(key) && !touches.some(t=>t.obstacle===key))
        award(p,events,'near',key,50,5,{obstacle:key,clearance:r.near[key]});
      delete r.near[key];
    }
    if(rows[r.cleared]?.group===row.group) continue;
    const lane=Math.round(p.x/1.25)+1, kind=row.lanes[lane];
    const vertical=(kind==='low' && p.y>.55) || (kind==='bar' && p.y+p.height<.50);
    if(required.has(row.group) && r.moved && lane!==r.entryLane && vertical && !r.failed)
      award(p,events,'team',row.group,100,10,{group:row.group});
    r.entryLane=lane;
    r.moved=r.failed=false;
  }
}

export function settle(p,rows,events,touches) {
  const r=p.rewards;
  if(r.expires && p.t>=r.expires-EPS) {r.item=null; r.expires=0;}
  if(r.dominoAt===null && p.s>=660-EPS) r.dominoAt=p.t;
  if(!r.warned && p.t>=r.burstAt+4000-EPS && bursting(r,p.t)) {
    r.warned=true;
    event(p,events,'warning',r.bursts);
  }
  const bomb=collect(p,events);
  clearRows(p,rows,events,touches);
  if(r.energy>=100 && !bursting(r,p.t)) {
    r.energy=0;
    r.burstAt=p.t;
    r.warned=false;
    event(p,events,'burst',++r.bursts,{until:p.t+5000,protectedUntil:p.t+5500});
  }
  if(bomb) touches.unshift({obstacle:bomb,kind:'bomb'});
}

export function protectedContact(p,events,{obstacle,kind}) {
  const r=p.rewards;
  if(kind!=='bomb' && bursting(r,p.t)){
    r.broken[obstacle]=p.t;
    award(p,events,'break',obstacle,100,0,{obstacle,kind});
    return true;
  }
  if(p.t<r.burstAt+5500-EPS || p.t<p.invulnerableUntil-EPS) return true;
  if(r.item!=='shield') return false;
  r.item=null;
  event(p,events,'shield',obstacle,{obstacle});
  return true;
}
