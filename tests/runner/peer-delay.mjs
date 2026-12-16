// Two real WebSocket clients on separate ordered TCP proxies, one clock.
// Run with: node tests/runner/peer-delay.mjs
import assert from 'node:assert/strict'
import http from 'node:http'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {connect} from '../../apps/client/src/runner/net/index.mjs'
import {attachRunner} from '../../apps/server/src/runner/index.mjs'
import {link} from './link.mjs'

const server=http.createServer(), wss=attachRunner(server)
server.listen(0,'127.0.0.1')
await once(server,'listening')
const peers=[]
async function until(fn) {
  const start=performance.now()
  while(!fn()) {
    assert.ok(performance.now()-start<9000,'timeout')
    await sleep(8)
  }
}
async function join(role) {
  const proxy=await link(server.address().port,480,.5)
  const p={proxy,frames:[]}
  peers.push(p)
  p.client=connect({url:proxy.url,code:'365432',mode:'drill',
    trace:f=>p.frames.push(f),onChange:i=>p.info=i})
  await until(()=>p.info?.role===role)
  return p
}
try {
  const a=await join('A'), b=await join('B')
  await until(()=>peers.every(p=>p.info.players===2))
  for(const p of peers) p.client.ready()
  await until(()=>peers.every(p=>p.info.phase==='running'))
  const start=performance.now(), sent=[]
  const schedule=[[1800,a,b,'right'],[3800,a,b,'left'],[5900,b,a,'up']]
  while(performance.now()-start<8400) {
    if(schedule.length && performance.now()-start>=schedule[0][0]){
      const [,src,dst,action]=schedule.shift()
      dst.proxy.holdDownlink(1250)
      const time=performance.now()
      assert.ok(src.client.send(action))
      sent.push({src,dst,action,time})
    }
    for(const p of peers) {p.client.frame();p.client.submitted()}
    await sleep(8)
  }
  const results=sent.map(({src,dst,action,time})=>{
    const report=dst.client.report()
    const edges=report.inputs.filter(i=>i.role===src.info.role && i.action===action)
    const visible=dst.frames.find(f=>f.time>time && (action==='up' ? f.display.y>0 :
      action==='right' ? f.display.x>0 : f.display.x<1.25))
    return {action,count:edges.length,path:edges[0]?.path,receiveMs:Math.round(edges[0]?.peerAt-time),
      visibleMs:visible ? Math.round(visible.submittedAt-time) : null}
  })
  console.log(results)
  const [ra,rb]=peers.map(p=>p.client.report())
  assert.deepEqual(ra.events,rb.events)
  assert.deepEqual(ra.events.filter(e=>e.type==='steer').map(e=>e.target),[1,0])
  assert.equal(ra.events.filter(e=>e.type==='jump').length,1)
  for(const report of [ra,rb]) {
    assert.equal(report.state.x,0)
    assert.equal(report.metrics.rejected,0)
    assert.equal(report.inputs.length,3)
  }
  for(const r of results) {
    assert.equal(r.count,1)
    assert.equal(r.path,'relay')
    assert.ok(r.receiveMs>400 && r.receiveMs<700,JSON.stringify(r))
    assert.ok(r.visibleMs!=null && r.visibleMs<740,JSON.stringify(r))
  }
} finally {
  for(const p of peers){p.client.close();p.proxy.close()}
  for(const ws of wss.clients)ws.terminate()
  wss.close()
  server.close()
}
