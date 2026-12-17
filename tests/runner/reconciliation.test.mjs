import test from 'node:test'
import assert from 'node:assert/strict'
import {connect} from '../../apps/client/src/runner/net/index.mjs'
import {createState,step} from '../../packages/shared/src/runner/sim/index.mjs'
import {getLayout} from '../../packages/shared/src/runner/levels/index.mjs'

// Permute application messages deterministically, including orders that a
// single TCP connection normally serializes. Never change the physics clock.
function fixture(t) {
  let time = 100, socket
  const sent = [], frames = []
  t.mock.method(performance,'now',()=>time)
  const original = globalThis.WebSocket
  globalThis.WebSocket = class {
    readyState = 1
    constructor() { socket = this }
    send(data) { sent.push(JSON.parse(data)) }
    close() {}
  }
  const client = connect({code:'123456',mode:'drill',url:'ws://test',trace:f=>frames.push(f)})
  t.after(()=>{ client.close(); globalThis.WebSocket = original })
  const receive = msg=>socket.onmessage({data:JSON.stringify({round:1,...msg})})
  socket.onopen()
  receive({type:'info',phase:'running',mode:'drill',gap:2.7,layout:getLayout('drill',2.7),
    role:'A',start:0,now:time,waitMs:50})
  function snapshot(at,edges=[],pending=[]) {
    const state = createState('drill')
    step(state,at,edges)
    receive({type:'snap',state,start:0,waitMs:50,tick:Math.round(at*.06),eventId:0,
      last:{A:edges.length+pending.length,B:0},ack:{A:edges.length,B:0},pending})
  }
  function draw(at) {
    time = at
    client.frame()
    client.submitted()
    return frames.at(-1)
  }
  snapshot(50)
  return {client,receive,snapshot,sent,draw,at:value=>{time=value}}
}

for (const ackFirst of [true,false]) test('sealed edge executes once, ACK first = '+ackFirst,t=>{
  const {client,receive,snapshot,sent,draw}=fixture(t)
  client.send('left')
  const edge=sent.at(-1)
  // Start at the left lane so a duplicate right tap would reach the far lane.
  snapshot(300,[edge])
  draw(350)
  client.send('right')
  const next=sent.at(-1)
  const ack={type:'ack',seq:2,role:'A',status:'executed',effectiveAt:350}
  receive(next)
  receive(next)
  receive({...ack,status:'received'})
  if (ackFirst) receive(ack)
  assert.deepEqual(draw(420).pending,['A2'])
  assert.equal(draw(430).predicted.target,0)
  snapshot(400,[edge,next])
  if (!ackFirst) receive(ack)
  receive(next)
  receive({...ack,status:'received'})
  snapshot(300,[edge],[next])
  const frame=draw(600)
  assert.deepEqual(frame.pending,[])
  assert.equal(frame.predicted.x,0)
  assert.equal(frame.predicted.target,0)
  const record=client.report().inputs.at(-1)
  assert.equal(record.status,'executed')
  assert.equal(record.sealedTick,24)
})

test('snapshot beyond outstanding edge keeps its intent until explicit late rejection',t=>{
  const {client,receive,snapshot,draw}=fixture(t)
  client.send('right')
  assert.ok(draw(180).display.x>0)
  snapshot(150)
  const frame=draw(220)
  assert.deepEqual(frame.pending,['A1'])
  assert.equal(frame.predicted.target,1)
  assert.ok(frame.display.x>0)
  assert.equal(client.report().inputs[0].at,100)
  receive({type:'ack',role:'A',seq:1,status:'rejected',reason:'late',lateMs:50})
  const corrected=draw(240)
  assert.equal(corrected.predicted.x,0)
  assert.equal(corrected.display.x,0)
  assert.deepEqual(corrected.pending,[])
  assert.equal(client.report().inputs[0].reason,'late')
})

test('clock reset drops expired and in-flight samples, limits probes, never retries a rejected tap',t=>{
  const {client,receive,sent,at}=fixture(t)
  at(120)
  receive({type:'pong',at:100,now:150})
  assert.equal(client.metrics().offset,40)
  at(1800)
  receive({type:'pong',at:1700,now:1750})
  assert.equal(client.metrics().offset,0)
  client.send('left')
  client.send('right')
  for (const seq of [1,2]) receive({type:'ack',role:'A',seq,status:'rejected',reason:'clock',receivedGameTime:1795})
  assert.equal(sent.filter(m=>m.type==='ping').length,2)
  assert.equal(sent.filter(m=>m.type==='input').length,2)
  at(1810)
  receive({type:'pong',at:1799,now:2000})
  at(1900)
  receive({type:'pong',at:1800,now:1850})
  assert.equal(client.metrics().offset,0)
  assert.equal(client.send('right'),true)
  assert.equal(sent.at(-1).at,1900)
})

test('prediction crosses the middle without a stop and reverses symmetrically',t=>{
  const {client,draw,at,snapshot,sent}=fixture(t)
  let time=100
  for (const sign of [1,-1]) for (const reverse of [90,150,180,null]) {
    const out=sign>0?'right':'left', back=sign>0?'left':'right'
    const edges=()=>sent.filter(m=>m.type==='input')
    at(time)
    client.send(back)
    time+=300
    snapshot(time-50,edges())
    at(time)
    client.send(out)
    at(time+60)
    client.send(out)
    assert.equal(draw(time+61).predicted.target,sign)
    if (reverse) {
      at(time+reverse)
      client.send(back)
    } else {
      const mid=draw(time+150).predicted
      assert.equal(mid.lastLane,0)
      assert.equal(mid.target,sign)
      assert.ok(mid.vx*sign>0)
    }
    const expected=reverse===90 ? -sign : reverse ? 0 : sign
    const result=draw(time+301).predicted
    assert.equal(result.x,expected*1.25)
    assert.equal(result.vx,0)
    time+=400
    at(time)
    if (expected) client.send(expected>0?'left':'right')
    time+=300
    snapshot(time-50,edges())
  }
})

test('mid-round: new server time rules out the old low RTT offset before the next turn',t=>{
  const {client,receive,sent,at}=fixture(t)
  // Uplink 20 / downlink 80. The lowest RTT sample estimates -30 ms.
  at(36500)
  receive({type:'pong',at:36400,now:36420})
  assert.equal(client.metrics().offset,-30)
  // Delayed snapshots do not prove a shift. A fresher one arriving with
  // only 20 ms downlink cannot have been sent after our estimated "now".
  const snap={type:'snap',round:1,state:{...createState('drill'),t:36400,x:1.25,target:1,lastLane:1},
    tick:2184,waitMs:1000/12,start:0,last:{A:1,B:0},ack:{A:1,B:0},eventId:0,pending:[]}
  const probes=()=>sent.filter(m=>m.type==='ping')
  at(36700)
  receive({...snap,now:36500})
  assert.equal(probes().length,1)
  receive({...snap,now:36680})
  receive({...snap,now:36680})
  assert.equal(probes().length,2)
  assert.equal(probes().at(-1).at,36700)
  at(36810)
  receive({type:'pong',at:36700,now:36788})
  assert.equal(client.metrics().offset,33)
  at(37100)
  assert.ok(client.send('left'))
  assert.equal(sent.at(-1).at,37133)
})

for (const [start,sign] of [[37000,1],[73000,-1]]) {
  test('mid-round: slower exchange disproves a stale minimum RTT at '+start,t=>{
    const {client,receive,at}=fixture(t)
    at(start)
    receive({type:'pong',at:start-100,now:start-50-30*sign})
    at(start+350)
    receive({type:'pong',at:start+240,now:start+295+33*sign})
    assert.equal(client.metrics().offset,33*sign)
  })
}

test('mid-round: mixed-path pong remains plausible but underestimates the uplink',t=>{
  const {client,receive,at,sent}=fixture(t)
  // In-flight exchange straddles the switch: 40 up + 120 down, offset -40.
  at(72500)
  receive({type:'pong',at:72340,now:72380})
  assert.equal(client.metrics().offset,-40)
  // New path: 192 up + 48 down. The old estimate is inside [-48,192],
  // but would timestamp our next edge 232 ms behind receipt (budget 200).
  at(72900)
  receive({type:'pong',at:72660,now:72852})
  assert.equal(client.metrics().offset,72)
  at(73028)
  client.send('left')
  assert.equal(sent.at(-1).at,73100)
})

test('BUG-002 faster downlink invalidates the high RTT clock before the new pong',t=>{
  const {client,receive,at,sent}=fixture(t)
  const snap={type:'snap',state:{...createState('drill'),t:36000},tick:2160,
    waitMs:400,start:0,last:{A:0,B:0},ack:{A:0,B:0},eventId:0,pending:[]}
  // The minimum is still usable at the next pong but expires before
  // the switch. The last complete measurement remains fresh.
  at(35710)
  receive({type:'pong',at:35200,now:35300})
  at(36616)
  receive({...snap,now:36203})
  receive({type:'pong',at:36100,now:36203})
  assert.equal(client.metrics().offset,-155)
  // Queue drains. The first snapshot prompts resampling but still fits
  // the clock bounds. The second proves the previous mapping impossible.
  at(37000)
  receive({...snap,now:36650})
  assert.equal(client.metrics().offset,-155)
  receive({...snap,now:36880})
  assert.equal(client.metrics().offset,103)
  at(37100)
  receive({type:'pong',at:36999,now:37000})
  assert.equal(client.metrics().offset,103)
  assert.ok(client.send('left'))
  const edge=sent.at(-1)
  assert.ok(edge.at>37100+480-snap.waitMs && edge.at<=37100+480)
  at(37600)
  receive({type:'pong',at:37000,now:37480})
  assert.equal(client.metrics().offset,180)
  assert.equal(sent.filter(m=>m.type==='input').length,1)
})

test('peer input: late duplicate cannot repeat a turn, sealed and stale packets stay ignored',t=>{
  const {client,receive,draw}=fixture(t)
  const edge={type:'input',role:'B',action:'up',seq:1,at:150}
  receive(edge)
  draw(200)
  receive({...edge,generation:1})
  receive({...edge,round:0})
  receive(edge)
  assert.deepEqual(draw(230).pending,['B1'])
  const state=createState('drill')
  step(state,300,[edge])
  receive({type:'snap',state,start:0,waitMs:50,tick:18,eventId:1,
    last:{A:0,B:1},ack:{A:0,B:1},pending:[]})
  receive(edge)
  assert.deepEqual(draw(310).pending,[])
  assert.equal(client.report().inputs.length,1)
})

// #84563544: old ticks continued arriving on the primary after the client
// had exhausted the 2 s replay window. They are not recovery acknowledgements.
test('stale snapshots cannot rearm full sync or unblock a turn between frames',t=>{
  const {client,at,snapshot,sent,draw}=fixture(t)
  const requests=()=>sent.filter(m=>m.type==='sync').length
  at(2100)
  client.frame()
  assert.equal(requests(),1)
  let unlocked=0
  for(let j=1;j<=38;j++){
    at(2100+j*110)
    snapshot(50+j*30)
    if(client.send('right')) unlocked++
    client.frame()
  }
  assert.equal(requests(),1)
  assert.equal(unlocked,0)
  snapshot(6100)
  assert.ok(client.send('right'))
  assert.ok(draw(6300).display.x>0)
  at(8200)
  client.frame()
  assert.equal(requests(),2)
})

test('an old stream that keeps delivering stale ticks cannot mask a dead link',t=>{
  let interval
  t.mock.method(globalThis,'setInterval',fn=>{interval=fn;return 1})
  t.mock.method(globalThis,'clearInterval',()=>{})
  const {at,client,snapshot,sent}=fixture(t)
  at(2100)
  client.frame()
  for(let j=1;j<=5;j++){
    at(2100+j*1000)
    snapshot(50+j*50)
    client.frame()
    interval()
    assert.equal(client.report().info.phase,'running')
  }
  at(7150)
  interval()
  assert.equal(client.report().info.phase,'connecting')
  assert.equal(sent.filter(m=>m.type==='sync').length,1)
})
