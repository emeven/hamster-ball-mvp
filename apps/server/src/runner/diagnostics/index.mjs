import {ticket} from './archive.mjs'
import {storePart} from './reader.mjs'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {gzip} from 'node:zlib'
import {setImmediate} from 'node:timers/promises'
import {getRows} from '../../../../../packages/shared/src/runner/levels/index.mjs'
import {clues, BUILD, VERSION, Recorder, limits, stamp, idPattern, movement} from '../../../../../packages/shared/src/runner/diagnostics/index.mjs'
import {Inbox, Outbox} from '../../../../../packages/shared/src/runner/diagnostics/transport.mjs'

const id = ()=>randomUUID().replaceAll('-','')
const now = ()=>performance.now()
const sha = process.env.RENDER_GIT_COMMIT
let commit = /^[0-9a-f]{40}$/.test(sha) ? sha : null
if (!commit) execFile('git',['rev-parse','HEAD'],{cwd:new URL('.',import.meta.url),timeout:1000},
  (error,out)=>{ if (!error && /^[0-9a-f]{40}$/.test(out.trim())) commit=out.trim() })
const send = (ws,m)=>{ if (ws?.readyState===1) ws.send(JSON.stringify(m)) }
const edge = ({role,action,seq,at})=>({role,action,seq,at})
let collecting = 0
const maxRooms = 32

async function compress(capture, done) {
  // Yield between small batches even when several rooms mark together.
  const parts = ['{"rows":[']
  const {rows,...rest} = capture
  for (let i=0;i<rows.length;i+=64) {
    await setImmediate()
    if (i) parts.push(',')
    parts.push(JSON.stringify(rows.slice(i,i+64)).slice(1,-1))
  }
  parts.push('],',JSON.stringify(rest).slice(1))
  const data = parts.join('')
  if (Buffer.byteLength(data)<=limits.raw) gzip(data,(err,bytes)=>{ if (!err) done(bytes) })
}

export class RoomLog {
  roomId = id()
  peers = new Map()
  windows = new Map()
  constructor(room) { this.room = room }
  enable(seat,enabled) {
    this.detach(seat)
    if (!enabled || !this.rec && collecting>=maxRooms) return
    if (!this.rec) {
      collecting++
      this.reset()
      this.phase()
    }
    const peer = {key:id(),sessionId:id(),seat}
    this.peers.set(seat,peer)
    send(seat.ws,{type:'diag',key:peer.key,sessionId:peer.sessionId,roomId:this.roomId,
      placement:this.room.seats[0]===seat?'host':'joiner',commit})
  }
  detach(seat) {
    const peer = this.peers.get(seat)
    peer?.out?.close()
    peer?.ws?.close()
    this.peers.delete(seat)
    if (this.rec && !this.peers.size) {
      this.rec.close('disconnect')
      clearTimeout(this.expiry)
      this.rec = null
      this.windows.clear()
      collecting--
    }
  }
  bind(ws,key) {
    const peer = [...this.peers.values()].find(p=>p.key===key && p.seat.ws?.readyState===1)
    if (!peer || peer.ws?.readyState===1) return
    peer.ws = ws
    peer.out = new Outbox(ws)
    send(ws,{type:'connected'})
    return peer
  }
  message(peer,ws,m) {
    if (peer.ws!==ws || this.peers.get(peer.seat)!==peer || typeof m.id!=='string' || !idPattern.test(m.id)) return
    if (m.type==='mark') return this.mark(peer,m)
    const w = this.windows.get(m.id)
    const upload = w?.members.get(peer)
    if (m.type!=='part' || !upload?.inbox || m.source!==upload.source) return
    const data = upload.inbox.accept(m)
    if (data) {
      upload.inbox = null
      this.archive(w,upload.source,data)
      for (const other of w.members.keys()) {
        if (peer!==other) other.out?.send(m.id,upload.source,data)
      }
    }
  }
  time(local=now()) {
    const r = this.room
    return stamp(local,0,r.start,r.phase==='paused'?r.frozenAt:r.phase==='running'?local-r.start:r.state.t)
  }
  mark(peer,m) {
    const r = this.room, local = now()
    if (m.round!==r.round || !Number.isFinite(m.t) || this.windows.has(m.id) ||
      this.windows.size>=12 || local-peer.lastMark<200 && !m.manual) return
    peer.lastMark = local
    const receivedGameTime = this.time(local).t
    const t = Math.min(receivedGameTime+limits.grace,Math.max(receivedGameTime-limits.grace,m.t,0))
    const mark = {incidentId:m.id,t,round:r.round,role:peer.seat.role,sessionId:peer.sessionId,
      tick:r.tick,received:local,receivedGameTime,requested:m.t,simTime:r.state.t,manual:m.manual===true,
      clue:clues.includes(m.clue)?m.clue:null}
    const members = new Map()
    for (const p of this.peers.values()) {
      if (p.ws?.readyState===1) members.set(p,{source:'client'+p.seat.role,inbox:new Inbox()})
    }
    this.add('MARK',{tick:r.tick})
    if (!this.rec.mark(mark,{roomId:this.roomId,sessionId:this.sessionId,source:'server',
      buildVersion:BUILD,commit,logSchemaVersion:VERSION,protocolVersion:'v3',layoutDigest:r.layout.digest,
      seed:r.layout.seed,configuration:r.layout,round:r.round,waitMs:r.waitMs,start:r.start})) return
    this.windows.set(m.id,{members,info:ticket(mark,this.roomId)})
    setTimeout(()=>this.windows.delete(m.id),limits.ttl).unref()
    for (const p of members.keys()) send(p.ws,{type:'marked',mark})
    if (r.phase!=='running') this.rec.finish(m.id,r.phase)
  }
  archive(w,source,bytes) {
    if (!w?.info) return
    const {code,mark}=w.info
    const task=storePart(w.info,source,bytes)
    if (!task) return
    task.then(count=>{
      if (count<=0 || count<=(w.saved??0)) return
      w.saved=count
      const receipt={type:'archived',id:mark.incidentId,code,count}
      for (const p of w.members.keys()) send(p.ws,receipt)
    }).catch(()=>{}) // No positive acknowledgement for failed or invalid parts.
  }
  publish(capture) {
    const w=this.windows.get(capture.mark.incidentId)
    if (!w) return
    compress(capture,bytes=>{
      this.archive(w,'server',bytes)
      for (const p of w.members.keys()) p.out?.send(capture.mark.incidentId,'server',bytes)
    }).catch(()=>{})
  }
  reset() {
    clearTimeout(this.expiry)
    this.rec?.close('round')
    this.rec = new Recorder(c=>this.publish(c),60)
    this.sessionId = id()
    this.contacts = new Map()
    this.hits = new Set()
    this.buffer = null
    this.add('STEP',{tick:this.room.tick,state:{...this.room.state,contacts:this.room.state.contacts.slice()},inputs:[]})
  }
  restart() { if (this.rec) this.reset() }
  add(kind,fields) { this.rec?.add(kind,this.time(),fields) }
  phase() {
    const {phase,start,waitMs,tick,pending} = this.room
    this.add('PHASE',{phase,start,waitMs,tick,pending:pending.length})
    clearTimeout(this.expiry)
    if (this.rec && phase!=='running' && phase!=='countdown') {
      this.rec.close(phase)
      this.expiry = setTimeout(()=>{
        if (this.rec) this.reset()
      },limits.ttl).unref()
    }
  }
  input(seat,role,seq,action,at) {
    if (!this.rec) return
    this.add('RECEIVE',{role:seat.role,roleMatch:role===seat.role,seq:Number.isSafeInteger(seq)?seq:null,
      action:['left','right','up','down'].includes(action)?action:null,at:Number.isFinite(at)?at:null,
      duplicate:seat.receipts.has(seq),sealedTick:this.room.tick,sealedOnArrival:this.room.state.t})
  }
  ack(seat,a) {
    if (!this.rec) return
    const {status,reason,lateMs,receivedGameTime,sealedOnArrival,effectiveAt,tick,sealedThrough,waitMs}=a
    this.add('ACK',{role:seat.role,seq:Number.isSafeInteger(a.seq)?a.seq:null,status,reason,lateMs,
      receivedGameTime,sealedOnArrival,effectiveAt,sealedTick:tick,sealedThrough,waitMs,
      pending:this.room.pending.length,queued:seat.ws?.bufferedAmount})
  }
  before(batch) {
    if (!this.rec) return
    this.batch = batch
    this.started = now()
    return (p,prior)=>this.observe(p,prior)
  }
  observe(p,prior) {
    if (prior!==p.bufferAt) {
      if (prior>=0) this.add('BUFFER',{at:p.t,seq:this.buffer,role:'B',status:
        p.t-prior>120+1e-8?'expired':p.bufferAt>=0?'replaced':p.pose==='jump' && p.jumpAt===p.t?'consumed':'cleared'})
      if (p.bufferAt>=0) {
        this.buffer = this.batch.find(e=>e.action==='up' && Math.abs(e.at-p.bufferAt)<1e-7)?.seq
        this.add('BUFFER',{at:p.t,seq:this.buffer,role:'B',status:'active'})
      }
    }
    const rows = getRows(p.mode), seen = new Set()
    for (let i=p.cursor;i<rows.length && rows[i].start<=p.s+.375+1e-10;i++) {
      const {start,end,id,lanes} = rows[i]
      if (end<p.s-.375-1e-10) continue
      lanes.forEach((type,j)=>{
        if (!type) return
        const obstacle = id+':'+j, x=(j-1)*1.25
        const horizontal = Math.abs(p.x-x)<=1+1e-10
        const vertical = type==='low'?p.y<=.55+1e-10:type==='bar'?p.y+p.height>=.50-1e-10:true
        const reason = !horizontal?'lane':!vertical?'height':p.contacts.includes(obstacle)?'already-contacted':
          p.t<p.invulnerableUntil-1e-8?'protected':'overlap'
        seen.add(obstacle)
        const last = this.contacts.get(obstacle)
        if (last?.reason===reason) return
        const contact = horizontal && vertical
        const since = contact ? last?.since ?? p.t : null
        this.contacts.set(obstacle,{reason,since})
        this.add('CONTACT',{at:p.t,obstacle,type,x,start,end,width:1.25,
          bottom:type==='bar'?.50:0,top:type==='low'?.55:null,player:movement(p),
          horizontal,vertical,reason,since,until:!contact && last?.since!=null?p.t:null})
      })
    }
    for (const [obstacle,c] of this.contacts) if (!seen.has(obstacle)) {
      this.add('EXIT',{at:p.t,obstacle,since:c.since,until:p.t,hp:p.hp,speed:p.speed,gap:p.gap})
      this.contacts.delete(obstacle)
    }
  }
  after(events) {
    if (!this.rec) return
    const {tick,state,pending,ack} = this.room
    const stepMs = now()-this.started
    if (tick%60===0) for (const seat of this.room.seats) {
      const rtt=seat.samples.at(-1)
      this.add('LINK',{role:seat.role,rtt,jitter:rtt==null?null:Math.abs(rtt-(seat.samples.at(-2)??rtt)),
        queued:seat.ws?.bufferedAmount,waitMs:this.room.waitMs})
    }
    for (const event of events) {
      this.add('EVENT',{event,eventId:event.id})
      if (event.type==='hit') {
        this.add('HIT',{at:event.at,obstacle:event.obstacle,eventId:event.id,duplicate:this.hits.has(event.obstacle),
          hpBefore:event.hp+1,hpAfter:event.hp,speedAtTickEnd:state.speed,gapAtTickEnd:state.gap})
        this.hits.add(event.obstacle)
      }
    }
    this.add('STEP',{tick,state:{...state,contacts:state.contacts.slice()},inputs:this.batch.map(edge),
      stepMs,pending:pending.length,ack:{...ack}})
  }
}
