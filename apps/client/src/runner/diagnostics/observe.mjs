import {BUILD, VERSION, Detector, Recorder, stamp, limits, inputKey, idPattern, movement} from '@hamster/shared/src/runner/diagnostics/index.mjs'
import {controls,DT} from '@hamster/shared/src/runner/protocol/index.mjs'
import {getRows} from '@hamster/shared/src/runner/levels/index.mjs'

const now = ()=>performance.now()
const uid = ()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('')
const quantile = (sorted,q)=>sorted[Math.ceil(sorted.length*q)-1]
const env = graphics=>({graphics,width:innerWidth,height:innerHeight,dpr:devicePixelRatio,
  orientation:innerWidth>innerHeight?'landscape':'portrait',hidden:document.hidden})
const pose = ({t,x,y,target,lastLane,vx,pose})=>({t,x,y,target,lastLane,vx,pose})
const actionName = a=>controls.A.includes(a)||controls.B.includes(a)?a:null
const sourceName = s=>['keyboard','touch','mouse','pen'].includes(s)?s:'program'
const rawName = k=>/^(Arrow(Up|Down|Left|Right)|Key[WASD]|swipe)$/.test(k)?k:null

export class Observer {
  offset = 0
  start = 0
  phase = 'waiting'
  role = null
  hidden = document.hidden
  recent = new Map()
  constructor(worker,hz,graphics,view,toast) {
    Object.assign(this,{worker,hz,graphics,view,toast})
    this.reset()
  }
  reset() {
    this.rec?.close('round')
    this.rec = new Recorder(c=>this.save(c),this.hz)
    this.failed = false
    this.lastAuto = -Infinity
    this.detect = new Detector((clue,detail,allowed)=>{
      allowed &&= this.time().t-this.lastAuto>=limits.groupMs
      this.add('ANOMALY',{clue,...detail,suppressed:!allowed})
      if (allowed && this.phase==='running' && !this.hidden && !this.clue) {
        this.lastAuto = this.time().t
        this.clue = clue
        // Coalesce symptoms from the same correction/ACK in a single window.
        const current = this.rec
        queueMicrotask(()=>{
          if (current===this.rec) {
            try { this.mark(this.clue) } catch { this.failed = true }
            this.clue = null
          }
        })
      }
    })
    this.clue = this.edge = this.lastFrame = this.prior = this.sample = this.buffer = null
    this.rules = new Map()
    this.ackWait = new Map()
    this.actions = new Map()
    this.predictions = new Map()
    this.times = []
    this.anchor = this.tick = this.frozen = 0
  }
  time(local=now()) {
    const t = this.phase==='running'?local+this.offset-this.start:this.frozen
    return stamp(local,this.offset,this.start,t)
  }
  add(kind,data,local) { this.rec.add(kind,this.time(local),data) }
  channel({key,sessionId,roomId,placement,commit},url,code) {
    this.identity = {roomId,sessionId,placement,commit}
    this.worker.postMessage({type:'connect',url,code,key,roomId})
  }
  info(next,layout,start,waitMs,offset,changed,pending) {
    const {role,round,phase} = next
    if (changed || phase==='paused' || phase==='waiting') this.clearPending(pending,phase)
    if (changed) this.reset()
    if (this.phase==='running') this.frozen = this.time().t
    const resume = this.phase==='paused' && phase==='running'
    Object.assign(this,{role,round,phase,start,waitMs,offset,layout})
    this.add('PHASE',{role,phase,round,start,waitMs,offset,resume,environment:env(this.graphics)})
    if (resume) this.recover()
    if (phase==='paused'||phase==='waiting') this.rec.close(phase)
  }
  clearPending(pending,reason) {
    for (const i of pending.values()) this.pending(i,reason,0,this.tick)
    this.ackWait.clear()
    this.actions.clear()
  }
  stop(reason) {
    this.add('STOP',{reason})
    this.rec.close(reason)
    this.phase = 'paused'
  }
  offline(pending) {
    this.frozen = this.time().t
    this.clearPending(pending,'disconnect')
    this.stop('disconnect')
  }
  recover() {
    this.detect.reset(this.time().t+limits.resume)
    this.lastFrame = this.prior = null
    this.predictions.clear()
  }
  visibility() {
    this.hidden = document.hidden
    this.add('VISIBILITY',env(this.graphics))
    this.recover()
  }
  error(error) {
    this.add('ERROR',{error})
    this.detect.flag(error==='sync-timeout'?error:'error',this.time().t,{error})
  }
  read(type,local) { this.add('RX',{type},local) }
  write(type,queued) { this.add('TX',{type,queued}) }
  clock(samples,offset,local) {
    this.offset = offset
    const sample = samples.at(-1)
    this.anchor = samples.findLast(s=>s.delta===offset)?.at ?? local
    this.add('CLOCK',{...sample,offset,age:local-this.anchor,jitter:Math.abs(sample.rtt-(samples.at(-2)?.rtt ?? sample.rtt))},local)
  }
  ignored(reason,action,source,raw) {
    this.add('IGNORED',{reason,action:actionName(action),source:sourceName(source),raw:rawName(raw)})
  }
  input(action,source,raw,recognized,touchStartMs,reason,record,sent) {
    const seq = record?.seq, role = this.role
    this.add('INPUT',{action:actionName(action),source:sourceName(source),raw:rawName(raw),role,seq,
      recognized,touchStartMs,roleOK:controls[role]?.includes(action),reason,sent,at:record?.at,
      snapshotTick:this.tick,offset:this.offset,waitMs:this.waitMs},recognized)
    if (record) {
      this.ackWait.set(inputKey(record),sent)
      if (this.ackWait.size>256) {
        this.ackWait.delete(this.ackWait.keys().next().value)
        this.add('LOSS',{reason:'ack-cap'})
      }
    }
  }
  pending({role,seq,at,action},status,count,snapshotTick) {
    this.add('PENDING',{role,seq,at,action,status,count,snapshotTick})
    const key = role+seq
    if (status==='sent'||status==='snapshot'||status==='forward') {
      if (!this.actions.has(key)) {
        this.actions.set(key,{role,seq,action,at})
        if (role==='A') this.edge = true
      } else this.actions.get(key).at = at
      if (this.actions.size>256) {
        this.actions.delete(this.actions.keys().next().value)
        this.add('LOSS',{reason:'action-cap'})
      }
    } else {
      this.rules.delete(key)
      this.ackWait.delete(key)
      if (status!=='sealed') this.actions.delete(key)
    }
  }
  ack(msg,local,pending) {
    this.add('ACK',{...msg,pending,sealedTick:msg.tick},local)
    this.ackWait.delete(inputKey(msg))
    if (msg.status==='rejected' && this.phase==='running')
      this.detect.flag('rejected',this.time(local).t,{role:msg.role,seq:msg.seq,reason:msg.reason})
  }
  event(event,eventId) {
    this.add('EVENT',{event,eventId})
    if (event.type==='hit') this.detect.hit(event.obstacle,event.at)
    this.effective(event,'authoritative')
  }
  effective(event,origin) {
    const control = {steer:'A',jump:'B',drop:'B',crouch:'B',extend:'B',buffer:'B'}[event.type]
    if (!control) return
    let match
    for (const a of this.actions.values()) {
      if (a.role!==control || a.effect || Math.abs(a.at-event.at)>1e-6) continue
      if (control==='B' && (['jump','buffer'].includes(event.type)!==(a.action==='up'))) continue
      match = a
      break
    }
    if (event.type==='buffer') { this.buffer = match; return }
    if (event.type==='jump' && !match && this.buffer && event.at-this.buffer.at<=120+1e-6) match=this.buffer
    if (!match || match.effect) return
    match.effect = event.type
    match.when = event.at
    match.target = event.target
    this.add('EFFECT',{...match,origin})
  }
  step(p,batch,events) {
    const tick = Math.round(p.t/DT)
    if (Math.abs(p.t-tick*DT)<1e-6 && !this.predictions.has(tick)) {
      this.predictions.set(tick,pose(p))
      if (this.predictions.size>150) this.predictions.delete(this.predictions.keys().next().value)
    }
    for (const event of events) {
      if (event.type==='steer') {
        const i = batch.find(e=>e.role==='A' && Math.abs(e.at-event.at)<1e-6)
        const a = i && this.actions.get(inputKey(i))
        if (a && a.at<event.at && !a.effect) a.at = event.at
      }
      this.effective(event,'predicted')
    }
  }
  snap(msg,local,pending,syncing,offset) {
    const {state,tick,ack,waitMs,start,executedAt,last} = msg
    Object.assign(this,{tick,offset,waitMs,start})
    const predicted = this.predictions.get(tick)
    if (predicted && Math.abs(predicted.t-state.t)<1e-6) {
      const dx = predicted.x-state.x, dy = predicted.y-state.y
      this.add('COMPARE',{tick,at:state.t,predicted,authoritative:pose(state),dx,dy},local)
      this.detect.compare(state.t,Math.abs(this.role==='A'?dx:dy))
    }
    for (const k of this.predictions.keys()) if (k<=tick) this.predictions.delete(k)
    this.add('SNAP',{snapshotTick:tick,snapshotAge:this.time(local).t-state.t,authoritative:movement(state),
      pending,ack,waitMs,executedAt,last,syncing,issued:msg.now,offset},local)
    if (this.phase==='won'||this.phase==='lost') {
      this.frozen = state.t
      this.rec.close(this.phase)
    }
  }
  correct(c,residual) {
    const dx = c.after.x-c.before.x, dy = c.after.y-c.before.y
    this.add('CORRECTION',{...c,dx,dy,distance:Math.hypot(dx,dy),direction:Math.sign(dx),
      mode:residual?'smooth':'instant',duration:residual?.duration ?? 0,reason:c.cause ?? 'replay'})
    if (Math.hypot(dx,dy)>limits.correction*limits.lane) this.detect.flag('correction',c.at,{dx,dy})
  }
  frame(base,p,display,steps,pending,replayMs,offset,queued) {
    this.offset = offset
    for (const [key,i] of pending) {
      const rule = i.at>p.t?'future':i.at<base.t?(i.role==='A'?'projected':'filtered-old'):'replayed'
      if (this.rules.get(key)!==rule) {
        this.rules.set(key,rule)
        this.add('REPLAY',{role:i.role,seq:i.seq,at:i.at,rule,replayStart:base.t,replayEnd:p.t,steps})
      }
    }
    this.current = {base,p,display,steps,pending,replayMs,queued}
  }
  render() { this.began = now() }
  submitted(local) {
    const f = this.current
    this.current = null
    if (!f) return
    const {base,p,display,steps,pending,replayMs,queued} = f
    const dt = this.lastFrame ? local-this.lastFrame : 0
    this.lastFrame = local
    if (!this.hidden) this.detect.frame(p,this.edge,dt)
    this.edge = false
    for (const [id,at] of this.ackWait) if (local-at>limits.ackMs) {
      this.ackWait.delete(id)
      this.detect.flag('ack-timeout',p.t,{id})
    }
    for (const [id,a] of this.actions) {
      const visible = a.role==='A' ? display.target===a.target &&
        (this.prior && Math.abs(display.x-this.prior.x)>1e-5) :
        a.effect==='extend'?display.extended:display.pose===a.effect
      if (a.effect && visible && display.t>=a.when) {
        this.add('ACTION_FRAME',{...a,submittedAt:local,display:pose(display)},local)
        this.actions.delete(id)
      } else if (p.t-a.at>2000) {
        this.add('NO_FRAME',{...a,reason:'unobserved'},local)
        this.actions.delete(id)
      }
    }
    const renderMs = local-this.began
    if (dt>33) this.add('LONG_FRAME',{dt,over50:dt>50,over100:dt>100,replayMs,renderMs},local)
    if (dt>0) this.times.push(dt)
    if (this.times.length>=60) {
      const a = this.times.sort((a,b)=>a-b)
      this.add('PERF',{frames:a.length,fps:a.length*1000/a.reduce((x,y)=>x+y),p95:quantile(a,.95),p99:quantile(a,.99)},local)
      this.times = []
    }
    const q = this.prior
    const change = !q || q.target!==display.target || q.pose!==display.pose || q.lastLane!==display.lastLane ||
      q.vx!==display.vx || q.hp!==display.hp || q.extended!==display.extended
    this.prior = display
    const sample = Math.floor(local*this.hz/1000)
    if (!change && sample===this.sample) { this.rec.skipped++; return }
    this.sample = sample
    const commands = []
    for (const i of pending.values()) {
      if (commands.length>=32) break
      const id = inputKey(i)
      commands.push({id,at:i.at,rule:this.rules.get(id)})
    }
    this.rec.add('FRAME',this.time(local),{authoritative:pose(base),predicted:movement(p),display:pose(display),
      obstacle:getRows(p.mode)[p.cursor]?.id ?? null,progress:p.s/this.layout.finish,
      projection:this.view.projection(),snapshotTick:this.tick,offset:this.offset,age:this.anchor?local-this.anchor:null,
      replayStart:base.t,replayEnd:p.t,steps,commands,omitted:pending.size-commands.length,pending:pending.size,
      queued,replayMs,renderMs,dt},!change)
  }
  mark(clue=null) {
    if (!this.role || !this.layout) return this.toast('请先加入房间')
    const t = this.time().t
    const mark = {incidentId:uid(),role:this.role,round:this.round,t,sessionId:this.identity?.sessionId,
      manual:!clue,clue,tick:null,snapshotTick:this.tick}
    if (!this.capture(mark)) return
    this.worker.postMessage({type:'mark',id:mark.incidentId,t,round:this.round,manual:!clue,clue})
  }
  capture(mark) {
    const id = mark.incidentId
    if (mark.round!==this.round || this.recent.has(id) || !idPattern.test(id)) return false
    const meta = {...this.identity,role:this.role,source:'client'+this.role,round:this.round,
      layoutDigest:this.layout.digest,seed:this.layout.seed,configuration:this.layout,
      logSchemaVersion:VERSION,protocolVersion:'v3',buildVersion:BUILD,environment:env(this.graphics),
      start:this.start,offset:this.offset,waitMs:this.waitMs}
    this.add('MARK',{incidentId:id})
    if (!this.rec.mark(mark,meta)) { this.toast('记录繁忙，本次未保存'); return false }
    this.recent.set(id,true)
    if (this.recent.size>32) this.recent.delete(this.recent.keys().next().value)
    this.worker.postMessage({type:'begin',mark,meta})
    const rec = this.rec
    if (this.phase!=='running') rec.finish(id,this.phase)
    else {
      this.save(rec.checkpoint(id))
      setTimeout(()=>rec.finish(id,'timeout'),limits.post+limits.grace)
    }
    return true
  }
  save({mark,meta,coverage,rows,draft=false}) {
    if (this.failed) coverage.observerError = true
    // Split structured cloning across tasks. The worker owns JSON, gzip and storage.
    const send = i=>{
      const part = rows.slice(i,i+48)
      this.worker.postMessage({type:'capture',mark,meta,coverage,part,draft,last:i+48>=rows.length})
      if (i+48<rows.length) setTimeout(()=>send(i+48),0)
    }
    send(0)
  }
}
