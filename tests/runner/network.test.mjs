import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { writeFile } from 'node:fs/promises';
import net from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { attachRunner, waitSteps } from '../../apps/server/src/runner/index.mjs';
import { connect } from '../../apps/client/src/runner/net/index.mjs';
import { baselineId, tuning } from '../../packages/shared/src/runner/weak-network.mjs';
import { snapshotDecoder } from '../../packages/shared/src/runner/protocol/index.mjs';
import { getLayout, getScript, distanceAt } from '../../packages/shared/src/runner/levels/index.mjs';

async function until(predicate, label, limit = 6000) {
  const start = performance.now();
  while (!predicate()) {
    if (performance.now() - start > limit) assert.fail('timeout: '+label);
    await sleep(5);
  }
}

async function listen(server) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return server.address().port;
}

// Delay the TCP stream, including WS control frames, so the authority measures
// client latency itself. No client clock changes or private room mutations.
async function fixture(t, lag = 0) {
  const server = http.createServer();
  const wss = attachRunner(server);
  const port = await listen(server);
  const url = 'ws://127.0.0.1:'+port+'/v3/ws';
  const sockets = new Set();
  const proxy = net.createServer(client=>{
    const upstream = net.connect(port,'127.0.0.1');
    for (const [a,b] of [[client,upstream],[upstream,client]]) {
      sockets.add(a);
      a.setNoDelay(true);
      a.on('data',bytes=>setTimeout(()=>{ if (!b.destroyed) b.write(bytes); },lag));
      a.on('error',()=>a.destroy());
      a.on('close',()=>{ sockets.delete(a); b.destroy(); });
    }
  });
  t.after(()=>{
    for (const s of sockets) s.destroy();
    for (const ws of wss.clients) ws.terminate();
    proxy.close();
    wss.close();
    server.close();
  });
  return {url, slow:'ws://127.0.0.1:'+await listen(proxy)+'/v3/ws'};
}

test('T08a authoritative RTT profiles (slower endpoint, inclusive cutoffs)', () => {
  for (const [rtt,n] of [[50,3],[60,3],[61,5],[120,5],[121,8],[150,8],[200,8],[201,12],[250,12],[300,12],[350,12]]) {
    const fast = [10,11,12], slow = [rtt,rtt,rtt];
    assert.equal(waitSteps(fast,slow),n);
    assert.equal(waitSteps(slow,fast),n);
    assert.equal(waitSteps(fast,[rtt]),8);
  }
});

// These raw clients share the server's monotonic clock. Keep transport delay
// real and answer the numbered game probes independently of player inputs.
async function openPeer(endpoint, join) {
  const ws = new WebSocket(endpoint), messages = [];
  const send = m=>ws.send(JSON.stringify(m));
  const info = ()=>messages.findLast(m=>m.type==='info');
  const decode=snapshotDecoder();
  ws.onmessage = e=>{
    const m = decode(JSON.parse(e.data));
    if (m.type!=='probe') return messages.push(m);
    const local = performance.now();
    send(m.id==null ? m : {...m,local,corrected:local});
  };
  await once(ws,'open');
  send({type:'join',...join});
  await until(info,'join');
  return {ws,send,messages,info};
}

async function recover(t, peers, round, previousGeneration) {
  const generation = previousGeneration+1;
  const paused = m=>m.type==='snap' && m.phase==='paused' &&
    m.round===round && m.generation===generation;
  await until(()=>peers.every(p=>p.messages.some(paused)),'both frozen');
  const frozen = peers[0].messages.find(paused);
  const proofs = peers.map(p=>{
    const {role,mode,gap,layout} = p.info();
    assert.equal(layout.digest,getLayout(mode,gap).digest);
    const snap = p.messages.find(paused);
    assert.equal(snap.tick,frozen.tick);
    assert.equal(snap.baseline,frozen.baseline);
    assert.equal(baselineId(snap,layout.digest),snap.baseline);
    return {round,generation,role,tick:snap.tick,baseline:snap.baseline,layout:layout.digest};
  });
  peers.forEach((p,i)=>p.send({type:'baselineAck',...proofs[i]}));

  // Keep the original deadline per phase. No input is legal at countdown zero
  // until both clients see the server's matching commit.
  await until(()=>peers.every(p=>p.info().plan),'both have recovery plan');
  const {version,countAt,resumeAt} = peers[0].info().plan;
  assert.ok(countAt>=frozen.now+tuning.stable+tuning.distribute);
  assert.equal(resumeAt,countAt+tuning.countdown);
  for (const [i,p] of peers.entries()) {
    const m = p.info();
    assert.equal(m.phase,'paused');
    assert.equal(m.generation,generation);
    assert.equal(m.planVersion,version);
    assert.deepEqual(m.plan,{version,countAt,resumeAt});
    assert.equal(m.baseline,frozen.baseline);
    p.send({type:'planAck',...proofs[i],planVersion:version,resumeAt});
  }
  const running = m=>m.type==='snap' && m.phase==='running' && m.generation===generation;
  await until(()=>peers.every(p=>p.messages.some(running)),'both resumed');
  for (const p of peers) {
    const commit = p.messages.find(running);
    assert.equal(commit.round,round);
    assert.equal(commit.committed,version);
    assert.ok(commit.now>=resumeAt);
    assert.equal(commit.start,resumeAt-frozen.state.t);
    assert.equal(commit.tick,frozen.tick);
    assert.deepEqual(commit.state,frozen.state);
    assert.equal(commit.eventId,frozen.eventId);
    assert.deepEqual(commit.ack,frozen.ack);
    for (const snap of p.messages.filter(paused)) {
      assert.equal(snap.tick,frozen.tick);
      assert.deepEqual(snap.state,frozen.state);
    }
  }
  t.diagnostic(JSON.stringify({round,generation,tick:frozen.tick,version,
    countdownMs:resumeAt-countAt,waitMs:peers[0].info().waitMs}));
}

test('T08d/T10b duplicate packet, stale round, role spoof, disconnect & resume', async t=>{
  const {url} = await fixture(t);
  const code='234567', mode='drill', gap=2.16;
  const open = token=>openPeer(url,{code,mode,gap,token});
  const a = await open(), b = await open();
  await until(()=>[a,b].every(p=>p.info().players===2),'both seats online');
  for (const user of [a,b]) user.send({type:'ready',requestId:1,revision:user.info().revision,round:0,layout:getLayout(mode,gap)});
  await until(()=>a.info().phase==='running','start');
  const {round, start, generation} = a.info();
  const edge = {type:'input',role:'A',round,generation,seq:1,action:'left',at:performance.now()-start};
  a.send(edge);
  a.send(edge);
  a.send({...edge,seq:2,round:0});
  b.send({...edge,seq:3});
  await until(()=>a.messages.some(m=>m.type==='snap' && m.state.x===-1.25),'left');
  assert.equal(b.messages.filter(m=>m.type==='input').length,1);
  for (const user of [a,b]) assert.ok(user.messages.some(m=>m.type==='ack' && m.status==='rejected'));
  b.ws.close();
  await until(()=>a.info().phase==='paused','pause');
  await sleep(1000);
  const resumed = await open(b.info().token);
  await recover(t,[a,resumed],round,generation);
  await until(()=>resumed.messages.some(m=>m.type==='snap' && m.phase==='running'),'resume');
  const snap = resumed.messages.findLast(m=>m.type==='snap');
  assert.equal(snap.state.x,-1.25);
  assert.equal(snap.state.maxGap,2.16);
  assert.equal(snap.round,round);
});

// Optional 100 s remote route, e.g. RUNNER_FULL=B RUNNER_LOG=/tmp/ab.json
// node --test tests/runner/network.test.mjs (LOG excludes resume credentials).
const route = process.env.RUNNER_FULL;
const mode = route ? 'full' : 'sample';
test('T02/T08/T10 '+mode+' with delayed joiner, victory and same-route retry', async t=>{
  const {url,slow} = await fixture(t,125);
  const players = [];
  let finished;
  function player(endpoint) {
    const p = {info:{},events:[]};
    p.client = connect({url:endpoint,code:'123456',mode,gap:2.70,
      onChange:i=>{p.info=i;},onEvent:e=>p.events.push(e)});
    players.push(p);
    return p;
  }
  const host=player(url);
  const all = predicate=>players.every(p=>predicate(p.info));
  try {
    await until(()=>host.info.players===1,'host joins');
    const joiner=player(slow);
    await until(()=>all(i=>i.players===2),'both join');
    assert.equal(joiner.info.role,'B');
    if (!route) {
      host.client.swap();
      await until(()=>host.info.role==='B' && joiner.info.role==='A','swap');
    }
    for (const p of players) p.client.ready();
    await until(()=>all(i=>i.phase==='running'),'first countdown');
    assert.equal(joiner.client.send(route?'left':'down'),false);
    const script = getScript(route || 'A',{mode});
    let i = 0;
    await until(()=>{
      for (const p of players) {
        const state = p.client.frame();
        p.client.submitted();
        // A's road can trail the input clock on delayed links. Project back
        // to input time before measuring the script's original spatial lead.
        const progress=state.s+state.speed*(state.t-(state.roadT??state.t))/1000;
        while (script[i]?.role===p.info.role && (route ? progress >= distanceAt(script[i].at) : state.t >= script[i].at)) {
          assert.ok(p.client.send(script[i++].action));
        }
      }
      return all(j=>['lost','won'].includes(j.phase));
    },'terminal snapshots',route ? 110000 : 18000);
    await until(()=>players.every(p=>p.client.report().state.status!=='running'),'final state');
    finished = players.map(p=>p.client.report());
    for (const p of players) {
      const {state,metrics} = p.client.report();
      t.diagnostic(JSON.stringify({role:p.info.role,rtt:metrics.rtt,waitMs:metrics.waitMs,rejected:metrics.rejected,hp:state.hp}));
      assert.equal(state.status,'won');
      assert.equal(state.hp,5);
      assert.equal(metrics.rejected,0);
      assert.equal(metrics.waitMs,200);
    }
    assert.equal(i,script.length);
    assert.deepEqual(host.client.report().state,joiner.client.report().state);
    assert.deepEqual(host.events,joiner.events);
    if(route) {
      const r=finished[0].state.rewards;
      assert.equal(r.seeds, /[AC]/.test(route)?180:150);
      assert.equal(r.combo,r.seeds);
      assert.equal(r.bursts,2);
      const keys=host.events.filter(e=>e.key).map(e=>e.key);
      assert.equal(new Set(keys).size,keys.length);
    }
    const original = host.client.report().layout;
    const round = host.info.round;
    host.client.ready();
    await until(()=>joiner.info.otherReady,'one ready');
    assert.equal(joiner.info.round,round);
    joiner.client.ready();
    await until(()=>all(i=>i.phase==='countdown' && i.round===round+1),'retry countdown');
    await until(()=>all(i=>i.phase==='running'),'retry starts');
    for (const p of players) {
      assert.deepEqual(p.client.report().layout,original);
      if(route) assert.equal(p.client.frame().rewards.score,0);
      assert.equal(p.client.frame().hp,5);
      assert.equal(p.client.frame().gap,2.70);
    }
  } finally {
    const reports = finished ?? players.map(p=>p.client.report());
    for (const p of players) p.client.close();
    if (process.env.RUNNER_LOG) {
      await writeFile(process.env.RUNNER_LOG, JSON.stringify({route:route || 'A',mode,reports}), {flag:'wx'});
    }
  }
});

test('BUG-001 sealed, clock, order and duplicate edges cannot change the lane twice', async t=>{
  const {url} = await fixture(t);
  const mode = 'drill', code = '285671';
  async function join() {
    const ws = new WebSocket(url);
    const messages = [];
    ws.onmessage = e=>messages.push(JSON.parse(e.data));
    await once(ws,'open');
    const send = data=>ws.send(JSON.stringify(data));
    send({type:'join',code,mode});
    await until(()=>messages.some(m=>m.type==='info'),'join');
    return {send,messages,info:()=>messages.findLast(m=>m.type==='info')};
  }
  const a = await join(), b = await join();
  await until(()=>[a,b].every(p=>p.info().players===2),'both seats online');
  for (const p of [a,b]) p.send({type:'ready',requestId:1,revision:p.info().revision,round:0,layout:getLayout(mode,2.7)});
  await until(()=>a.messages.some(m=>m.type==='snap' && m.tick>=10),'sealed steps');
  const {round,start} = a.messages.findLast(m=>m.type==='info');
  const edge = {type:'input',round,role:'A',seq:1,at:performance.now()-start,action:'left'};
  a.send(edge);
  a.send({...edge,seq:2,at:edge.at-1});
  a.send({...edge,seq:3,at:edge.at+5000});
  a.send({...edge,seq:4,at:1});
  a.send({...edge,seq:0});
  for (const seq of [1,2]) b.send({...edge,role:'B',seq,action:'up',at:edge.at+seq});
  await until(()=>a.messages.some(m=>m.type==='snap' && m.state.x===-1.25),'arrived');
  a.send(edge);
  await until(()=>a.messages.filter(m=>m.status==='executed').length===2,'cached ACK');
  const rejected = a.messages.filter(m=>m.status==='rejected');
  assert.deepEqual(rejected.map(m=>m.reason),['order','clock','late','seq']);
  assert.equal(rejected[2].lateMs,rejected[2].sealedOnArrival-1);
  assert.ok(rejected.every(m=>m.effectiveAt===null));
  assert.ok(b.messages.some(m=>m.status==='buffered' && m.seq===2));
  for (const p of [a,b]) {
    assert.equal(p.messages.filter(m=>m.event?.type==='steer').length,1);
    assert.equal(p.messages.findLast(m=>m.type==='snap').ack.A,1);
  }
});

test('BUG-001 fast transport pong but slow game messages use end-to-end RTT', async t=>{
  const {url} = await fixture(t);
  // A gateway can terminate WS ping/pong locally. Delay application traffic
  // only, leaving native control frames untouched. The client clock is real.
  const send = WebSocket.prototype.send;
  t.mock.method(WebSocket.prototype,'send',function(data) {
    setTimeout(()=>{ if (this.readyState===1) send.call(this,data); },220);
  });
  const players = [];
  t.after(()=>{ for (const p of players) p.client.close(); });
  for (const n of [1,2]) {
    const p = {info:{}};
    p.client = connect({url,code:'423567',mode:'drill',onChange:i=>p.info=i});
    players.push(p);
    await until(()=>p.info.players===n,'join');
  }
  for (const p of players) p.client.ready();
  await until(()=>players.every(p=>p.info.phase==='running'),'start');
  const a = players[0].client;
  assert.ok(a.send('left'));
  await sleep(180);
  assert.equal(a.frame().x,-1.25);
  await sleep(600);
  const {inputs,metrics} = a.report();
  t.diagnostic(JSON.stringify({rtt:metrics.rtt,waitMs:metrics.waitMs,status:inputs[0].status,reason:inputs[0].reason}));
  assert.equal(metrics.waitMs,200);
  assert.equal(inputs[0].status,'executed');
  for (const p of players) {
    assert.equal(p.client.report().state.x,-1.25);
    assert.equal(p.client.report().events.filter(e=>e.type==='steer').length,1);
  }
});

test('BUG-002 high latency needs repeated evidence from one seat and stays bounded', () => {
  const fast = [20,22,24];
  for (const [samples,steps] of [
    [[50,55,600],12], [[600,600],8],
    [[400,400,400],18], [[400,401,458],21], [[500,500,500],21],
    [[600,600,600],24], [[900,950,1500],24],
  ]) {
    assert.equal(waitSteps(fast,samples),steps);
    assert.equal(waitSteps(samples,fast),steps);
  }
  assert.equal(waitSteps([400,400,400],[]),18);
  assert.equal(waitSteps([50,60,500],[60,70,500]),12);
  assert.equal(waitSteps([400,400,400],[500,500,500]),21);
});

test('BUG-002 400 ms link plus three uplink bursts, resume and a truly sealed edge', async t=>{
  const {url,slow} = await fixture(t,200);
  const mode = 'drill', code = '534267';
  const join = (endpoint,token)=>openPeer(endpoint,{mode,code,token});
  let a = await join(slow);
  const b = await join(url);
  await until(()=>[a,b].every(p=>p.info().players===2),'both seats online');
  for (const p of [a,b]) p.send({type:'ready',requestId:1,revision:p.info().revision,round:0,layout:getLayout(mode,2.70)});
  await until(()=>a.info().phase==='running','countdown');
  const {waitMs,round,token,generation} = a.info();
  assert.ok(waitMs>=300 && waitMs<=400);
  async function tap(seq,action,extra) {
    // Client and server share the test process's monotonic epoch. Hold the
    // edge before the TCP proxy to recreate the three measured arrival ages.
    const at = performance.now()-a.info().start;
    await sleep(extra);
    const edge = {type:'input',role:'A',round,generation:a.info().generation,seq,action,at};
    a.send(edge);
    a.send(edge);
    const receipts = ()=>a.messages.filter(m=>m.type==='ack' && m.seq===seq);
    await until(()=>receipts().some(m=>m.status!=='received'),'final ack');
    const ack = receipts().at(-1);
    assert.equal(ack.generation,edge.generation);
    assert.equal(ack.waitMs,waitMs);
    assert.ok(ack.receivedGameTime-at>=198+extra);
    return ack;
  }
  for (const [seq,action,delay,x] of [[1,'left',38,-1.25],[2,'right',55,0],[3,'right',91,1.25]]) {
    if (seq===3) {
      a.ws.close();
      await until(()=>b.info().phase==='paused','pause');
      a = await join(slow,token);
      assert.equal(a.info().waitMs,waitMs);
      await recover(t,[b,a],round,generation);
    }
    const ack = await tap(seq,action,delay);
    assert.equal(ack.status,'executed');
    assert.ok(ack.effectiveAt>ack.sealedOnArrival);
    await until(()=>a.messages.some(m=>m.type==='snap' && m.ack.A===seq && m.state.x===x),'settle');
  }
  const late = await tap(4,'left',300);
  assert.equal(late.status,'rejected');
  assert.equal(late.reason,'late');
  assert.ok(late.lateMs>0);
  assert.deepEqual(b.messages.filter(m=>m.type==='event' && m.event.type==='steer').map(m=>m.event.target),[-1,0,1]);
  assert.equal(b.messages.findLast(m=>m.type==='snap').state.x,1.25);
});

for (const release of ['leave','close','countdown','empty']) test('lobby seat release: '+release, async t=>{
  const {url}=await fixture(t);
  const code='001234', mode='sample';
  const open=intent=>openPeer(url,{code,mode,intent});
  const a=await open('create'), b=await open('join');
  await until(()=>a.info().players===2,'pair');
  const ready=p=>p.send({type:'ready',round:0,requestId:1,revision:p.info().revision,layout:p.info().layout});
  ready(a);
  await until(()=>a.info().ready,'ready');
  if(release==='countdown'){
    ready(b);
    await until(()=>b.info().phase==='countdown','countdown');
  }
  const close=async(p,explicit=false)=>{
    const done=once(p.ws,'close');
    if(explicit)p.send({type:'leave'});
    else p.ws.close();
    await done;
  };
  const rejected=async(token,pattern)=>{
    const ws=new WebSocket(url);
    await once(ws,'open');
    const reply=once(ws,'message');
    ws.send(JSON.stringify({type:'join',code,token,intent:'join'}));
    assert.match(JSON.parse((await reply)[0].data).message,pattern);
  };
  await rejected(undefined,/已满/);
  await close(b,release==='leave');
  await until(()=>a.info().players===1,'free slot');
  assert.equal(a.info().ready,false);
  assert.equal(a.info().phase,'waiting');
  if(release==='empty'){
    await close(a);
    await rejected(a.info().token,/过期/);
    const fresh=await open('join');
    assert.equal(fresh.info().code,code);
    assert.equal(fresh.info().role,'A');
    assert.notEqual(fresh.info().token,a.info().token);
    assert.equal(fresh.info().players,1);
    return;
  }
  const c=await open('join');
  assert.equal(c.info().role,b.info().role);
  assert.notEqual(c.info().token,b.info().token);
  await rejected(b.info().token,/过期/);
  await until(()=>a.info().players===2,'replacement');
  assert.equal(a.info().otherReady,false);
  assert.equal(c.info().phase,'waiting');
  await close(a,true);
  await until(()=>c.info().players===1,'owner left');
  assert.equal((await open('join')).info().role,a.info().role);
});

test('frozen run reserves the offline seat until explicit exit', async t=>{
  const {url}=await fixture(t);
  const code='012007';
  const a=await openPeer(url,{code,intent:'create'}), b=await openPeer(url,{code,intent:'join'});
  await until(()=>a.info().players===2,'pair');
  for(const p of [a,b])p.send({type:'ready',requestId:1,revision:p.info().revision,round:0,layout:p.info().layout});
  await until(()=>b.info().phase==='running','start');
  b.ws.close();
  await until(()=>a.info().phase==='paused','freeze');
  const third=new WebSocket(url);
  await once(third,'open');
  const reply=once(third,'message');
  third.send(JSON.stringify({type:'join',code,intent:'join'}));
  assert.match(JSON.parse((await reply)[0].data).message,/等待原队友重连/);
  assert.equal(a.info().phase,'paused');
  a.send({type:'leave'});
  await once(a.ws,'close');
  assert.equal((await openPeer(url,{code,intent:'create'})).info().players,1);
});

async function requestRoom(url, code, extra={}) {
  const ws=new WebSocket(url);
  await once(ws,'open');
  const first=once(ws,'message');
  ws.send(JSON.stringify({type:'join',intent:'join',code,...extra}));
  return {ws,result:JSON.parse((await first)[0].data)};
}

test('same code: first two arrivals share one room, simultaneous third rejected',async t=>{
  const {url}=await fixture(t);
  const code='000001';
  const attempts=await Promise.all(Array.from({length:3},()=>requestRoom(url,code)));
  const admitted=attempts.map(p=>p.result).filter(m=>m.type==='info').sort((a,b)=>a.players-b.players);
  assert.deepEqual(admitted.map(m=>[m.code,m.players,m.role,m.round,m.phase]),
    [[code,1,'A',0,'waiting'],[code,2,'B',0,'waiting']]);
  assert.notEqual(admitted[0].token,admitted[1].token);
  assert.match(attempts.find(p=>p.result.type==='error').result.message,/已满/);
  assert.match((await requestRoom(url,code,{intent:'create'})).result.message,/已占用/);
  assert.match((await requestRoom(url,'01234')).result.message,/六位/);
  assert.equal((await requestRoom(url,'000002')).result.players,1);
});

test('same code: empty paused run replaced on fresh join, old tokens cannot take seats',async t=>{
  const {url}=await fixture(t);
  const code='010203';
  const a=await openPeer(url,{code,intent:'create'}), b=await openPeer(url,{code,intent:'join'});
  await until(()=>a.info().players===2,'pair');
  for(const p of [a,b])p.send({type:'ready',requestId:1,revision:p.info().revision,round:0,layout:p.info().layout});
  await until(()=>b.info().phase==='running','start');
  const old=[a.info().token,b.info().token];
  a.ws.close();
  await until(()=>b.info().phase==='paused','freeze');
  const closed=once(b.ws,'close');
  b.ws.close();
  await closed;
  assert.match((await requestRoom(url,code,{intent:'create'})).result.message,/已占用/);
  const {result}=await requestRoom(url,code);
  assert.deepEqual([result.phase,result.players,result.round,result.role,result.ready],['waiting',1,0,'A',false]);
  for(const token of old)assert.match((await requestRoom(url,code,{token})).result.message,/过期/);
  assert.equal((await requestRoom(url,code)).result.role,'B');
});

test('peer relay: single use, read-only, isolated from seats and tied to its primary',async t=>{
  const {url}=await fixture(t);
  const code='792315',mode='drill';
  const a=await openPeer(url,{code,mode,relay:true});
  const b=await openPeer(url,{code,mode,relay:true});
  const key=b.info().relayKey;
  assert.ok(key && key!==b.info().token && key!==a.info().relayKey);
  async function subscribe(key) {
    const ws=new WebSocket(url);
    const closed=once(ws,'close');
    await once(ws,'open');
    ws.send(JSON.stringify({type:'relay',code,key}));
    return {ws,closed};
  }
  const invalid=await subscribe(b.info().token);
  assert.equal((await invalid.closed)[0].code,1008);
  const feed=await subscribe(key);
  await sleep(30);
  const second=await subscribe(key);
  assert.equal((await second.closed)[0].code,1008);
  feed.ws.send(JSON.stringify({type:'leave'}));
  assert.equal((await feed.closed)[0].code,1008);
  const reuse=await subscribe(key);
  assert.equal((await reuse.closed)[0].code,1008);
  b.send({type:'sync'});
  await until(()=>b.messages.at(-1)?.type==='snap','primary still usable');
  assert.equal(a.info().players,2);
  const linked=await subscribe(a.info().relayKey);
  await sleep(30);
  a.ws.close();
  await linked.closed;
  await until(()=>b.info().players===1,'primary detach');
});

// Optional real-time GD-005 R12. Play into the first burst, deliberately
// shatter a wall, then reconnect to the two-party freeze and resume plan.
test('TECH-007 R12 burst break, disconnect, frozen rewards and resume',{skip:!process.env.RUNNER_RECOVERY},async t=>{
  const {url}=await fixture(t);
  const code='714329',mode='full';
  const open=token=>openPeer(url,{code,mode,token,snapshotRefs:1});
  const a=await open(), b=await open();
  await until(()=>a.info().players===2,'paired');
  for(const p of [a,b]) p.send({type:'ready',requestId:1,revision:p.info().revision,round:0,layout:getLayout(mode)});
  await until(()=>a.info().phase==='running','run');
  const {start,round,generation}=a.info();
  const edges=getScript('A').filter(e=>e.at<35500);
  const latest=p=>p.messages.findLast(m=>m.type==='snap');
  await until(()=>{
    while(edges.length && edges[0].at<=performance.now()-start){
      const next=edges.shift();
      (next.role==='A'?a:b).send({...next,type:'input',round,generation});
    }
    return Object.keys(latest(a).state.rewards.broken).length>0;
  },'confirmed shatter',42000);
  b.ws.close();
  await until(()=>a.info().phase==='paused','freeze');
  const frozen=latest(a);
  assert.ok(frozen.state.t-frozen.state.rewards.burstAt<5000);
  const resumed=await open(b.info().token);
  await recover(t,[a,resumed],round,generation);
  const checkpoint=resumed.messages.find(m=>m.type==='snap' && m.phase==='paused');
  assert.deepEqual(checkpoint.state,frozen.state);
  assert.ok(checkpoint.fullKey);
  assert.ok(resumed.messages.some(m=>m.phase==='paused' && m.repeatKey));
  assert.ok(checkpoint.cues.some(c=>c.event.type==='break'));
  const commit=resumed.messages.find(m=>m.type==='snap' && m.phase==='running');
  assert.deepEqual(commit.state.rewards,frozen.state.rewards);
  t.diagnostic(JSON.stringify({burstAge:commit.state.t-commit.state.rewards.burstAt,
    score:commit.state.rewards.score,broken:commit.state.rewards.broken}));
});

test('duplicate sync requests on one primary do not force repeated full snapshots',async t=>{
  const {url}=await fixture(t);
  const a=await openPeer(url,{code:'784445',mode:'full',snapshotRefs:1});
  const b=await openPeer(url,{code:'784445',mode:'full',snapshotRefs:1});
  await until(()=>a.info().players===2,'paired');
  // Fence both ordered streams with a pong, without relying on wall sleeps.
  const fence=async (p,at)=>{
    p.send({type:'ping',at});
    await until(()=>p.messages.some(m=>m.type==='pong' && m.at===at),'pong');
  };
  await Promise.all([fence(a,1),fence(b,1)]);
  for(const p of [a,b])p.messages.length=0;
  for(let i=0;i<40;i++) a.send({type:'sync'});
  b.send({type:'sync'});
  await Promise.all([fence(a,2),fence(b,2)]);
  for(const p of [a,b]){
    const replies=p.messages.filter(m=>m.type==='snap');
    assert.equal(replies.length,1);
    assert.ok(replies[0].state.rewards);
  }
});

for (const exiting of ['A','B']) test('confirmed exit during run by '+exiting+' resets room and allows replacement',async t=>{
  const {url}=await fixture(t);
  const code='018249', open=intent=>openPeer(url,{code,mode:'full',intent,snapshotRefs:1});
  const a=await open('create'), b=await open('join');
  await until(()=>a.info().players===2,'paired');
  const ready=p=>p.send({type:'ready',requestId:1,revision:p.info().revision,round:p.info().round,layout:p.info().layout});
  ready(a); ready(b);
  const [leaving,other]=exiting==='A'?[a,b]:[b,a];
  await until(()=>other.messages.some(m=>m.type==='snap' && m.phase==='running' && m.tick>12),'running');
  const before=other.info();
  leaving.send({type:'leave'});
  await until(()=>other.info().players===1 && other.messages.some(m=>m.type==='snap' && m.phase==='waiting' && m.round>before.round),'reset');
  const current=other.info(), snap=other.messages.findLast(m=>m.type==='snap');
  assert.equal(current.code,code);
  assert.equal(current.role,before.role);
  assert.equal(current.token,before.token);
  assert.equal(current.peerLeft,true);
  assert.equal(current.phase,'waiting');
  assert.equal(current.ready,false);
  assert.equal(snap.tick,0);
  assert.equal(snap.state.s,0);
  assert.equal(snap.state.rewards.score,0);
  assert.equal(snap.state.rewards.item,null);
  const replacement=await open('join');
  await until(()=>other.info().players===2,'replacement');
  assert.equal(replacement.info().role,exiting);
  assert.equal(replacement.info().ready,false);
  assert.equal(other.info().peerLeft,undefined);
  assert.equal(other.messages.filter(m=>m.peerLeft).length,1);
});
