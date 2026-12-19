import {test} from 'node:test';
import assert from 'node:assert/strict';
import {soloTrial} from '../../apps/client/src/race/solo.mjs';
import {raceClock,frameBudget,progress} from '../../apps/client/src/race/pacing.mjs';
import {items,rows,seeds,itemAt,catchUp,rules as R,LAP,local} from '../../packages/shared/src/runner/race/course.mjs';
import {startRace,tick,warned,drive,pace} from '../../packages/shared/src/runner/race/sim.mjs';
import {distanceAt,speedAt} from '../../packages/shared/src/runner/levels/index.mjs';
import {snapshot,expand} from '../../packages/shared/src/runner/race/wire.mjs';
import {RaceRoom} from '../../apps/server/src/race/index.mjs';
import {pilot} from './pilot.mjs';

function run(w,ms) {
  for(let n=0;n<ms;n+=R.tick)tick(w);
  return w;
}
function put(p,s){
  p.s=s;
  p.seed=seeds.filter(o=>o.s<s-.375).length;
  p.pad=items.filter(o=>o.s<s-.375).length;
  p.row=rows.filter(o=>o.end<s-.375).length;
}
function pad(diff=0,at=6000) {
  const w=startRace();
  w.t=at;
  for(const p of w.players){
    p.t=w.t;p.target=p.x=p.lastLane=0;
    put(p,52-.375-(p.i?diff:0));
  }
  return w;
}
test('01/06/10: both seats have all four edges, start mirrored and can overlap',()=>{
  const w=run(startRace(),3100);
  assert.equal(w.players[0].loot.seeds,w.players[1].loot.seeds);
  assert(w.players[0].loot.seeds>0);
  assert.equal(w.players[0].s,w.players[1].s);
  for(const p of w.players) {
    drive(p,150,[{action:p.i?'left':'right',role:'A',at:p.t,seq:1},
      {action:'up',role:'B',at:p.t,seq:2}]);
    assert.equal(p.x,0);
    assert(p.y>0);
    drive(p,200,[{action:'down',role:'B',at:p.t,seq:3}]);
    assert.equal(p.pose,'crouch');
  }
  assert.equal(itemAt({index:3,type:'attack'},0,0,4,null,4999),'magnet');
  assert.equal(itemAt({index:3,type:'attack'},0,0,-4,null,5000),'banana');
  assert.equal(itemAt({index:3,type:'attack'},0,0,0,null,6000),'magnet');
});
test('07/12: simulation clock, exact tie boundary, single use and private catch-up',()=>{
  const w=run(pad(),150);
  assert.equal(w.claims['0/r0'].mask,3);
  assert.deepEqual(w.events.filter(e=>e.type==='item').map(e=>e.i),[0,1]);
  const first=run(pad(1),220);
  assert.equal(first.claims['0/r0'].mask,1);
  const o=items[0],claim={at:6000,mask:1};
  assert(itemAt(o,0,1,0,claim,6050));
  assert.equal(itemAt(o,0,1,0,claim,6051),null);
  assert.equal(itemAt(o,0,1,21,claim,7400),'chili');
  claim.mask=3;
  for(const i of [0,1]) assert.equal(itemAt(o,0,i,22,claim,8000),null);
  assert(!items.some(o=>o.type==='double'));
  assert(!items.some(o=>rows.some(r=>r.start-.75<=o.s && o.s<=r.end+.75 && r.lanes[o.lane]==='wall')));
});
test('05/14: each attack is announced, lane dodge, late warning exemption, shield, ram only once',()=>{
  function attack(type,modify=()=>{}) {
    const w=pad();
    const a={id:3,from:0,type,lane:1,at:w.t+1450,until:w.t+5000,s:null,seen:null};
    w.attacks.push(a);
    for(const p of w.players){p.pad=items.length;p.row=rows.length;p.seed=seeds.length;}
    const [p,q]=w.players;
    if(type==='banana') p.s+=2;
    warned(w,1,3);
    modify(w,a,q);
    run(w,1900);
    return w;
  }
  for(const type of ['ram','lightning','banana']){
    const hit=attack(type);
    assert.equal(hit.players[1].hp,5);
    assert.equal(hit.events.filter(e=>e.type==='slow').length,1);
    assert.equal(hit.attacks.length,0);
    assert.equal(attack(type,(w,a,q)=>q.x=1.25).players[1].slowUntil,0);
    assert.equal(attack(type,(w,a)=>a.seen=a.at-649).players[1].slowUntil,0);
    assert.equal(attack(type,(w,a,q)=>q.loot.item='shield').players[1].loot.item,null);
    assert.equal(attack(type,(w,a,q)=>q.loot.burstAt=w.t).players[1].slowUntil,0);
  }
  assert.equal(attack('ram',w=>w.players[0].loot.energy=100).players[1].slowUntil,0);
});
test('11/16: separate pre-break contacts, shared destruction, later follower passes',()=>{
  for(const delay of [0,2]){
    const w=startRace(), [a,b]=w.players;
    for(const p of w.players){
      p.x=p.lastLane=p.target=0;put(p,rows[0].start-.375-p.i*delay);
    }
    a.loot.energy=100;
    run(w,400);
    assert.equal(a.hp,5);
    assert.equal(b.hp,delay?5:4);
    assert.equal(Object.keys(w.broken).length,1);
    assert.equal(a.loot.bursts,1);
    assert(Math.abs(pace(a,0)/speedAt(a.t)-1.1)<1e-9);
    assert.equal(a.loot.energy,0);
    assert.equal(b.loot.bursts,0);
  }
});
test('02/09: simultaneous loss draws, first loss seals, score and lead never decide',()=>{
  const both=run(startRace(),15000);
  assert.equal(both.result.winner,null);
  assert.equal(both.players[1].reason,'caught');
  const w=startRace();
  w.players[0].loot.score=99999;
  w.players[0].hp=1;w.players[0].x=0;
  put(w.players[0],rows[0].start);
  tick(w);
  assert.equal(w.players[0].reason,'broken');
  assert.equal(w.result.winner,1);
  const frozen=structuredClone(w);
  run(w,1000);
  assert.deepEqual(w,frozen);
});
test('03/04/13/15: one prescribed cart, ramp down and overtake without snapping distance',()=>{
  assert.deepEqual([0,9,10,12,20,22].map(catchUp),[0,0,0,.03,.03,.05]);
  const w=startRace(),[a,b]=w.players;
  a.s=.55;b.chiliUntil=3200;
  run(w,1500);
  assert(a.s<b.s);
  for(const p of w.players) assert.equal(p.gap,p.s-w.cart);
  assert.equal(w.cart,distanceAt(w.t)-R.cartGap);
});
test('17: loop with both fork lines and no power-ups, repeated clean laps and bounded retention',t=>{
  for(const noPads of [true,false]){
    const w=startRace(),drivers=[pilot(true),pilot(false)];
    let gap=0;
    for(let n=0;n<120000;n++) {
      if(noPads) for(const p of w.players){p.pad=items.length;p.loot.energy=0;}
      tick(w,w.players.map((p,i)=>drivers[i](p)));
      for(const a of w.attacks) warned(w,1-a.from,a.id);
      gap=Math.max(gap,...w.players.map(p=>p.gap));
      assert(!w.result);
    }
    assert(w.players.every(p=>p.s>7*LAP && p.hp===5));
    assert(gap<28);
    assert(w.events.length<50 && Object.keys(w.claims).length<5 && Object.keys(w.domino).length<3);
    assert(w.players[0].loot.seeds!==w.players[1].loot.seeds);
    if(noPads) assert(w.players.every(p=>p.loot.bursts===0));
    t.diagnostic(JSON.stringify({noPads,gap,s:w.players.map(p=>p.s),bursts:w.players.map(p=>p.loot.bursts)}));
  }
});
const socket=()=>({readyState:1,bufferedAmount:0,send(text){this.last=JSON.parse(text);}});
test('race lobby swaps once per epoch, locks on ready and retains the new seat on reconnect',()=>{
  const r=new RaceRoom('001234'),a=r.join(socket(),null,0),b=r.join(socket(),null,0);
  const cmd=(s,type,value,epoch=r.epoch)=>r.command(s,{type,value,round:r.round,epoch},1);
  const old=r.epoch, token=a.token;
  r.command(b,{type:'focus',away:true},1);
  cmd(a,'swap');
  assert.equal(a.i,0);
  r.command(b,{type:'focus',away:false},1);
  cmd(a,'swap');
  cmd(b,'swap',null,old);
  cmd(b,'ready',true,old);
  assert.deepEqual([a.i,b.i,b.ready],[1,0,false]);
  assert.equal(r.seats[1],a);
  cmd(b,'ready',true);
  cmd(a,'swap');
  assert.equal(a.i,1);
  cmd(b,'ready',false);
  cmd(b,'swap');
  assert.equal(a.i,0);
  cmd(a,'swap');
  cmd(a,'ready',true);
  cmd(b,'ready',true);
  cmd(a,'swap');
  assert.equal(r.phase,'countdown');
  assert.equal(a.i,1);
  r.advance(3002);
  r.command(a,{type:'input',round:r.round,epoch:r.epoch,seq:1,action:'left',at:5},3006);
  r.advance(3400);
  assert.deepEqual(r.world.players.map(p=>p.target),[-1,0]);
  r.remove(a,3500,false);
  assert.equal(r.join(socket(),token,3550),a);
  assert.equal(a.i,1);
  r.remove(a,3600,true);
  assert.deepEqual(r.seats,[b,null]);
  assert.equal(r.join(socket(),null,3700).i,1);
});

test('room isolation, reverse packet order, disconnect freeze and clean retry',()=>{
  const room=new RaceRoom('123456');
  const a=room.join(socket(),null,0), b=room.join(socket(),null,0);
  assert.equal(room.join(socket(),null,0),false);
  const cmd=(s,m,now)=>room.command(s,{epoch:room.epoch,round:room.round,...m},now);
  for(const s of [a,b])cmd(s,{type:'ready',value:true},0);
  room.advance(3000);
  const w=room.world;
  // B packet arrives first but B enters the pickup radius 100ms later.
  for(const p of w.players)put(p,51.33);
  cmd(b,{type:'input',action:'left',at:110,seq:1},3110);
  cmd(a,{type:'input',action:'right',at:10,seq:1},3130);
  cmd(b,{type:'input',action:'left',at:120,seq:1},3130);
  room.advance(3450);
  assert.equal(w.claims['0/r0'].mask,1);
  assert.equal(w.players[1].target,0);
  const frozen=w.t;
  room.remove(b,3500,false);room.advance(3800);
  assert.equal(w.t,frozen);
  assert.equal(room.phase,'paused');
  room.join(socket(),b.token,4000);
  assert.equal(room.phase,'countdown');
  room.advance(7300);
  assert.equal(w.claims['0/r0'].mask,1);
  assert.equal(a.ws.last.events.length,0);
  w.players[0].hp=0;
  room.advance(7450);
  assert.equal(room.phase,'result');
  assert.deepEqual(a.ws.last.world.result,b.ws.last.world.result);
  for(const s of [a,b])cmd(s,{type:'ready',value:true},7600);
  assert.equal(room.round,2);
  const fresh=expand(snapshot(room.world));
  assert.equal(fresh.t,0);
  assert.deepEqual(fresh.claims,{});
  assert(fresh.players.every(p=>p.hp===5&&p.loot.energy===0&&local(p.s)===0));
});

test('race pacing keeps live input time and absorbs asymmetric latency spikes',()=>{
  const clock=raceClock();
  clock.sync(2000,1000);
  clock.sync(2000,1020,980);  // 40 ms round trip, server offset 1000.
  clock.sync(3000,2360,1980); // A later downlink spike must not undo it.
  assert.equal(clock.time(2400,1000),2400);
  const state={world:{t:2140},now:3300,zero:1000};
  assert.equal(clock.display(2400,state,2384,16),2400);
  // A better sample revises the estimate. Neither a full stop nor a skip.
  clock.sync(3380,2420,2400);
  assert.equal(clock.time(2420,1000),2390);
  assert.equal(clock.display(2420,state,2400,20),2418);
  assert.equal(clock.display(4000,state,2418,1580),2720);
  assert.equal(clock.time(4000,1000),3970);
  clock.sync(9999,5000,4050);
  assert.equal(clock.time(5000,1000),4970);
});

test('a real input buffer plus slow transit does not cause 20 Hz stalls',()=>{
  const clock=raceClock();
  clock.sync(1000,1250,750);
  let shown=2000;
  for(let now=2016;now<=3016;now+=16){
    const server=Math.floor((now-250)/50)*50;
    const state={now:server,zero:0,world:{t:server-400}};
    const next=clock.display(now,state,shown,16);
    assert.equal(next-shown,16);
    shown=next;
  }
  assert.equal(clock.display(9000,{now:3000,zero:0,world:{t:2600}},shown,6000),3350);
});

test('presentation corrects forward travel without freezing after a late hit',()=>{
  assert.equal(progress(25.16,25,8,.02),25.16);
  assert.ok(progress(24.5,25,5,.02)>25);
  assert.ok(progress(26,25,10,.02)<25.3);
  assert.equal(progress(28,25,10,.3),28);
  let last=25;
  for(let i=1;i<=20;i++)last=progress(24.5+.1*i,last,5,.02);
  assert.equal(last,26.5);
});

test('sustained slow frames reduce detail, isolated stalls and pause gaps do not',()=>{
  const meter=frameBudget();
  for(let i=0;i<40;i++)assert.equal(meter.sample(i%10?16:500),0);
  for(let i=0;i<4;i++)assert.equal(meter.sample(100),0);
  meter.reset();
  for(let i=0;i<20;i++)assert.equal(meter.sample(44),i===19?1:0);
  for(let i=0;i<40;i++)assert.equal(meter.sample(39),1);
  for(let i=0;i<5;i++)assert.equal(meter.sample(80),i===4?2:1);
  meter.reset();
  assert.equal(meter.sample(16),2);
});

test('solo clock, both control axes, suspension, cart failure and clean restart',()=>{
  const trial=soloTrial(100),w=trial.world,p=w.players[0];
  assert.equal(w.players.length,1);
  trial.advance(3099);
  assert.equal(trial.phase,'countdown');
  assert.equal(trial.input('right',3099),false);
  trial.advance(3100);
  assert.equal(trial.phase,'running');
  assert(trial.input('right',3102.3));
  assert(trial.input('up',3103.5));
  trial.advance(3250);
  assert(p.y>0 && p.x>-.05);
  const frozen=w.t;
  trial.resume(90000);
  trial.advance(90005);
  assert.equal(w.t,frozen+5);
  assert(trial.input('down',90006));
  trial.advance(90155);
  assert.equal(p.pose,'crouch');
  trial.advance(93000);
  assert.equal(w.t,frozen+305);
  const idle=soloTrial(0);
  for(let now=3000;now<=40000;now+=50) idle.advance(now);
  assert.equal(idle.phase,'result');
  assert.equal(idle.world.result.reason,'caught');
  assert.equal(idle.world.t,idle.world.result.at);
  const fresh=soloTrial(40000);
  assert.equal(fresh.remaining,3000);
  assert.deepEqual(fresh.world,startRace({solo:true}));
  fresh.world.players[0].hp=0;
  fresh.advance(43005);
  assert.equal(fresh.world.result.reason,'broken');
});

test('solo pads and mystery boxes award only usable items, without any attacks',()=>{
  for(let lap=0;lap<4;lap++) for(const o of items){
    const w=startRace({solo:true}),p=w.players[0];
    w.t=p.t=7000;
    p.s=lap*LAP+o.s-.375;
    p.pad=o.index;
    p.x=(o.lane-1)*1.25;p.target=p.lastLane=o.lane-1;
    tick(w);
    const event=w.events.find(e=>e.type==='item');
    assert(event && ['magnet','shield','chili'].includes(event.result),o.id);
    assert.equal(event.point.type,itemAt(o,lap,0,0,null,7000,true));
    assert.equal(w.attacks.length,0);
    assert.equal(p.catchRate,0);
  }
});

test('solo: both fork paths can loop, collect and burst without a second ball',()=>{
  for(const safe of [true,false]){
    const w=startRace({solo:true}),p=w.players[0],act=pilot(safe);
    for(let n=0;n<60000;n++)tick(w,[act(p)]);
    assert(!w.result && p.s>2*LAP && p.hp===5);
    assert(p.loot.seeds>0 && p.loot.bursts>0 && p.loot.score>0);
    assert.equal(p.gap,p.s-w.cart);
    assert.equal(w.attacks.length,0);
    assert(w.events.length<50 && Object.keys(w.claims).length<5 && Object.keys(w.domino).length<3);
  }
});
