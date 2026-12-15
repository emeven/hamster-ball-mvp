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
