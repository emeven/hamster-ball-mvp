// Run the full B route with a change in one-way delay before returning to center.
import assert from 'node:assert/strict'
import http from 'node:http'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {writeFile} from 'node:fs/promises'
import {attachRunner} from '../../apps/server/src/runner/index.mjs'
import {connect} from '../../apps/client/src/runner/net/index.mjs'
import {getScript} from '../../packages/shared/src/runner/levels/index.mjs'
import {link} from './link.mjs'

const server=http.createServer()
const wss=attachRunner(server)
server.listen(0,'127.0.0.1')
await once(server,'listening')
const port=server.address().port
const proxy=await link(port,Number(process.env.RTT ?? 110),.2,true)
const clients=[]
async function until(check) {
  const start=performance.now()
  while (!check()) {
    assert.ok(performance.now()-start<8000)
    await sleep(5)
  }
}
function player(url) {
  const p={info:{},frames:[]}
  p.client=connect({url,mode:'full',code:'123456',
    onChange:i=>p.info=i,trace:f=>p.frames.push(f)})
  clients.push(p)
  return p
}
const at=Number(process.env.RETURN_AT ?? 37100)
const swap=process.env.SWAP==='1'
const local='ws://127.0.0.1:'+port+'/v3/ws'
try {
  const host=player(swap?local:proxy.url)
  await until(()=>host.info.players===1)
  const guest=player(swap?proxy.url:local)
  await until(()=>clients.every(p=>p.info.players===2))
  if (swap) host.client.swap()
  const [a,b]=swap?[guest,host]:[host,guest]
  await until(()=>a.info.role==='A' && b.info.role==='B')
  for (const p of clients) {
    p.script=getScript('B').filter(e=>e.role===p.info.role)
    p.client.ready()
  }
  await until(()=>clients.every(p=>p.info.phase==='running'))
  let flipped=false
  const deadline=performance.now()+at+5000
  while (performance.now()<deadline && a.info.phase==='running') {
    for (const p of clients) {
      const state=p.client.frame()
      p.client.submitted()
      if (p===a && !flipped && state.t>=at-750) {
        proxy.flip()
        flipped=true
      }
      while (p.script[0]?.at<=state.t) assert.ok(p.client.send(p.script.shift().action))
    }
    if (a.frames.at(-1).predicted.t>at+1300) break
    await sleep(8)
  }
  const reports=[a,b].map(p=>({...p.client.report(),frames:p.frames.filter(f=>Math.abs(f.predicted.t-at)<1450)}))
  if (process.env.RUNNER_LOG) await writeFile(process.env.RUNNER_LOG,JSON.stringify(reports),{flag:'wx'})
  const [r,s]=reports
  const edge=r.inputs.find(e=>e.role==='A' && Math.abs(e.at-at)<150)
  console.log({edge,metrics:r.metrics,x:[r.state.x,s.state.x],corrections:r.corrections.filter(c=>Math.abs(c.before.x-c.after.x)>.01)})
  assert.equal(edge.action,'left')
  assert.equal(edge.status,'executed')
  assert.equal(r.metrics.rejected,0)
  assert.equal(s.metrics.rejected,0)
  for (const report of reports) {
    assert.equal(report.state.x,0)
    assert.equal(report.state.hp,5)
    assert.equal(report.events.filter(e=>e.type==='steer' && Math.abs(e.at-at)<150).length,1)
  }
  const held=r.frames.filter(f=>f.time>=edge.sentAt+170)
  assert.ok(held.length>50)
  for (const f of held) {
    assert.equal(f.predicted.target,0)
    assert.ok(Math.abs(f.display.x)<=.01)
  }
} finally {
  for (const p of clients) p.client.close()
  proxy.close()
  for (const ws of wss.clients) ws.terminate()
  wss.close()
  server.close()
}
