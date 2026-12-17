// All times in ms. 't' orders events in one round, never across local clocks.
export const VERSION = 1
export const BUILD = 'V0.3-diag.1'
export const validReportCode = value=>typeof value==='string' &&
  /^[A-Z0-9]{16}$/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value)
export const limits = Object.freeze({
  pre:30000, post:5000, grace:2000, active:5, events:6144, frames:2304,
  ttl:60000, chunk:4200, chunks:180, pace:16, raw:8*1024*1024,
  keep:20, bytes:50*1024*1024, groupMs:1000, cooldown:8000, automatic:6,
  lane:1.25, laneMs:150, epsilon:.01, settleMs:120, stuckMs:250,
  reverse:.12, correction:.25, divergence:.08, sustained:200,
  ackMs:900, stall:500, long:50, consecutive:4, resume:600
})

export function guard(target) {
  if (!target) return
  // No observation failure may change control flow on the game path.
  const methods = new Map()
  return new Proxy(target,{get(obj,key) {
    if (!methods.has(key)) methods.set(key,(...args)=>{
      try { return obj[key](...args) } catch { obj.failed = true }
    })
    return methods.get(key)
  }})
}

class Queue {
  constructor(size) {
    this.data = Array(size)
    this.head = this.length = 0
    this.lost = 0
  }
  push(e) {
    const a = this.data
    while (this.length && (this.length === a.length || a[this.head].t < e.t-limits.pre-limits.grace)) {
      if (a[this.head].t >= e.t-limits.pre-limits.grace) {
        this.lost++
        this.lastLoss = a[this.head].t
      }
      a[this.head] = undefined
      this.head = (this.head+1)%a.length
      this.length--
    }
    a[(this.head+this.length++)%a.length] = e
  }
  between(a,b) {
    const result = []
    for (let i=0;i<this.length;i++) {
      const e = this.data[(this.head+i)%this.data.length]
      if (e.t >= a && e.t <= b) result.push(e)
    }
    return result
  }
}

// Immutable, flat observations. Windows pin references, not copies of state trees.
export class Recorder {
  constructor(done, hz = 30, capacity = limits.events) {
    this.done = done
    this.hz = hz
    this.events = new Queue(capacity)
    this.frames = new Queue(limits.frames)
    this.active = new Map()
    this.serial = this.time = this.skipped = 0
  }
  add(kind, time, fields = {}, sample = false) {
    const t = this.time = Math.max(this.time,time.t)
    this.first ??= t
    const row = {...fields,kind,...time,t,n:++this.serial}
    const queue = sample ? this.frames : this.events
    queue.push(row)
    for (const w of this.active.values()) {
      if (t <= w.end) {
        if (sample && ++w.samples > limits.frames || !sample && ++w.keys > limits.events) w.dropped++
        else w.rows.push(row)
      }
      if (t >= w.end) this.finish(w.mark.incidentId)
    }
  }
  mark(mark, meta) {
    const id = mark.incidentId
    if (this.active.has(id) || this.active.size >= limits.active) return false
    const start = mark.t-limits.pre, end = mark.t+limits.post
    const events = this.events.between(start,end), frames = this.frames.between(start,end)
    const rows = events.concat(frames).sort((a,b)=>a.n-b.n)
    const dropped = [this.events,this.frames].reduce((n,q)=>n+(q.lastLoss >= start ? q.lost : 0),0)
    this.active.set(id,{mark,meta,start,end,rows,dropped,samples:frames.length,keys:events.length})
    return true
  }
  checkpoint(id) {
    const w = this.active.get(id)
    if (!w) return
    const {mark,meta,rows,start,end,dropped}=w
    return {mark,meta,rows:rows.slice(),draft:true,coverage:{start,end,dropped,
      from:rows[0]?.t,to:rows.at(-1)?.t,reason:'checkpoint',preShort:rows[0]?.t>start+50,
      postShort:true,sampleHz:this.hz,skippedFramesRound:this.skipped,criticalSampling:'all'}}
  }
  finish(id, reason = 'complete') {
    const w = this.active.get(id)
    if (!w) return
    this.active.delete(id)
    const {rows,mark,meta,start,end,dropped} = w
    const from = rows[0]?.t ?? null, to = rows.at(-1)?.t ?? null
    this.done({mark,meta,rows,coverage:{start,end,from,to,reason,dropped,
      preShort:from == null || from > start+50, postShort:reason !== 'complete' || to == null || to < end-50,
      sampleHz:this.hz, skippedFramesRound:this.skipped, criticalSampling:'all'}})
  }
  close(reason) { for (const id of this.active.keys()) this.finish(id,reason) }
}

export class Detector {
  constructor(record) {
    this.record = record
    this.last = new Map()
    this.count = this.long = 0
    this.hits = new Set()
    this.reset(0)
  }
  reset(t) {
    this.exempt = t
    this.prev = this.deadline = this.stuck = this.diverged = null
    this.long = 0
  }
  flag(code,t,detail={}) {
    if (t < this.exempt || t-(this.last.get(code) ?? -Infinity)<limits.cooldown) return
    this.last.set(code,t)
    this.record(code,detail,this.count++ < limits.automatic)
  }
  hit(id,t) {
    if (this.hits.has(id)) this.flag('repeat-hit',t,{obstacle:id})
    else if (this.hits.size < 512) this.hits.add(id)
  }
  compare(t,distance) {
    if (distance < limits.divergence) this.diverged = null
    else if (t-(this.diverged ??= t) >= limits.sustained) this.flag('divergence',t,{distance})
  }
  frame(p,edge,dt) {
    const {t,x,target,vx} = p, q = this.prev
    if (![t,x,p.y,p.s,p.vy ?? 0,vx,p.speed,p.height,p.gap,p.hp,target].every(Number.isFinite) ||
      Math.abs(x)>limits.lane+limits.epsilon || ![-1,0,1].includes(target) ||
      !['run','jump','drop','crouch','recover'].includes(p.pose)) this.flag('invalid-state',t)
    if (dt >= limits.stall || (this.long = dt > limits.long ? this.long+1 : 0) >= limits.consecutive)
      this.flag('stall',t,{dt})
    const remaining = Math.abs(target*limits.lane-x)
    if (!q || edge || q.hits !== p.hits || t<this.exempt) {
      this.deadline = null
      this.stuck = null
    } else {
      if (!q.vx && target !== q.target) this.flag('target-change',t,{before:q.target,after:target})
      if ((q.vx && (x-q.x)*Math.sign(q.vx)<-limits.reverse) ||
        (!q.vx && Math.abs(x-q.x)>limits.reverse)) this.flag('reverse',t)
    }
    if (remaining>limits.epsilon) {
      this.deadline ??= t+remaining/limits.lane*limits.laneMs+limits.settleMs
      if (t>this.deadline) this.flag('lane-timeout',t)
    } else this.deadline = null
    if (!vx && Math.abs(x/limits.lane-Math.round(x/limits.lane))>limits.epsilon) {
      if (t-(this.stuck ??= t)>limits.stuckMs) this.flag('between-lanes',t)
    } else this.stuck = null
    this.prev = {x,target,vx,hits:p.hits}
  }
}

export function movement(p) {
  const air = p.pose==='jump'||p.pose==='drop', low = p.pose==='crouch'||p.pose==='recover'
  return {t:p.t,x:p.x,y:p.y,s:p.s,vx:p.vx,speed:p.speed,target:p.target,lastLane:p.lastLane,
    direction:Math.sign(p.vx),remaining:Math.abs(p.target*limits.lane-p.x),
    vy:p.pose==='jump' ? (4-8*(p.t-p.jumpAt)/750)*1000/750 : p.pose==='drop' ? -1000/150 : 0,
    pose:p.pose,remainingMs:air ? p.landAt-p.t : low ? p.crouchAt+(p.extended?1380:780)-p.t : 0,
    crouches:low ? (p.extended?2:1) : 0, width:.75,depth:.75,height:p.height,
    hp:p.hp,hits:p.hits,protectedMs:Math.max(0,p.invulnerableUntil-p.t),gap:p.gap,cursor:p.cursor}
}

export const sources = ['clientA','clientB','server']
export const inputKey = e => e.role+e.seq
export const stamp = (local,offset,start,t) => ({local,serverTime:local+offset,t:Math.max(0,t)})
export const idPattern = /^[a-f0-9]{32}$/
const sensitive = /https?:|www\.|@|[?=&/]|\b\d{1,3}(?:\.\d{1,3}){3}|::|(?:[\da-f]+:){3}|cookie|token|password|secret|bearer|key|密钥|密码|口令|凭据|[a-z0-9_-]{16}|\d{6}/i
export function cleanNote(s) {
  const value = String(s).replace(/[\u0000-\u001f]/g,'').trim()
  return sensitive.test(value) ? '' : value.slice(0,160)
}
export const clues = ['target-change','lane-timeout','between-lanes','reverse','correction','rejected',
  'ack-timeout','repeat-hit','divergence','stall','invalid-state','error','sync-timeout']
