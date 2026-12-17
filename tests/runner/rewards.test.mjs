import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRun,step} from '../../packages/shared/src/runner/sim/index.mjs';
import {pickups,multiplier,openBox,protectedContact,settle} from '../../packages/shared/src/runner/sim/rewards.mjs';
import {getScript,distanceAt,getRows} from '../../packages/shared/src/runner/levels/index.mjs';
import {safePeer} from '../../packages/shared/src/runner/diagnostics/privacy.mjs';

const track={rows:[],finish:2000};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' vs '+b);
const of=(events,type)=>events.filter(e=>e.type===type);
const sections=[...pickups.seeds,...pickups.items].sort((a,b)=>a.s-b.s);
function at(o) {
  const p=createRun();
  p.s=o.s;
  p.x=(o.lane-1)*1.25;
  p.rewards.next=sections.findIndex(v=>v.s>=o.s);
  p.rewards.split=pickups.splits.filter(f=>f.mergeS<o.s).length;
  return p;
}
function trace(name,mask) {
  const p=createRun(), edges=[], events=[];
  for(const e of getScript(name,{branchMask:mask})){
    const goal=distanceAt(e.at);
    // Time inputs by route position, never edit the simulated run.
    while(p.status==='running' && p.s<goal-1e-5)
      events.push(...step(p,Math.max(.001,(goal-p.s)/16*1000)));
    const edge={...e,at:p.t};
    events.push(...step(p,0,[edge]));
    edges.push(edge);
  }
  events.push(...step(p,120000-p.t));
  return {p,edges,events};
}

test('R01–R03 Combo thresholds, miss, blank stretch, both branches and magnet',()=>{
  const p=createRun(),r=p.rewards,events=[];
  r.item='magnet'; r.expires=50000;
  for(const [n,total] of [[10,110],[40,1040]]){
    const goal=pickups.seeds[n-1].s;
    while(r.seeds<n) events.push(...step(p,5,[],track));
    assert.equal(of(events,'seed').slice(0,n).reduce((sum,e)=>sum+e.points,0),total);
    assert.ok(p.s<=goal);
  }
  assert.equal(of(events,'seed')[39].points,50);
  const q=at(pickups.seeds[0]);
  Object.assign(q.rewards,{combo:10,score:110,energy:10,seeds:10});
  q.x=0;
  const missed=step(q,55,[],track);
  assert.equal(of(missed,'miss').length,1);
  q.x=1.25;
  step(q,390,[],track);
  assert.deepEqual([q.rewards.score,q.rewards.energy,q.rewards.combo],[120,11,1]);
  assert.equal(of(events,'miss').length,0);
  assert.equal(of(events,'seed').filter(e=>/^s(9|1[0-5])$/.test(e.object)).length,7);
  const fork=pickups.splits[0];
  for(const [target,expected] of [[0,'safe'],[-1,'risk']]){
    const a=at(pickups.seeds.find(o=>o.s===fork.selectS));
    a.x=-.625;a.target=target;
    step(a,0,[],track);
    assert.equal(a.rewards.path,expected);
  }
});

test('R04 shared instant, double score, no double energy, no carry or repeated credit',()=>{
  const row={id:'04-1',end:pickups.seeds[0].s-.375,group:4,lanes:['wall','wall','low']};
  for(const energy of [0,99]){
    const p=at(pickups.seeds[0]),r=p.rewards;
    Object.assign(r,{combo:9,item:'double',expires:8000,energy,moved:true,near:{'04-1:2':.02}});
    p.y=.65;
    const events=[];
    settle(p,[row],events,[]);
    settle(p,[row],events,[]);
    assert.equal(r.score,340);
    assert.equal(r.energy,energy?0:16);
    assert.equal(r.bursts,energy?1:0);
  }
});

test('R05–R06 slot, refresh, seeded box, shield, bomb, timed immunity',()=>{
  for(const o of pickups.items){
    const p=at(o),r=p.rewards;
    r.item='magnet'; r.expires=6000;
    const e=step(p,0,[],track);
    assert.equal(of(e,'item').length,1);
    if(o.type==='double') assert.equal(r.expires,8000);
    if(o.type==='shield') assert.equal(r.expires,0);
    assert.equal(of(step(p,0,[],track),'item').length,0);
    assert.ok(e.every(v=>safePeer(v)));
  }
  assert.equal(new Set(Array.from({length:128},(_,i)=>openBox('seed'+i,'p28'))).size,4);
  const o=pickups.items.find(o=>o.type==='mystery');
  for(const [item,burstAt,hp,after] of [['shield',-1,5,'shield'],['shield',-9000,5,null],['double',-9000,4,'double']]){
    const p=at(o),r=p.rewards;
    r.boxes[o.id]='bomb';
    Object.assign(r,{item,burstAt,expires:item==='double'?8000:0});
    step(p,0,[],track);
    assert.deepEqual([p.hp,r.item,r.score],[hp,after,0]);
  }
  const p=at(o);
  p.x=1.25;
  Object.assign(p.rewards,{item:'magnet',expires:8000});
  assert.equal(of(step(p,0,[],track),'item').length,0);
});

test('R07–R08 same-time full charge before impact, destruction and exact guard boundaries',()=>{
  const p=at(pickups.seeds[0]),r=p.rewards;
  r.energy=99;
  const rows=[{id:'01-1',group:1,start:p.s+.375,end:p.s+2,lanes:[null,null,'wall']}];
  const events=step(p,0,[],{...track,rows});
  assert.deepEqual(events.map(e=>e.type),['seed','burst','break']);
  step(p,520,[],{...track,rows});
  assert.equal(r.energy,0);
  assert.equal(r.combo,2);
  assert.equal(p.hp,5);
  for(const [age,breaks,hp] of [[4999,1,5],[5000,0,5],[5500,0,4]]){
    const state=createRun();
    state.t=age;
    state.rewards.burstAt=0;
    const row={id:'05-1',group:5,start:.375,end:7,lanes:[null,'wall',null]};
    const hits=step(state,1000,[],{...track,rows:[row]});
    assert.equal(of(hits,'break').length,breaks);
    assert.equal(state.hp,hp);
    assert.equal(state.contacts.length,1);
  }
  const q=createRun(),log=[];
  Object.assign(q.rewards,{burstAt:0,item:'double',expires:8000});
  for(const obstacle of ['12-1:1','12-1:2']) protectedContact(q,log,{obstacle,kind:'low'});
  assert.equal(q.rewards.score,400);
  assert.equal(q.rewards.energy,0);
});

test('R09 moving lateral face, tangent, late collision, vertical recovery and exclusion',()=>{
  for(const [gap,hit,near] of [[0,1,0],[.04,0,1],[.12,0,0]]){
    const p=createRun();
    const front=distanceAt((1+gap)*120)+.375;
    const row={id:'01-1',group:1,start:front,end:front+.4,lanes:[null,'wall',null]};
    const events=step(p,500,[{role:'A',action:'right',at:0}],{...track,rows:[row]});
    assert.equal(p.hits,hit);
    assert.equal(of(events,'near').length,near);
    if(near) close(of(events,'near')[0].clearance,.04);
  }
  const row={id:'02-1',group:2,start:distanceAt(300)+.375,end:distanceAt(705)-.375,lanes:[null,'bar',null]};
  const down=[{role:'B',action:'down',at:0}];
  for(const [delta,hit] of [[0,0],[.1,1]]){
    const p=createRun();
    const e=step(p,900,down,{...track,rows:[{...row,end:row.end+delta}]});
    assert.equal(p.hits,hit);
    assert.equal(of(e,'near').length,1-hit);
  }
});

test('R10 A/B/C/D at boosted speed, rear clearance, full replay, 27 extension and both merges',t=>{
  for(const name of 'ABCD'){
    const {p,edges,events}=trace(name);
    assert.deepEqual([p.status,p.hp,p.rewards.seeds,p.rewards.combo,p.rewards.bursts],
      ['won',5,'AC'.includes(name)?180:150,p.rewards.seeds,2]);
    assert.equal(of(events,'team').length,14);
    assert.equal(of(events,'fork').length,10);
    assert.equal(of(events,'extend').length,1);
    assert.equal(of(events,'miss').length,0);
    const keys=events.filter(e=>e.key).map(e=>e.key);
    assert.equal(new Set(keys).size,keys.length);
    for(const event of events) assert.ok(safePeer(event),JSON.stringify(event));
    for(const dt of [1000/30,1000/60,120000]){
      const q=createRun();let i=0;
      while(q.status==='running' && q.t<=110000){
        const begin=i;
        while(i<edges.length && edges[i].at<=q.t+dt+1e-8) i++;
        step(q,dt,edges.slice(begin,i));
      }
      close(q.t,p.t);
      assert.deepEqual([q.hp,q.rewards.score,q.rewards.energy,q.rewards.collected],
        [5,p.rewards.score,p.rewards.energy,p.rewards.collected]);
    }
    t.diagnostic(JSON.stringify({name,ms:p.t,score:p.rewards.score,seeds:p.rewards.seeds,energy:p.rewards.energy}));
  }
});

test('R11 synchronized cart, steady speed, recovering gap, prior hit and cap',()=>{
  const p=createRun();
  p.t=100000;p.rewards.burstAt=p.t;
  p.hitAt=p.t-1000;
  p.gap=2;
  step(p,5000,[],track);
  close(p.s,78.48);
  close(p.gap,2);
  close(multiplier(p.rewards,100400)*14.4,15.84);
  close(p.speed,14.4);
  for(const hitAt of [0,-10000]){
    const q=createRun();
    q.rewards.burstAt=0;q.hitAt=hitAt;q.gap=2;
    const z=structuredClone(q);
    step(q,600,[],track);
    for(let i=0;i<600;i++) step(z,1,[],track);
    close(q.s,z.s);close(q.gap,z.gap);
    if(hitAt===0) assert.ok(q.gap<2);
    else close(q.gap,2+.03*q.s);
  }
});

test('R12 immutable snapshots, 1000 ms warning and restart',()=>{
  const p=createRun(),r=p.rewards;
  Object.assign(r,{burstAt:0,bursts:1,item:'magnet',expires:6000});
  step(p,3890,[],track);
  const snapshot=JSON.stringify(p);
  const a=step(p,2000,[],track);
  assert.equal(of(a,'warning').length,1);
  const restored=JSON.parse(snapshot);
  assert.deepEqual(step(restored,2000,[],track),a);
  assert.deepEqual(restored,p);
  assert.equal(createRun().rewards.score,0);
  assert.equal(getRows().length,51);
});

test('all 1024 branch combinations at adaptive speed',t=>{
  let intact=0,bombs=0,breaks=0;
  for(let mask=0;mask<1024;mask++){
    const {p,events}=trace('A',mask);
    const count=150+3*mask.toString(2).replaceAll('0','').length;
    assert.equal(p.status,'won','mask '+mask);
    assert.equal(p.rewards.seeds,count,'mask '+mask);
    assert.equal(p.rewards.combo,count);
    assert.equal(p.rewards.bursts,2);
    assert.equal(of(events,'team').length,14);
    assert.equal(of(events,'hit').filter(e=>e.kind!=='bomb').length,0);
    if(p.hp===5) intact++;
    bombs+=p.hits;
    breaks+=of(events,'break').length;
  }
  t.diagnostic(JSON.stringify({intact,bombs,breaks}));
});
