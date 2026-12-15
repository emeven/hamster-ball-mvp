// Real WebSockets. Delay TCP bytes in order, including server ping/pong frames.
// RUNNER_OUT=/tmp/drill node tests/runner/drill.mjs
import assert from 'node:assert/strict'
import http from 'node:http'
import {link} from './link.mjs'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {mkdir, writeFile} from 'node:fs/promises'
import {attachRunner} from '../../apps/server/src/runner/index.mjs'
import {connect} from '../../apps/client/src/runner/net/index.mjs'

async function listen(server) {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return 'ws://127.0.0.1:'+server.address().port+'/v3/ws'
}
async function until(f) {
  const deadline = performance.now()+8000
  while (!f()) {
    assert.ok(performance.now()<deadline,'timed out')
    await sleep(5)
  }
}
async function drill(rtt,hostA,share,flip) {
  const server = http.createServer()
  const wss = attachRunner(server)
  const fast = await listen(server)
  const proxy = await link(server.address().port,rtt,share,flip)
  const slow = proxy.url
  const name = [rtt,hostA?'hostA':'guestA',Math.round(share*100),flip?'switch':'steady'].join('-')
  const players = []
  function join(url) {
    const p = {info:{},frames:[]}
    p.client = connect({trace:frame=>p.frames.push(frame),url,code:'132456',mode:'drill',onChange:i=>p.info=i})
    players.push(p)
    return p
  }
  try {
    const host = join(hostA ? slow : fast)
    await until(()=>host.info.players===1)
    const guest = join(hostA ? fast : slow)
    await until(()=>players.every(p=>p.info.players===2))
    if (!hostA) host.client.swap()
    const [a,b] = hostA ? [host,guest] : [guest,host]
    await until(()=>a.info.role==='A' && b.info.role==='B')
    for (const p of players) p.client.ready()
    await until(()=>players.every(p=>p.info.phase==='countdown'))
    if (flip) {
      await sleep(950)
      proxy.flip()
    }
    await until(()=>players.every(p=>p.info.phase==='running'))
    const script = [[200,a,'left'],[200,b,'up'],[560,b,'down'],[1800,b,'down'],
      [3500,a,'right'],[3560,a,'right'],[3500,b,'up'],[3900,b,'down'],
      [6900,a,'left'],[6960,a,'left'],[7300,b,'down'],[7650,a,'right'],
      [8200,a,'right'],[8700,a,'left'],[9200,a,'left']]
    const sign = !hostA && rtt!==115 ? -1 : 1
    if (sign<0) for (const row of script) {
      if (row[1]===a) row[2] = row[2]==='left' ? 'right' : 'left'
    }
    script.sort((x,y)=>x[0]-y[0])
    const start = performance.now()
    while (performance.now()-start < 10200) {
      while (script.length && script[0][0]<=performance.now()-start) {
        const [,p,action] = script.shift()
        assert.ok(p.client.send(action))
      }
      for (const p of players) {
        p.client.frame()
        p.client.submitted()
      }
      await sleep(10)
    }
    const reports = [a,b].map(p=>({...p.client.report(),frames:p.frames}))
    const out = process.env.RUNNER_OUT ?? '/tmp/drill'
    await mkdir(out,{recursive:true})
    await writeFile(out+'/'+name+'.json',JSON.stringify(reports),{flag:'wx'})
    const {metrics,inputs,corrections,events} = reports[0]
    const taps = inputs.filter(i=>i.role==='A')
    const delays = taps.map(i=>i.receivedAt-i.sentAt)
    const pulls = corrections.filter(c=>Math.abs(c.before.x-c.after.x)>.01)
    console.log(name,metrics.rtt.toFixed(1),metrics.waitMs.toFixed(1),
      inputs.filter(i=>i.reason).map(i=>i.seq+':'+i.reason).join(','),
      'steer',events.filter(e=>e.type==='steer').length,
      'x corrections',pulls.length,'ack range',Math.min(...delays).toFixed(1),Math.max(...delays).toFixed(1))
    assert.equal(taps.length,9)
    assert.equal(pulls.length,0,name)
    assert.deepEqual(reports[0].events,reports[1].events)
    const targets = [-1,0,1,0,-1,0,1,0,-1].map(n=>sign*n || 0)
    assert.deepEqual(events.filter(e=>e.type==='steer').map(e=>e.target),targets)
    for (const kind of ['jump','crouch','drop']) assert.ok(events.some(e=>e.type===kind))
    for (const report of reports) {
      assert.equal(report.metrics.rejected,0,name)
      assert.equal(report.state.hits,0)
      assert.equal(report.state.x,-1.25*sign)
      for (const edge of report.inputs.filter(i=>i.sentAt!=null)) {
        assert.deepEqual(edge.acks.map(a=>a.status),['received','executed'])
        assert.ok(edge.sealedAt>=edge.sentAt)
      }
      // Check every observed authoritative tick. Compare overlapping snapshots.
      const byTick = new Map(reports[0].frames.map(f=>[f.snapshotTick,f.base]))
      let common = 0
      for (const f of report.frames) {
        if (byTick.has(f.snapshotTick)) {
          assert.deepEqual(f.base,byTick.get(f.snapshotTick))
          common++
        }
        const i = taps.findLastIndex(edge=>edge.effectiveAt<=f.base.t)
        assert.equal(f.base.target,targets[i]??0)
      }
      assert.ok(common>100)
    }
    for (const frame of a.frames) {
      const i = taps.findLastIndex(edge=>edge.sentAt<=frame.time)
      if (i<0) continue
      for (const state of [frame.predicted,frame.display]) {
        assert.equal(state.target,targets[i],name)
        // Two presses extend a single 300 ms traversal, measured from the first.
        const start = i===2 || i===4 ? i-1 : i
        const origin = targets[start-1] ?? 0
        const delta = targets[i]-origin
        const progress = Math.min(Math.abs(delta),(state.t-taps[start].at)/150)
        const x = (origin+Math.sign(delta)*progress)*1.25
        assert.ok(Math.abs(state.x-x)<=.01,name+' tap '+i+' at '+state.t+': '+state.x+' vs '+x)
        if (progress<Math.abs(delta)-1e-6) assert.ok(state.vx*delta>0)
      }
    }
    for (const [i,j] of [[0,1],[1,3]]) {
      const held = a.frames.filter(f=>f.time>=taps[i].sentAt && f.time<taps[j].sentAt &&
        Math.abs(f.display.x-targets[j-1]*1.25)<=.01)
      assert.ok(held.at(-1).time-held[0].time>=3000,name)
    }
  } finally {
    for (const p of players) p.client.close()
    for (const ws of wss.clients) ws.terminate()
    proxy.close()
    wss.close()
    server.close()
  }
}
const failures = []
for (const rtt of (process.env.RTT || '115,50,120,150,200,250,300').split(',').map(Number)) {
  const runs = []
  for (const host of [true,false]) {
    for (const [share,flip] of [[.5,false],[.8,true],[.2,true]]) runs.push(drill(rtt,host,share,flip))
  }
  for (const r of await Promise.allSettled(runs)) if (r.status==='rejected') failures.push(r.reason)
}
if (failures.length) throw new AggregateError(failures)
