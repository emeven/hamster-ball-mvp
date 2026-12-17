import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {connect} from '../../apps/client/src/runner/net/index.mjs';
import {createState} from '../../packages/shared/src/runner/sim/index.mjs';
import {Room} from '../../apps/server/src/runner/index.mjs';
import {Link} from '../../apps/server/src/runner/weak-network.mjs';
import {getScript,getLayout} from '../../packages/shared/src/runner/levels/index.mjs';
import {baselineId} from '../../packages/shared/src/runner/weak-network.mjs';

// Virtual monotonic clock. Use the production command, probe and sealing paths.
// No client prediction or browser scheduling in this layer (see f1-browser.py).
function fixture(t, {mode='sample',host='A',rtt=220,affected='AB'}={}) {
  let time = 0;
  t.mock.method(performance,'now',()=>time);
  const room = new Room({mode,code:'123456'});
  const wire = [], jobs = [], peers = {};
  const later = (delay,run)=>jobs.push({due:time+delay,run});
  function join(p,token) {
    const ws = {readyState:1,send(data) {
      const {token,code,...m} = JSON.parse(data);
      const transit = p.rtt/2;
      wire.push({wall:time,to:p.role,arrival:time+transit,...m});
      if (m.type==='probe' && p.replies) {
        const local = time+transit+p.skew;
        const corrected = time+transit+p.error;
        later(p.rtt,()=>room.net.reply(p.seat,{...m,local,corrected},time));
      }
      if (m.type==='snap' && m.phase==='paused') {
        assert.equal(m.baseline,baselineId(m,room.layout.digest));
        const proof = {role:p.role,round:m.round,generation:m.generation,tick:m.tick,
          layout:room.layout.digest,baseline:m.baseline};
        if (p.align) later(p.rtt,()=>room.command(p.seat,{...proof,type:'baselineAck'}));
        if (m.plan && p.confirm) later(p.rtt,()=>room.command(p.seat,{...proof,type:'planAck',
          planVersion:m.plan.version,resumeAt:m.plan.resumeAt}));
      }
    }};
    p.seat = room.join(ws,token);
  }
  for (const role of host==='A'?'AB':'BA') {
    const p = peers[role] = {role,rtt:affected.includes(role)?rtt:220,replies:true,align:true,confirm:true,skew:0,error:0};
    join(p);
  }
  if (host==='B') room.command(peers.B.seat,{type:'swap',round:0,layout:room.layout,revision:room.revision,requestId:1});
  function move(ms) {
    const end = time+ms;
    while (time<end) {
      time = Math.min(time+5,end);
      for (const job of jobs.filter(j=>j.due<=time)) {
        jobs.splice(jobs.indexOf(job),1);
        job.run();
      }
      room.advance(time);
    }
  }
  function begin() {
    for (const p of Object.values(peers)) {
      p.seat.samples = Array(4).fill(p.rtt);
      room.command(p.seat,{type:'ready',revision:room.revision,requestId:p.seat.requestId+1,round:room.round,layout:room.layout});
    }
    move(3000);
    assert.equal(room.phase,'running');
  }
  begin();
  const input = (role,seq,at,action=role==='A'?'left':'up',extra={})=>
    room.command(peers[role].seat,{type:'input',round:room.round,generation:room.net.generation,
      role,at,seq,action,...extra});
  if (process.env.F1_OUT) t.after(()=>{
    const id = t.name.split('fixed sample ')[1] ?? t.name.replace(/[^A-Za-z0-9]+/g,'-');
    writeFileSync(process.env.F1_OUT+'/'+id+'.json',JSON.stringify({id,wire}),{flag:'wx'});
  });
  return {room,wire,move,begin,input,peers,later,join,now:()=>time};
}

test('D1/D3 inclusive same-link windows, enqueue breaks only consecutive count',()=>{
  for (const delta of [-1,0,1]) {
    const link = new Link();
    assert.equal(link.action(100,0),false);
    assert.equal(link.action(2100+delta,1),delta<=0);
    const b = new Link();
    b.action(0,1);
    b.action(1000);
    assert.equal(b.action(1200,5),false);
    assert.equal(b.action(5000+delta,1),delta<=0);
  }
});

test('D1 one spike, clock error, duplicate, role and order errors do not manufacture a pause',t=>{
  const {room,move,input,wire,peers:{A}} = fixture(t);
  move(500);
  A.rtt = 600;
  move(300);
  A.rtt = 220;
  move(1000);
  assert.equal(room.waitMs,200);
  assert.ok(wire.some(m=>m.type==='recalibrate'));
  input('A',1,room.state.t-48);
  const k = room.tick;
  assert.equal(room.waitMs,300);
  assert.equal(wire.find(m=>m.type==='budget').effectiveTick,k+1);
  input('A',1,1);
  input('B',1,1,'left',{role:'A'});
  input('A',2,5000);
  input('A',3,1,'up');
  input('A',4,1,'left',{round:0});
  move(70);
  assert.equal(room.tick,k);
  assert.equal(A.seat.link.late.length,1);
  assert.equal(room.phase,'running');
  move(7000);
  assert.equal(room.net.weak,false);
  assert.equal(room.waitMs,300);
});

test('D1/D4 quality checks require midpoint, fresh RTT, three corrected uplinks and sufficient samples',()=>{
  const l = new Link();
  l.goodSince = 0;
  l.samples = Array.from({length:6},(_,i)=>({rtt:300,time:500*i,offset:0,up:175}));
  assert.ok(l.stable(3000) && l.quality(3000,200));
  assert.equal(l.stable(2999),false);
  assert.equal(l.quality(3501,200),false);
  l.samples.at(-1).offset = 31;
  assert.equal(l.quality(3000,200),false);
  l.samples.at(-1).offset = 30;
  l.samples.at(-3).up = 176;
  assert.equal(l.quality(3000,200),false);
  l.samples.at(-3).up = 175;
  l.samples.at(-2).rtt = 301;
  assert.equal(l.quality(3000,200),false);
  l.samples.pop();
  assert.equal(l.stable(3000),false);
});

test('D3,D4 freeze before next seal, void queued input, preserve jump buffer and half lane',t=>{
  const {move,input,room,wire,peers:{A,B},now} = fixture(t);
  move(300);
  input('B',1,250);
  move(700);
  input('A',1,900);
  input('B',2,925);
  move(150);
  assert.ok(room.state.vx && room.state.bufferAt===925);
  input('B',3,1120);
  A.replies = B.replies = false;
  B.align = false;
  room.net.pause('disconnect',now());
  const frozen = structuredClone(room.state);
  assert.ok(wire.some(m=>m.reason==='pause-void' && m.seq===3));
  move(4000);
  assert.deepEqual(room.state,frozen);
  A.replies = true;
  move(4500);
  assert.equal(room.net.plan,undefined);
  B.replies = true;
  move(4200);
  assert.equal(room.net.plan,undefined);
  B.align = true;
  B.confirm = false;
  move(1600);
  assert.ok(room.net.planVersion>=2 && !room.net.plan);
  B.confirm = true;
  move(4000);
  assert.ok(room.net.plan);
  const cancelled = room.net.plan.version;
  B.error = -300;
  move(500);
  assert.ok(!room.net.plan && room.net.planVersion>cancelled);
  B.error = 0;
  move(5000);
  assert.equal(room.phase,'paused');
  assert.deepEqual(room.state,frozen);
  move(room.net.plan.resumeAt-now());
  assert.equal(room.phase,'running');
  assert.deepEqual(room.state,frozen);
  move(30);
  input('A',2,frozen.t+20,'right',{generation:0});
  input('A',2,frozen.t+20,'right');
  input('A',2,frozen.t+20,'right');
  move(500);
  assert.equal(wire.filter(m=>m.to==='A' && m.event?.type==='jump').length,2);
  assert.equal(wire.filter(m=>m.status==='executed' && m.role==='A' && m.seq===2).length,1);
  assert.equal(room.state.x,0);
});

test('D3 exceed cap, freeze on second late, hold through contact, protection and finish, never undo terminal',t=>{
  const {move,room,peers,input,now,wire} = fixture(t);
  peers.A.rtt = 1000;
  move(3200);
  assert.equal(room.waitMs,400);
  input('A',1,2700);
  move(100);
  input('A',2,2800);
  assert.equal(room.phase,'paused');
  const k = structuredClone(room.state);
  move(6000);
  assert.deepEqual(room.state,k);
  peers.A.rtt = 220;
  for (let i=0; i<1400 && room.phase==='paused'; i++) move(10);
  assert.equal(room.phase,'running');
  while (!room.state.hits && room.state.t<6000) move(10);
  assert.ok(room.state.invulnerableUntil>room.state.t);
  room.net.pause('disconnect',now());
  const hit = structuredClone(room.state);
  move(6200);
  assert.deepEqual(room.state,hit);
  move(2500);
  assert.equal(room.state.hits,1);
  assert.equal(wire.filter(m=>m.to==='A' && m.event?.type==='hit').length,1);
  move(14000);
  const terminal = structuredClone(room.state);
  assert.equal(room.phase,'lost');
  room.net.pause('timeout',now());
  move(10000);
  assert.deepEqual(room.state,terminal);
});

test('D3,D5 missing round trips at exactly two seconds, crouch, repeated freezes, restart at low tier',t=>{
  const {room,move,peers,input,now,begin,wire} = fixture(t,{mode:'drill',rtt:600});
  move(1000);
  peers.B.replies = false;
  move(500);
  const timeout = peers.B.seat.link.last+2000;
  move(timeout-now()-500);
  input('B',1,now()-room.start-50,'down');
  move(499);
  assert.equal(room.phase,'running');
  move(1);
  assert.equal(room.phase,'paused');
  assert.equal(room.state.pose,'crouch');
  peers.A.rtt = peers.B.rtt = 40;
  peers.B.replies = true;
  move(8000);
  assert.equal(room.waitMs,400);
  assert.equal(room.phase,'running');
  move(20000-room.state.t);
  // Last tick can finish on an exact multiple of the clock.
  assert.equal(room.phase,'won');
  assert.equal(wire.filter(m=>m.to==='A' && m.event?.type==='won').length,1);
  begin();
  assert.equal(room.waitMs,50);
  assert.equal(room.net.generation,0);
  assert.equal(room.net.version,0);
});

test('D3 freeze immediately before finish and reconnect in countdown, preserve K and event watermark',t=>{
  const {room,move,peers:{A},now,join} = fixture(t,{mode:'drill'});
  move(20150);
  const frozen = structuredClone(room.state);
  assert.ok(frozen.t>=19900 && frozen.t<20000);
  room.net.pause('disconnect',now());
  move(5000);
  assert.ok(room.net.plan);
  const token = A.seat.token;
  room.disconnect(A.seat,false);
  join(A,token);
  assert.equal(room.net.plan,undefined);
  move(6000);
  assert.deepEqual(room.state,frozen);
  move(3000);
  assert.equal(room.phase,'won');
  const committed = room.state.eventId;
  room.net.pause('late',now());
  move(2000);
  assert.equal(room.phase,'won');
  assert.equal(room.state.eventId,committed);
});

for (const rtt of [500,600]) for (const bad of ['A','B','AB']) for (const host of 'AB') {
  for (const group of ['low','high','stable']) {
    const id = [group,rtt,bad,host].join('-');
    test('D2/D5 fixed sample '+id,t=>{
      const {room,move,peers,wire,later,input} = fixture(t,{host,affected:bad,rtt:group==='high'?rtt:220});
      const opening = room.waitMs;
      const expected = rtt===500?350:400;
      move(750);
      for (const p of Object.values(peers)) p.rtt = group!=='stable' && bad.includes(p.role)?rtt:220;
      for (const edge of getScript('A',{mode:'sample'})) {
        later(edge.at-750+peers[edge.role].rtt/2,()=>input(edge.role,edge.seq,edge.at,edge.action));
      }
      move(13000);
      assert.equal(opening,group==='high'?expected:200);
      assert.equal(room.waitMs,group==='stable'?200:expected);
      assert.equal(room.phase,'won');
      assert.equal(room.state.hp,5);
      assert.equal(wire.filter(m=>m.status==='executed').length,8);
      assert.ok(!wire.some(m=>m.phase==='paused' || m.status==='rejected'));
      for (const role of 'AB') {
        assert.equal(wire.some(m=>m.to===role && m.type==='budget'),group==='low');
      }
    });
  }
}

test('D1/D3 numbered probe bound and timeout, no cross-seat votes',t=>{
  const {room,move,peers:{A,B},wire,now,input} = fixture(t);
  move(600);
  input('A',1,200);
  input('B',1,200);
  assert.equal(room.phase,'running');
  A.replies = false;
  move(1200);
  assert.equal(A.seat.link.flights.size,4);
  const probe = wire.findLast(m=>m.type==='probe' && m.role==='A');
  room.net.reply(B.seat,{...probe,local:now(),corrected:now()},now());
  assert.equal(A.seat.link.flights.size,4);
  move(500);
  assert.equal(room.phase,'paused');
  assert.equal(room.net.reason,'timeout');
});

test('D4/D5 degrade again during recovery and after commit, no repeated penalties or waiting debt',t=>{
  const {room,move,peers:{A},now,wire} = fixture(t,{mode:'drill'});
  for (let i=1;i<=2;i++) {
    move(500);
    A.replies = false;
    move(2700);
    const frozen = structuredClone(room.state);
    assert.equal(room.phase,'paused');
    assert.equal(room.net.generation,i);
    A.replies = true;
    move(5000);
    const old = room.net.plan;
    assert.ok(old);
    A.skew = 120;
    move(500);
    assert.equal(room.net.plan,undefined);
    assert.ok(room.net.planVersion>old.version);
    A.skew = 0;
    move(5000);
    assert.deepEqual(room.state,frozen);
    const current = room.net.plan;
    move(current.resumeAt-now());
    assert.equal(room.phase,'running');
    assert.equal(room.net.committed,current.version);
    assert.deepEqual(room.state,frozen);
    move(200);
    assert.deepEqual(room.state,frozen);
    move(20);
    assert.ok(room.state.t>frozen.t && room.state.t<frozen.t+20);
    assert.equal(wire.filter(m=>m.type==='info' && m.to==='A' && m.phase==='running' &&
      m.generation===i).length,1);
  }
});

test('D4 client requires matching baseline and commit, discards old forwards, ACKs, touches and events',t=>{
  let time = 1000, socket;
  t.mock.method(performance,'now',()=>time);
  const sent = [], events = [], native = globalThis.WebSocket;
  globalThis.WebSocket = class {
    readyState = 1;
    constructor() { socket = this; }
    send(data) { sent.push(JSON.parse(data)); }
    close() {}
  };
  const client = connect({url:'ws://test',mode:'drill',code:'123456',onEvent:e=>events.push(e)});
  t.after(()=>{client.close(); globalThis.WebSocket = native;});
  const receive = m=>socket.onmessage({data:JSON.stringify(m)});
  const layout = getLayout('drill',2.7);
  const info = {type:'info',role:'A',round:1,mode:'drill',gap:2.7,now:time,start:0,
    layout,waitMs:200,phase:'running',generation:0};
  socket.onopen();
  receive(info);
  assert.ok(client.send('left'));
  const edge = sent.at(-1);
  const state = {...createState('drill'),t:800,eventId:2};
  const snap = {type:'snap',round:1,generation:1,phase:'paused',state,now:time,start:0,
    waitMs:200,tick:48,eventId:2,last:{A:1,B:1},ack:{A:0,B:1},executedAt:{A:0,B:10},pending:[]};
  snap.baseline = baselineId(snap,layout.digest);
  const pause = {...info,phase:'paused',generation:1,baseline:snap.baseline,
    voided:[{role:'A',seq:1,generation:0}]};
  receive(pause);
  receive({...snap,state:{...state,hp:2}});
  assert.ok(!sent.some(m=>m.type==='baselineAck'));
  receive(snap);
  assert.equal(sent.at(-1).type,'baselineAck');
  const plan = {version:1,countAt:2000,resumeAt:5000};
  receive({...pause,plan,planVersion:1});
  receive({...snap,plan,planVersion:1});
  assert.equal(sent.at(-1).type,'planAck');
  receive({...pause,planVersion:2});
  receive({...pause,plan,planVersion:1});
  time = 5100;
  receive({...info,generation:1,planVersion:1,committed:1});
  assert.equal(client.report().info.plan,undefined);
  assert.equal(client.send('right'),false);
  assert.deepEqual(client.frame(),state);
  const next = {version:3,countAt:6200,resumeAt:9200};
  receive({...pause,plan:next,planVersion:3});
  receive({...snap,plan:next,planVersion:3});
  time = 9300;
  assert.equal(client.send('right'),false);
  receive({...info,generation:1,planVersion:3,committed:3,start:8400});
  receive(edge);
  receive({...edge,type:'ack',status:'executed'});
  receive({...snap,generation:0,tick:60});
  for (const [generation,eventId] of [[0,3],[1,2],[1,3],[1,3]]) {
    receive({type:'event',round:1,generation,eventId,event:{type:'steer',at:850}});
  }
  assert.equal(events.length,1);
  assert.equal(client.report().inputs[0].reason,'pause-void');
  assert.equal(client.send('left',9200),false);
  assert.equal(client.frame().x,0);
  assert.ok(client.send('right'));
  assert.equal(sent.at(-1).generation,1);
  assert.equal(sent.at(-1).at,900);
  assert.equal(sent.filter(m=>m.type==='input').length,2);
});

test('D4 alternating 260/340 ms RTT during pause can negotiate without clearing the other seat',t=>{
  const {room,move,peers,now}=fixture(t,{mode:'drill',rtt:260});
  move(500);
  room.net.pause('timeout',now());
  const frozen=structuredClone(room.state);
  for(let i=0;i<60 && room.phase==='paused';i++){
    peers.B.rtt=i%2 ? 260:340;
    move(250);
    if(room.phase==='paused')assert.deepEqual(room.state,frozen);
  }
  assert.equal(room.phase,'running');
  assert.equal(room.net.generation,1);
  assert.ok(room.waitMs>=220 && room.waitMs<=400);
});

test('D4 a missing probe from A does not mark a healthy teammate unstable',t=>{
  const {room,move,peers,now}=fixture(t,{mode:'drill'});
  move(500);
  peers.A.replies=false;
  room.net.pause('timeout',now());
  assert.equal(room.snap().unstable,'');
  move(1800);
  assert.equal(room.snap().unstable,'A');
  peers.A.replies=true;
  move(8500);
  assert.equal(room.phase,'running');
});

test('D3 a lost probe triggers an early retry without freezing play',t=>{
  const {room,move,peers,wire}=fixture(t,{mode:'drill'});
  move(500);
  peers.B.replies=false;
  move(550);
  peers.B.replies=true;
  move(400);
  assert.ok(wire.some(m=>m.type==='recalibrate' && m.to==='B'));
  move(3000);
  assert.equal(room.net.generation,0);
});

test('D2 repeated over-cap RTT reduces only that peer’s periodic snapshots, then restores them',t=>{
  const {room,move,peers,wire}=fixture(t,{mode:'drill',rtt:900,affected:'A'});
  const measure=()=>{
    wire.length=0;
    move(1000);
    return ['A','B'].map(role=>wire.filter(m=>m.to===role && m.type==='snap').length);
  };
  move(3050); // sample away from a floating-point tick boundary
  const [a,b]=measure();
  assert.equal(a,10);
  assert.ok(b>=30);
  assert.equal(room.waitMs,400);
  assert.equal(room.net.generation,0);
  peers.A.rtt=220;
  move(4500);
  assert.ok(measure()[0]>=30);
});

test('D2 expired thinning with missing probes does not restore full traffic before timeout',t=>{
  const {room,move,peers,wire,now}=fixture(t,{mode:'drill',rtt:900,affected:'A'});
  move(3300);
  const link=peers.A.seat.link;
  assert.ok(link.thinUntil>now());
  peers.A.rtt=220;
  move(2000);
  peers.A.replies=false;
  move(400);
  const until=link.thinUntil;
  assert.ok(until>now() && until<link.last+2000);
  move(until-now()+5);
  wire.length=0;
  move(500);
  const count=role=>wire.filter(m=>m.to===role && m.type==='snap').length;
  assert.equal(room.phase,'running');
  assert.ok(count('A')<=6,'stalled peer got '+count('A')+' snapshots in 500 ms');
  assert.ok(count('B')>=14);
  move(link.last+2000-now());
  assert.equal(room.phase,'paused');
  assert.equal(room.net.reason,'timeout');
  assert.equal(room.waitMs,400);
});
