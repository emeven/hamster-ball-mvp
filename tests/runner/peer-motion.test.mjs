// node --test tests/runner/peer-motion.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {connect} from '../../apps/client/src/runner/net/index.mjs'
import {createState,step} from '../../packages/shared/src/runner/sim/index.mjs'
import {getLayout,getRows,getScript,distanceAt} from '../../packages/shared/src/runner/levels/index.mjs'

function fixture(t,role,mode,at,waitMs=400) {
  let time=at, socket
  const frames=[]
  t.mock.method(performance,'now',()=>time)
  const original=globalThis.WebSocket
  globalThis.WebSocket=class {
    readyState=1
    constructor(){socket=this}
    send(){}
    close(){}
  }
  const client=connect({url:'ws://test',mode,trace:f=>frames.push(f)})
  t.after(()=>{client.close();globalThis.WebSocket=original})
  const rx=m=>socket.onmessage({data:JSON.stringify({round:1,...m})})
  socket.onopen()
  rx({type:'info',phase:'running',role,mode,gap:2.7,layout:getLayout(mode),start:0,now:time,waitMs})
  function snap(until,edges=[],pending=[],hp=5) {
    const state=createState(mode)
    state.hp=hp
    step(state,until,edges)
    const counts=list=>Object.fromEntries(['A','B'].map(r=>[r,list.filter(e=>e.role===r).at(-1)?.seq??0]))
    rx({type:'snap',state,start:0,waitMs,tick:Math.round(until*.06),eventId:0,
      last:counts([...edges,...pending]),ack:counts(edges),pending})
    return state
  }
  function draw(ms){
    time=ms
    const d=client.frame()
    client.submitted()
    return d
  }
  return {client,snap,draw,frames,forward:e=>rx({type:'input',...e})}
}

// #31085132. A cleared the lane before B's action, but the vertical
// command first reached A after local prediction had crossed the front.
for (const [group,late,lead=300,budget=400] of [
  [2,22,212,200],[2,30,130,1000*8/60],[2,104],[2,300],[2,435,190],[7,315]
]) {
  test('A displays the real clearance at gate '+group+' with a '+late+' ms late forward',t=>{
    const row=getRows().find(r=>r.group===group)
    const script=getScript('B'), edge=script.find(e=>e.role==='B' && e.at===row.at-300)
    edge.at=row.at-lead
    const prior=script.filter(e=>e.at<edge.at)
    const {snap,draw,forward,frames}=fixture(t,'A','full',row.at-1400,budget)
    const crossing=[], age=budget>200 ? 700 : budget+100
    let last,seen=false
    for(let time=row.at-1400;time<row.at+late+1300;time+=10) {
      if(time%50===0) snap(time-age,time-age>=edge.at?[...prior,edge]:prior)
      if(!seen && time>=row.at+late) {forward(edge);seen=true}
      const d=draw(time)
      if(last) assert.ok(d.s>=last.s)
      assert.ok(d.sampleT<=time && time-d.sampleT<=(budget>200?500:budget)+1e-6)
      assert.equal(d.hp,5)
      assert.ok(d.t-d.hitAt>560)
      if(!seen) assert.equal(d.pose,'run')
      if(d.s>=row.start-.375 && d.s<=row.end+.375) crossing.push(d)
      last=d
    }
    assert.ok(crossing.length>=5)
    assert.ok(crossing.every(d=>edge.action==='up' ? d.y>.55 : d.height+d.y<.5))
    assert.equal(last.sampleT,frames.at(-1).predicted.t)
    assert.equal(frames.at(-1).pending.length,0)
  })
}

test('speculation never flashes or deducts HP, a confirmed hit does both once',t=>{
  const {snap,draw}=fixture(t,'A','full',3700,100)
  snap(3600)
  draw(3800)
  const speculative=draw(3950)
  assert.equal(speculative.hp,5)
  assert.ok(speculative.hitAt<0)
  assert.ok(Math.abs(speculative.t-3950)<1e-6)
  snap(3950)
  const hit=draw(4070)
  assert.equal(hit.hp,4)
  assert.ok(Math.abs(hit.hitAt-4070)<1e-6)
  snap(4000)
  assert.equal(draw(4090).hitAt,hit.hitAt)
})

for(const sign of [-1,1]) test('B sees intermediate positions, independent jump and no repeated motion '+sign,t=>{
  const {snap,draw,forward,client,frames}=fixture(t,'B','drill',500)
  const edge={role:'A',seq:1,action:sign>0?'right':'left',at:100}
  snap(50)
  draw(500)
  forward(edge)
  for(let dt=15;dt<=210;dt+=15){
    if(dt===45) {
      forward(edge)
      assert.ok(client.send('up'))
    }
    if(dt===75) snap(200,[edge])
    const d=draw(500+dt)
    assert.equal(frames.at(-1).predicted.x,sign*1.25)
    assert.ok(Math.abs(d.x-sign*1.25*Math.min(1,dt/150))<1e-7)
    if(dt>=45) assert.ok(d.y>0)
  }
})

test('snapshot pending can start a peer turn, reversal replaces it, bare correction snaps',t=>{
  const {snap,draw,forward}=fixture(t,'B','drill',500)
  const a={role:'A',seq:1,action:'left',at:100}
  snap(20)
  draw(500)
  snap(50,[],[a])
  assert.equal(draw(560).x,-.5)
  forward({...a,seq:2,action:'right',at:300})
  assert.equal(draw(590).x,-.25)
  assert.equal(draw(620).x,0)
  snap(450,[a,{...a,seq:2,at:300}])
  assert.equal(draw(640).x,-1.25)
})

test('A local steering stays live while waiting for B at a hurdle',t=>{
  const {client,draw,snap,frames}=fixture(t,'A','full',3900)
  snap(3750,[getScript('B')[0]])
  for(let at=3900;at<=4750;at+=10)draw(at)
  assert.ok(client.send('left'))
  const d=draw(4765)
  assert.ok(d.sampleT<4750)
  assert.equal(d.t,frames.at(-1).predicted.t)
  assert.equal(d.x,frames.at(-1).predicted.x)
  assert.ok(d.x<1.25)
})

test('a conflicting sealed target interrupts an in-flight peer turn',t=>{
  const {snap,draw,forward}=fixture(t,'B','drill',500)
  const edge={role:'A',seq:1,at:100,action:'left'}
  snap(50)
  draw(500)
  forward(edge)
  assert.equal(draw(560).x,-.5)
  snap(350,[{...edge,action:'right'}])
  assert.equal(draw(570).x,1.25)
})

// #55624687. Check distance over frame time, not the reported speed field:
// the old presentation clock produced 0.68x before and 1.4x after receipt.
for (const [group,lead,transit] of [[2,378,441],[7,158,402]]) {
  test('A road stays at course speed across a late '+(group===2?'jump':'crouch')+' on the last HP',t=>{
    const row=getRows().find(r=>r.group===group)
    const script=getScript('B'), edge=script.find(e=>e.role==='B' && e.at===row.at-300)
    edge.at=row.at-lead
    const prior=script.filter(e=>e.at<edge.at)
    const {snap,draw,forward,frames}=fixture(t,'A','full',row.at-1600,350)
    let last, seen=false, crossed=0, provisional=false
    for(let time=row.at-1600;time<row.at+1800;time+=17) {
      const base=time-560
      snap(base,base>=edge.at?[...prior,edge]:prior,[],1)
      if(!seen && time>=edge.at+transit) {
        forward(edge)
        seen=true
      }
      const d=draw(time)
      if(last) {
        const travel=distanceAt(last.roadT+17)-distanceAt(last.roadT)
        assert.ok(Math.abs(d.s-last.s-travel)<1e-6,'road speed changed at '+time)
      }
      if(frames.at(-1).predicted.t<time-1) provisional=true
      assert.ok(Math.abs(d.t-time)<1e-6)
      assert.equal(d.hp,1)
      assert.ok(d.hitAt<0)
      if(d.s>=row.start-.375 && d.s<=row.end+.375) {
        crossed++
        assert.ok(group===2 ? d.y>.55 : d.y+d.height<.5)
      }
      last=d
    }
    assert.ok(provisional && crossed>=8)
  })
}

test('A long frame and a local lane change do not flush the road offset',t=>{
  const {snap,draw,client}=fixture(t,'A','full',4100,350)
  snap(3800,[getScript('B')[0]])
  const first=draw(4250)
  assert.ok(client.send('left'))
  const next=draw(4270)
  assert.ok(next.x<first.x)
  snap(3930,[getScript('B')[0]])
  const after=draw(4450)
  assert.ok(Math.abs(after.roadT-first.roadT-200)<1e-6)
  assert.ok(Math.abs(after.s-first.s-distanceAt(first.roadT+200)+distanceAt(first.roadT))<1e-6)
})

test('a fast A downlink cannot drive the road in snapshot-sized bursts',t=>{
  const {snap,draw}=fixture(t,'A','full',2000,350)
  snap(1600)
  let last=draw(2000)
  for(let at=2010;at<=2600;at+=10) {
    if(at%50===0) snap(at-350)
    const d=draw(at)
    assert.equal(d.roadT-last.roadT,10)
    assert.ok(Math.abs(d.s-last.s-distanceAt(d.roadT)+distanceAt(last.roadT))<.0001)
    last=d
  }
})
