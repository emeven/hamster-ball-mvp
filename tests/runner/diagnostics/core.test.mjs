import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Recorder,Detector,guard,limits,cleanNote,BUILD,VERSION} from '../../../packages/shared/src/runner/diagnostics/index.mjs'
import {createState,step} from '../../../packages/shared/src/runner/sim/index.mjs'
import {getLayout} from '../../../packages/shared/src/runner/levels/index.mjs'
import {DT} from '../../../packages/shared/src/runner/protocol/index.mjs'
import {RoomLog} from '../../../apps/server/src/runner/diagnostics/index.mjs'
import {report} from '../../../packages/shared/src/runner/diagnostics/report.mjs'
import {replay,slice} from '../../../tools/runner-diagnostics/index.mjs'

test('30s before, 5s after, overlapping independent captures',()=>{
  const captures = []
  const rec = new Recorder(c=>captures.push(c))
  for (let i=0;i<=41000;i+=10) {
    rec.add('KEY',{t:i})
    if ([35000,36000].includes(i)) rec.mark({incidentId:i,t:i})
  }
  assert.equal(captures.length,2)
  for (const {rows,coverage,mark} of captures) {
    assert.equal(rows.length,3501)
    assert.equal(coverage.from,mark.t-30000)
    assert.equal(coverage.to,mark.t+5000)
    assert.equal(coverage.dropped,0)
    assert.equal(coverage.reason,'complete')
  }
})
test('overflow, sampling and early termination are explicit',()=>{
  let saved
  const rec = new Recorder(c=>saved=c,60,3)
  for (let t=1;t<=10;t++) rec.add('KEY',{t})
  rec.mark({incidentId:'q',t:10})
  rec.add('FRAME',{t:11},{},true)
  rec.close('round')
  assert.equal(saved.rows.length,4)
  assert.equal(saved.coverage.dropped,7)
  assert.equal(saved.coverage.sampleHz,60)
  assert.ok(saved.coverage.preShort && saved.coverage.postShort)
  assert.equal(saved.coverage.reason,'round')
})
test('legal reversals and recovery do not flag a lane change, duplicates are clues',()=>{
  const flagged=[]
  const d = new Detector(code=>flagged.push(code))
  const p = createState('drill')
  for (let t=0;t<500;t+=10) {
    const keys = t===0||t===90||t===120?[{at:t,role:'A',action:t===90?'left':'right'}]:[]
    step(p,10,keys)
    d.frame(p,keys.length,10)
  }
  d.reset(1200)
  d.frame({...p,x:0,target:0,t:900},false,50)
  assert.deepEqual(flagged,[])
  d.hit('test',1300)
  d.hit('test',1400)
  d.hit('test',1500)
  assert.deepEqual(flagged,['repeat-hit'])
})
test('stalled motion, reverse, divergence, long frame, invalid movement and bounded triggers',()=>{
  const flagged=[], d = new Detector((code,_,allow)=>flagged.push([code,allow]))
  const p = createState('drill')
  d.frame(p,false,16)
  d.frame({...p,x:.7,t:50,target:1},false,16)
  d.frame({...p,x:.7,t:600,target:1},false,550)
  d.compare(700,1)
  d.compare(910,1)
  d.frame({...p,t:930,x:NaN},false,10)
  assert.deepEqual(new Set(flagged.map(([k])=>k)),new Set(['target-change','reverse','between-lanes',
    'lane-timeout','divergence','stall','invalid-state']))
  assert.equal(flagged.filter(([,ok])=>ok).length,limits.automatic)
})
test('only safe optional notes survive',()=>{
  for (const note of ['token=123','https://example.org?seat=a','cookie: xxx','192.168.1.1','x@example.org',
    'Bearer xx','key abc','secret: test','密码1234','ab'.repeat(20)]) assert.equal(cleanNote(note),'')
  assert.equal(cleanNote('换到中道突然回右'),'换到中道突然回右')
})
test('failing observers do not affect step, event order or game callbacks',()=>{
  const fail=()=>{ throw Error('test') }
  const log=guard({tick:fail})
  log.tick()
  const p=createState(),q=createState()
  assert.deepEqual(step(p,4200,[],undefined,fail),step(q,4200))
  assert.deepEqual(p,q)
})
function simulate(){
  const room = {tick:0,seats:[],state:createState('sample'),phase:'running',pending:[],ack:{},start:performance.now()}
  const baseline = structuredClone(room.state)
  const log = new RoomLog(room)
  log.reset()
  const rows = []
  log.add = (kind,data)=>rows.push({n:rows.length,t:room.tick*DT,kind,...data})
  for (let i=1;i<=390;i++){
    room.tick=i
    const inputs = i===30||i===36||i===70 ? [{role:'B',action:'up',seq:i,at:i*DT-1}] :
      i===90 ? [{role:'A',action:'left',seq:i,at:i*DT-1}] : []
    const events=step(room.state,i*DT-room.state.t,inputs,undefined,log.before(inputs))
    log.after(events)
    assert.deepEqual(events,step(baseline,i*DT-baseline.t,inputs))
    assert.deepEqual(room.state,baseline)
  }
  const incident={incidentId:'test',round:1,t:4100}
  const configuration=getLayout('sample')
  const server={rows,coverage:{},mark:incident,meta:{round:1,configuration,source:'server',protocolVersion:'v3',
    logSchemaVersion:VERSION,buildVersion:BUILD,layoutDigest:configuration.digest}}
  return report(incident,{server})
}
test('authority contacts, buffer lifecycle and trimmed replay preserve physics',()=>{
  const f=simulate()
  const rows=f.server.rows
  for (const kind of ['HIT','CONTACT','EXIT']) assert.ok(rows.some(r=>r.kind===kind),kind)
  for (const status of ['active','consumed','expired']) assert.ok(rows.some(r=>r.status===status),status)
  assert.equal(replay(f).verified,389)
  assert.ok(replay(slice(f,500,5800)).match)
  const step=rows.find(r=>r.tick===190)
  step.state.x=5
  assert.equal(replay(f).tick,190)
})
test('missing, discontinuous, incompatible archives do not produce a match',()=>{
  const f=simulate()
  assert.throws(()=>replay({...f,server:null}),/缺少/)
  assert.throws(()=>replay({...f,schemaVersion:111}),/版本/)
  f.server.rows.splice(f.server.rows.findIndex(r=>r.tick===50),1)
  assert.throws(()=>replay(f),/缺步/)
})

import {safePeer} from '../../../packages/shared/src/runner/diagnostics/privacy.mjs'
import {merge} from '../../../packages/shared/src/runner/diagnostics/report.mjs'
import {Inbox} from '../../../packages/shared/src/runner/diagnostics/transport.mjs'

test('archives cannot introduce free text or credentials from a peer',()=>{
  assert.ok(safePeer({source:'keyboard',action:'left',raw:'KeyA'}))
  for (const row of [{token:'secret'},{error:'https://private/'},{action:'A bad key'},{key:'a'},{input:'192.168.1.1'}])
    assert.equal(safePeer(row),false)
  const [input]=merge({clientB:{rows:[{source:'touch',kind:'INPUT'}]}})
  assert.equal(input.source,'clientB')
  assert.equal(input.inputSource,'touch')
})
test('pre-mark draft survives separately from final rows',()=>{
  const rec=new Recorder(()=>{})
  rec.add('FRAME',{t:10})
  rec.mark({incidentId:'i',t:15})
  const draft=rec.checkpoint('i')
  rec.add('FRAME',{t:100})
  assert.equal(draft.rows.length,1)
  assert.equal(draft.coverage.postShort,true)
})
test('fragment collection rejects out of order and oversized input',()=>{
  const inbox=new Inbox(),id='0'.repeat(32)
  assert.equal(inbox.accept({index:2,id,data:'AA==',last:true}),undefined)
  assert.equal(inbox.accept({index:0,id,data:'A'.repeat(7000),last:true}),undefined)
  inbox.accept({index:0,id,data:'AQ=='})
  assert.deepEqual([...inbox.accept({index:1,id,data:'Ag==',last:true})],[1,2])
})
