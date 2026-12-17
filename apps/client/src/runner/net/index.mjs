import { baselineId, tuning } from '@hamster/shared/src/runner/weak-network.mjs'
import { createRun, step } from '@hamster/shared/src/runner/sim/index.mjs'
import { getLayout, getRows, distanceAt, speedAt } from '@hamster/shared/src/runner/levels/index.mjs'

import { DT as tick, PATH, controls, snapshotDecoder } from '@hamster/shared/src/runner/protocol/index.mjs'

const now = () => performance.now()
const replayWindow = 2000, connectionTimeout = 5000
const clockTolerance = 1 // ms, allow for browser clock quantization
const key = input => input.role + input.seq
const p95 = values => values.sort((a,b) => a-b)[Math.ceil(values.length * .95)-1] ?? null

// Replay an unsealed suffix only. Physics always starts at an authoritative
// tick. The fractional step belongs to this render, never the following one.
function replay(base, target, pending, log, roadT = target) {
  let road
  const state = structuredClone(base)
  // A snapshot may overtake an unacknowledged edge. Project it at the
  // beginning of this suffix only, without changing the original timestamp
  // or replaying any sealed physics. The authority can still reject it.
  // Never shift a jump or extend its buffer.
  const commands = Array.from(pending.values(), input =>
    input.role === 'A' && input.at < base.t ? {...input,at:base.t} : input).sort((a,b) => a.at-b.at || a.seq-b.seq)
  let i = 0, steps = 0
  while (state.status === 'running' && target > state.t + 1e-7 && steps < 122) {
    const end = Math.min(state.t + tick, target)
    const first = i
    while (i < commands.length && commands[i].at <= end) i++
    const batch = commands.slice(first,i)
    // Sample inside one tick without splitting the prediction's step or
    // emitting a second set of events. step filters edges beyond roadT.
    if (!road && roadT<end) {
      road = structuredClone(state)
      if (roadT>road.t) step(road, roadT-road.t, batch)
    }
    const events = step(state, end-state.t, batch)
    log?.step(state,batch,events)
    steps++
  }
  return { state, steps, road:road ?? state }
}

// Choose a single presentation offset when play starts. It must not depend
// on a gate, a predicted hit, or when a peer command happens to arrive.
// Slower links need room for a late swipe even after the relay forwards it.
function roadOffset(role, mode, waitMs) {
  if (role!=='A' || mode==='drill' || waitMs<=120) return 0
  return waitMs>200 ? Math.min(450,waitMs+tuning.margin) : waitMs-tuning.margin
}

// A fast downlink can put the newest sealed tick ahead of the display
// clock. Interpolate the two enclosing snapshots for presentation only,
// instead of snapping the road to every packet or replaying sealed inputs.
function sealedRoad(history, t) {
  const i = history.findLastIndex(s=>s.t<=t)
  const a = history[i], b = history[i+1]
  if (!b || a.t===t) return a
  const u = (t-a.t)/(b.t-a.t)
  const road = {...a,t}
  for (const k of ['s','speed','gap','y','height']) road[k] += u*(b[k]-a[k])
  return road
}

// Use the road-time pose through an approach and the entire vertical action.
// In the clear the live running pose can be used again, independently of the
// road clock. Local steering always uses the live prediction.
function verticalSample(road, live) {
  if (road===live || road.pose!=='run' || live.pose!=='run') return road
  const row = getRows(road.mode)[road.cursor]
  const kind = row?.lanes[live.target+1]
  return (kind==='bar' || kind==='low') && row.start-road.s<road.speed*1.25 ? road : live
}

// Never interpolate into a wall or another lane's obstacle. On a late
// notification near a gate, reaching the safe lane takes precedence.
function obstructed(state,x) {
  const row = getRows(state.mode)[state.cursor]
  return row && row.start<=state.s+.375 && row.end>=state.s-.375 &&
    row.lanes.some((kind,j)=>kind && Math.abs(x-(j-1)*1.25)<=1 &&
      Math.abs(state.x-(j-1)*1.25)>1)
}

export function connect({
  diagnostics:log, trace = globalThis.squeakTrace, code, intent, mode = 'full', gap = 2.70, onChange = () => {}, onEvent = () => {},
  url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + PATH
}) {
  let info = {code, role:null, mode, gap, players:0, ready:false, otherReady:false, phase:'connecting', round:0}
  let relay, relayKey
  let terminalUpdate, layout, token, socket, stopped = false, retry, retries = 0, timer
  let start = 0, waitMs = 0, offset = 0, samples = [], lastReceived = 0, lastPong = 0
  let base, seq, eventId, inputs, events, corrections, history, clock, previous, residual, lastDraw
  // Optional drill telemetry. Never include credentials or retain frame logs in a normal session.
  const pose = ({t,x,y,target,lastLane,vx,pose}) => ({t,x,y,target,lastLane,vx,pose})
  const flights = new Set()
  let aligned, planAck, runningSince, generation = 0, timeline, fastUntil = 0
  function recordNetwork(kind, detail = {}) {
    timeline.push({kind,local:now(),offset,start,waitMs,generation,tick:snapshotTick,...detail})
    if (timeline.length>1024) timeline.shift()
  }
  let shown, peerTurn, roadLag = 0
  let snapshotTick, cause, sealed, lastSync, lastProbe, drawn, priorProbe
  let replaySteps, correction, syncSince, longFrames, lastSubmitted
  const pending = new Map(), records = new Map()
  function reset() {
    timeline = []
    aligned = planAck = null
    base = createRun(info.mode, info.gap)
    sealed = {A:0,B:0}
    drawn = null
    snapshotTick = 0
    cause = 'reset'
    seq = eventId = clock = correction = replaySteps = longFrames = 0
    shown = peerTurn = previous = residual = lastDraw = lastSubmitted = null
    syncSince = null
    inputs = []; events = []; history = []; corrections = []
    pending.clear(); records.clear()
  }
  reset()

  function write(packet) {
    if (stopped || socket?.readyState !== 1) return false
    socket.send(JSON.stringify(packet))
    log?.write(packet.type,socket.bufferedAmount)
    return true
  }
  function closeRelay() {
    relayKey = null
    const channel = relay
    relay = null
    channel?.close()
  }
  function openRelay() {
    if (!relayKey || relay || info.phase!=='running' || (waitMs<=200 && !info.weak)) return
    const ticket = relayKey
    relayKey = null
    let channel
    try { channel = new WebSocket(url) } catch { return }
    relay = channel
    channel.onopen = () => {
      if (channel===relay) channel.send(JSON.stringify({type:'relay',code,key:ticket}))
    }
    channel.onmessage = e => {
      if (channel!==relay || stopped || socket.readyState!==1) return
      const msg = JSON.parse(e.data)
      if (msg.type!=='input' || msg.role===info.role || msg.round!==info.round ||
          msg.generation!==generation || info.phase!=='running') return
      // The relay may have attached after the preceding tap. In that case
      // the primary will deliver both in order, including gaps from rejects.
      if (msg.previousSeq>sealed[msg.role] && !pending.has(msg.role+msg.previousSeq)) return
      // This path cannot refresh primary liveness or apply a snapshot.
      forward(msg,now(),'relay')
    }
    channel.onclose = () => { if (channel===relay) relay = null }
  }
  function close(explicit = true) {
    if (stopped) return
    const sent = explicit && write({type:'leave'})
    log?.stop('close')
    stopped = true
    closeRelay()
    clearTimeout(retry)
    clearInterval(timer)
    // Give the server a chance to process leave before navigation tears down WS.
    if (sent && socket.addEventListener) return new Promise(resolve=>{
      const closing = socket
      const limit = setTimeout(()=>{ closing.close(); resolve() },1200)
      closing.addEventListener('close',()=>{clearTimeout(limit);resolve()},{once:true})
    })
    socket?.close()
  }
  function fail(message) {
    close(false)
    info = {...info,phase:'error',message}
    onChange({...info})
  }

  function gameTime() {
    return clock = Math.max(clock, now()+offset-start, base.t)
  }
  function ping() {
    const time = now()
    for (const at of flights) if (time-at>=tuning.timeout) flights.delete(at)
    if (flights.size>=tuning.inFlight) return
    lastProbe = time
    if (write({type:'ping',at:lastProbe})) flights.add(lastProbe)
  }
  function resample(time, downlink = false) {
    fastUntil = time+tuning.burst
    if (!downlink) priorProbe = null
    // A burst of rejects must not generate a burst of probes. Ignore replies
    // still in flight from before this clock reset.
    if (time-lastSync < 500) return
    lastSync = time
    if (downlink && info.phase==='running') write({type:'clockConflict',round:info.round,generation})
    priorProbe = downlink && waitMs > 200 ? samples.at(-1) : null
    samples = []
    ping()
  }
  function forward(msg,time,path) {
    const id = key(msg)
    const record = records.get(id)
    if (info.phase!=='running' || msg.seq<=sealed[msg.role] || record?.status==='rejected') return
    if (msg.role!==info.role && record) return
    if (info.role==='B' && msg.role==='A' && !pending.has(id)) peerTurn = {}
    cause = 'forward:' + id
    pending.set(id,msg)
    log?.pending(msg,'forward',pending.size,snapshotTick)
    if (record) record.effectiveAt = msg.at
    else {
      const peer = {...msg,peerAt:time,path}
      inputs.push(peer)
      records.set(id,peer)
    }
  }
  function confirmed(msg,time) {
    if(msg.eventId<=eventId) return
    eventId = msg.eventId
    recordNetwork('event',{eventId,at:msg.event.at,delay:time+offset-start-msg.event.at})
    events.push({eventId,...msg.event})
    log?.event(msg.event,eventId)
    onEvent({...msg.event,eventId})
  }
  function receive(msg) {
    const time = lastReceived = now()
    if (msg.type === 'diag') return log?.channel(msg,url,code)
    log?.read(msg.type,time)
    if (msg.type === 'error') log?.error('server')
    if (msg.type === 'error') return fail(msg.message)
    if (msg.type === 'probe') {
      if (msg.id==null) return write({type:'probe',at:msg.at})
      if (msg.round!==info.round || msg.generation!==generation || msg.role!==info.role) return
      return write({...msg,local:time,corrected:time+offset})
    }
    if (msg.type === 'pong') {
      if (flights.has(msg.at) && time-msg.at<tuning.timeout) lastPong=time
      flights.delete(msg.at)
      // A historical minimum RTT can describe the opposite link asymmetry.
      // Keep the low-RTT estimator, but bound its lifetime by wall time.
      if (msg.at < lastSync || time-msg.at > 1500) return
      // The server timestamp lies between local send and receive, mapped
      // to server time. Even a slower exchange can rule out the old minimum
      // RTT estimate when uplink and downlink delays trade places mid-round.
      const lower = msg.now-time, upper = msg.now-msg.at
      // A ping in flight during the switch can have an artificially low
      // total RTT. Also expire it if either one-way transit improves by
      // more than a simulation step. A delayed packet alone cannot do this.
      samples = samples.filter(s => time-s.at <= 1500 &&
        s.delta >= lower-clockTolerance && s.delta <= upper+clockTolerance &&
        lower <= s.lower+tick && upper >= s.upper-tick)
      priorProbe = null
      samples.push({at:msg.at,rtt:time-msg.at,lower,upper,delta:(lower+upper)/2})
      offset = samples.reduce((best,s) => s.rtt <= best.rtt ? s : best).delta
      log?.clock(samples,offset,time)
      return
    }
    if (msg.type === 'info') {
      if (msg.round<info.round || (msg.round===info.round && (
          (msg.generation??0)<generation || (msg.planVersion??0)<(info.planVersion??0) ||
          (info.committed && msg.generation===generation && msg.phase==='paused' &&
           msg.planVersion<=info.committed)))) return
      if (msg.phase==='running' && msg.generation>0 &&
          (!msg.committed || msg.committed!==msg.planVersion || msg.committed!==planAck)) return
      if (!samples.length && !info.role) offset = msg.now-time
      const {type, token:seat, relayKey:offer, layout:serverLayout, start:epoch, waitMs:budget, now:_, ...next} = msg
      token = seat ?? token
      relayKey = offer ?? relayKey
      retries = 0
      layout = getLayout(next.mode,next.gap)
      if (layout.digest !== serverLayout?.digest) return fail('关卡版本不同，请刷新页面')
      const changed = next.round !== info.round || next.mode !== info.mode || next.gap !== info.gap
      const entering = next.phase==='running' && info.phase!=='running'
      const newFreeze = next.phase==='paused' && (generation!==next.generation || !aligned)
      generation = next.generation ?? 0
      info = next
      start = epoch
      waitMs = budget
      log?.info(next,layout,start,waitMs,offset,changed,pending)
      if (changed) reset()
      if (entering) {
        roadLag = roadOffset(info.role,info.mode,waitMs)
        runningSince = time
        clock = base.t
      }
      if (newFreeze) {
        aligned = planAck = null
        for (const edge of info.voided ?? []) {
          const rec = records.get(key(edge))
          if (rec?.generation===edge.generation && rec.ackAt==null) {
            Object.assign(rec,{status:'rejected',reason:'pause-void',ackAt:time})
          }
        }
        resample(time)
      }
      openRelay()
      recordNetwork('phase',{phase:info.phase,plan:info.plan,reason:info.pauseReason,weak:info.weak})
      if (info.phase === 'paused' || info.phase === 'waiting') {
        pending.clear()
        shown = peerTurn = residual = previous = lastDraw = lastSubmitted = null
        drawn = null
        history = []
        syncSince = null
        clock = base.t
      }
      terminalUpdate = info.phase === "won" || info.phase === "lost"
      if (!terminalUpdate) onChange({...info})
      return
    }
    if (msg.round !== info.round || (msg.generation??0)!==generation) return
    if (msg.type==='recalibrate') return resample(time)
    if (msg.type==='budget') {
      if (msg.budgetVersion<(info.budgetVersion??0)) return
      waitMs = msg.waitMs
      info = {...info,weak:true,budgetVersion:msg.budgetVersion}
      openRelay()
      recordNetwork('budget',{old:msg.old,effectiveTick:msg.effectiveTick,reason:msg.reason,version:msg.budgetVersion})
      onChange({...info})
      return
    }
    if (msg.type === 'snap') {
      if ((msg.phase && msg.phase!==info.phase) || (msg.planVersion??0)<(info.planVersion??0) ||
          (msg.budgetVersion??0)<(info.budgetVersion??0)) return
      if (info.phase==='paused' && (!msg.baseline || msg.baseline!==info.baseline ||
          msg.baseline!==baselineId(msg,layout.digest))) return
      if (msg.tick < snapshotTick || msg.state.t < base.t) return log?.ignored('old-snapshot')
      // A snapshot from the apparent future or a much faster downlink
      // merits a fresh exchange. Never derive the offset from a snap alone.
      const lower = msg.now-time
      if (samples.length && (lower > offset+clockTolerance ||
          samples.every(s => lower > s.lower+tick))) resample(time,true)
      // A route change can drain queued snapshots before a fresh round trip
      // completes. Only bridge a provably impossible offset. Reuse the last
      // measured half RTT, bounded by that exchange's server-time upper
      // bound. The first fresh pong replaces this estimate.
      if (priorProbe && time-priorProbe.at <= 1500 && lower > offset+clockTolerance) {
        offset = Math.max(offset,Math.min(priorProbe.upper,lower+priorProbe.rtt/2))
      }
      start = msg.start
      waitMs = msg.waitMs
      base = msg.state
      snapshotTick = msg.tick
      cause ??= 'snapshot'
      sealed = msg.ack
      if(msg.phase==='paused') for(const cue of msg.cues??[]) confirmed(cue,time)
      eventId = Math.max(eventId,msg.eventId)
      seq = Math.max(seq,msg.last[info.role])
      // A newer tick can still be seconds behind on the same ordered
      // stream. Keep the existing request and input lock until replay is
      // possible again, even between this callback and the next frame.
      const wasSyncing = syncSince!=null
      if (info.phase!=='running' || Math.max(clock,time+offset-start)-base.t<=replayWindow)
        syncSince = null
      if (history.at(-1)?.t!==base.t) history.push(base)
      while (history.length > 1 && base.t-history[0].t > replayWindow) history.shift()
      for (const [id,input] of pending) {
        if (input.seq <= msg.ack[input.role]) {
          pending.delete(id)
          log?.pending(input,'sealed',pending.size,snapshotTick)
          const rec = records.get(id)
          if (rec) Object.assign(rec,{sealedAt:time,sealedTick:msg.tick})
        }
      }
      for (const input of msg.pending) {
        if (input.seq > sealed[input.role]) {
          if (!pending.has(key(input))) {
            if (info.role==='B' && input.role==='A') peerTurn = {}
            log?.pending(input,'snapshot',pending.size+1,snapshotTick)
          }
          pending.set(key(input),input)
        }
      }
      log?.snap(msg,time,pending.size,wasSyncing,offset)
      if (info.phase==='paused') {
        clock = base.t
        const proof = {round:info.round,generation,role:info.role,tick:msg.tick,
          baseline:msg.baseline,layout:layout.digest}
        if (aligned!==msg.baseline) {
          aligned = msg.baseline
          recordNetwork('freeze',{state:base,ack:sealed,eventId,baseline:aligned})
          write({type:'baselineAck',...proof})
        }
        if (info.plan && info.plan.version===msg.planVersion && planAck!==msg.planVersion) {
          planAck = msg.planVersion
          write({type:'planAck',...proof,planVersion:planAck,resumeAt:info.plan.resumeAt})
          recordNetwork('planAck',{version:planAck})
        }
      }
      if (info.phase==='paused' && msg.unstable!==info.unstable) {
        info={...info,unstable:msg.unstable}
        onChange({...info})
      }
      if (msg.weak!==info.weak) {
        info = {...info,weak:msg.weak}
        recordNetwork('weak',{weak:msg.weak})
        onChange({...info})
      }
      if (terminalUpdate) {
        terminalUpdate = false
        onChange({...info})
      }
    } else if (msg.type === 'input') {
      forward(msg,time,'primary')
    } else if (msg.type === 'ack') {
      const record = records.get(key(msg))
      log?.ack(msg,time,pending.size)
      if (!record) return
      record.acks ??= []
      record.acks.push({...msg,localTime:time})
      record.receivedAt ??= time
      if (record.ackAt != null || record.sealedAt != null && msg.status === 'rejected') return
      if (msg.status === 'received') record.status = 'received'
      if (msg.effectiveAt != null) {
        record.effectiveAt = msg.effectiveAt
        const input = pending.get(key(msg))
        if (input) input.at = msg.effectiveAt
      }
      if (msg.status !== 'received') {
        record.ackAt = time
        Object.assign(record,{status:msg.status,reason:msg.reason,lateMs:msg.lateMs})
      }
      if (msg.status === 'rejected') {
        cause = 'reject:' + key(msg) + ':' + msg.reason
        pending.delete(key(msg))
        log?.pending(record,'rejected',pending.size,snapshotTick)
        if (['clock','late','order'].includes(msg.reason)) {
          if (msg.reason === 'clock') {
            if (Number.isFinite(msg.receivedGameTime)) offset = start + msg.receivedGameTime - time
            clock = base.t
          }
          resample(time)
        }
      }
    } else if (msg.type === 'event') confirmed(msg,time)
  }
  function open() {
    closeRelay()
    aligned = planAck = null
    flights.clear()
    const current = socket = new WebSocket(url)
    samples = []
    syncSince = null
    lastPong = lastReceived = now()
    priorProbe = null
    lastSync = -Infinity
    let ended = false
    current.onopen = () => {
      if (ended || current!==socket || stopped) return
      write({type:'join',intent,code,mode,gap,token,relay:true,snapshotRefs:1,diagnostics:log?true:undefined})
      ping()
    }
    const decode=snapshotDecoder()
    let resync=false
    current.onmessage = e => {
      if (ended || current!==socket || stopped) return
      const m=decode(JSON.parse(e.data))
      if (!m) {
        if(!resync && syncSince==null) resync=write({type:'sync'})
        return
      }
      if (m.type==='snap') resync=false
      receive(m)
    }
    current.onerror = ()=>{ if (current===socket) log?.error('websocket') }
    function disconnected(event) {
      if (ended || current!==socket) return
      ended = true
      closeRelay()
      if (!stopped) log?.offline(pending)
      clearInterval(timer)
      if (stopped) return
      if (event?.code === 4001) return fail("座位已在另一页面恢复")
      if (++retries > 8) {
        if (!token || !['running','paused'].includes(info.phase)) return fail('连接中断，请重新加入房间')
        info={...info,phase:'paused',plan:null,message:'等待手动重连'}
        onChange({...info})
        return
      }
      shown = peerTurn = residual = previous = lastDraw = lastSubmitted = null
      pending.clear()
      clock = base.t
      info = {...info,plan:null,phase:token?'paused':'connecting',message:'正在恢复连接…'}
      onChange({...info})
      retry = setTimeout(open,Math.min(2000,250*retries))
    }
    current.onclose = disconnected
    timer = setInterval(() => {
      if (ended || current!==socket || stopped) return
      // A network change can strand the close handshake without a close event.
      if (current.readyState>=2) return disconnected()
      // A trickle of old messages must not keep a stalled primary alive
      // forever. Reuse the existing seat and the normal freeze handshake.
      const time = now()
      if (time-lastReceived > connectionTimeout ||
          (info.phase==='running' && syncSince!=null && time-syncSince > connectionTimeout)) {
        if (syncSince==null) log?.error('sync-timeout')
        disconnected()
        current.close()
      }
      else if (info.phase==='paused' || now()<fastUntil) {
        if (now()-lastProbe>=tuning.fast-1) ping()
      } else if (samples.length < 3 || now()-lastProbe >= 350) ping()
    },50)
  }
  open()

  function send(action,touchStartMs,source,raw) {
    const recognized = log && now()
    const syncing = syncSince!=null
    // Ignore a swipe begun before the commit, including an origin held across a disconnect.
    if (info.phase !== 'running' || syncing || (touchStartMs!=null && touchStartMs<runningSince) ||
      !controls[info.role]?.includes(action)) {
      log?.input(action,source,raw,recognized,touchStartMs,info.phase!=='running'?info.phase:syncing?'syncing':'role')
      return false
    }
    const input = {type:'input',generation,role:info.role,action,seq:++seq,round:info.round,at:gameTime()}
    const record = {...input,status:'sent',sentAt:now(),touchStartMs,offset,start,waitMs,snapshotTick}
    if (!write(input)) {
      log?.input(action,source,raw,recognized,touchStartMs,'offline')
      return false
    }
    log?.input(action,source,raw,recognized,touchStartMs,null,record,now())
    log?.pending(input,'sent',pending.size+1,snapshotTick)
    inputs.push(record)
    records.set(key(input),record)
    pending.set(key(input),input)
    residual = null
    return true
  }

  function present(state, target, road, roadT, fade) {
    const time = now()
    const dt = shown ? time-shown.time : 0
    const confirmed = shown && base.hits>shown.display.hits
    const continuous = shown && !confirmed && dt>=0 && dt<150
    const sample = verticalSample(road,state)
    const display = {...sample,rewards:base.rewards,hp:base.hp,hits:base.hits,status:base.status,reason:base.reason,
      x:state.x+(fade>0 ? residual.dx*fade : 0),vx:state.vx,target:state.target,lastLane:state.lastLane,
      y:sample.y+(sample===state && fade>0 ? residual.dy*fade : 0),
      t:target,sampleT:sample.t,roadT,s:road.s,speed:road.speed,gap:road.gap,
      hitAt:confirmed ? target : shown?.display.hitAt ?? base.hitAt,
      invulnerableUntil:base.invulnerableUntil}
    // Keep frame timestamps on the live input clock (including diagnostics
    // for local turns). Give vertical animation clips their sampled age.
    if (sample!==state) {
      for (const key of ['jumpAt','dropAt','landAt','crouchAt']) {
        if (sample[key]>=0) display[key] += target-sample.t
      }
    }
    // A speculative last-HP impact can stop the live replay. Travel still
    // follows roadT until the server confirms the hit or supplies the jump.
    if (road.hits>base.hits) {
      const before = replay(base,road.hitAt,pending).state
      display.s = before.s+distanceAt(roadT)-distanceAt(before.t)
      display.speed = speedAt(roadT)
      display.gap = before.gap
    }
    // A forwarded steering edge is ordinary peer motion, not an error in
    // B's controls. Follow the live destination at lane speed, with no
    // queue: a reversal replaces it immediately. A bare correction snaps.
    if (peerTurn && continuous && (peerTurn.target==null || peerTurn.target===state.target)) {
      peerTurn.target = state.target
      const dx = state.x-shown.display.x
      const move = dt*1.25/150
      const x = shown.display.x+Math.sign(dx)*move
      if (Math.abs(dx)>move && !obstructed(state,x)) {
        display.x = x
        display.vx = Math.sign(dx)*1.25*1000/150
      } else {
        display.x = state.x
        peerTurn = null
      }
    } else peerTurn = null
    shown = {time,display}
    return display
  }

  function frame() {
    if (info.phase==='paused' && info.plan) return {...base,resumeMs:info.plan.resumeAt-now()-offset}
    if (info.phase === 'countdown') return {...base,countdownMs:Math.max(0,start-now()-offset)}
    if (info.phase !== 'running') return {...base}
    const target = gameTime()
    if (target-base.t > replayWindow) {
      if (syncSince==null) {
        syncSince = now()
        log?.error('sync-timeout')
        write({type:'sync'})
      }
      return shown?.display ?? base
    }
    const began = log && now()
    const roadT = Math.max(history[0]?.t ?? base.t,target-roadLag)
    const {state,steps,road} = replay(base,target,pending,log,roadT<base.t ? target : roadT)
    replaySteps = steps
    // Compare at the same game time. Only smooth small visual reconciliation,
    // never write it to physics or delay a new local turn.
    if (previous && previous.t >= base.t && previous.t < target && previous.t > 0) {
      const corrected = replay(base,previous.t,pending).state
      const dx = previous.x-corrected.x, dy = previous.y-corrected.y
      correction = Math.max(Math.abs(dx)/1.25,Math.abs(dy)/.85)
      if (correction > .0001) {
        corrections.push({at:target,correction,cause,snapshotTick,before:pose(previous),after:pose(corrected)})
        residual = correction > .25 || previous.hits !== corrected.hits ||
          (previous.y===0)!==(corrected.y===0) ? null :
          {dx:peerTurn ? 0 : dx,dy,at:target,duration:correction <= .05 ? 50 : 100}
        log?.correct(corrections.at(-1),residual)
      }
    }
    previous = state
    lastDraw = state.t
    const fade = residual && 1-(target-residual.at)/residual.duration
    const display = present(state,target,roadT<base.t ? sealedRoad(history,roadT) : road,roadT,fade)
    if (typeof trace === 'function') drawn = {round:info.round,role:info.role,time:now(),offset,start,waitMs,snapshotTick,
      pending:[...pending.keys()],base:pose(base),predicted:pose(state),cause,
      display:{...pose(display),sampleT:display.sampleT,roadT,s:display.s,hp:display.hp,hitAt:display.hitAt,height:display.height}}
    log?.frame(base,state,display,steps,pending,now()-began,offset,socket.bufferedAmount)
    cause = null
    return display
  }
  function submitted() {
    const stamp = now()
    if (info.phase !== 'running' || lastDraw == null) return
    if (lastSubmitted && stamp-lastSubmitted > 50) longFrames++
    log?.submitted(stamp)
    lastSubmitted = stamp
    if (drawn) {
      trace({...drawn,submittedAt:stamp})
      drawn = null
    }
    for (const rec of inputs) {
      if (rec.submittedAt == null && rec.at <= lastDraw && rec.status !== 'rejected') {
        rec.submittedAt = stamp
        rec.displayMs = stamp + offset - start - rec.at
      }
    }
  }
  function metrics() {
    const local = inputs.filter(r => r.sentAt != null && r.status !== 'rejected')
    const rtt = samples.at(-1)?.rtt ?? 0
    return {
      rtt,waitMs,offset,jitter:Math.abs(rtt-(samples.at(-2)?.rtt ?? rtt)),
      replaySteps,snapshotAge:Math.max(0,clock-base.t),correction,longFrames,
      rejected:inputs.filter(i=>i.status==='rejected').length,
      localP95:p95(local.filter(r=>r.submittedAt).map(r=>r.submittedAt-r.sentAt)),
      peerP95:p95(inputs.filter(r=>r.peerAt && r.submittedAt).map(r=>r.displayMs)),
      ackP95:p95(local.filter(r=>r.ackAt).map(r=>r.ackAt-r.sentAt))
    }
  }
  let requestId = 0;
  function lobby(type) {
    if (!['waiting','won','lost'].includes(info.phase) || info.players!==2) return false
    if (type==='swap' && (info.ready || info.otherReady)) return false
    if (type==='cancelReady' && !info.ready) return false
    return write({type,round:info.round,revision:info.revision,requestId:++requestId,layout})
  }
  return {
    ready:()=>lobby('ready'),
    cancelReady:()=>lobby('cancelReady'),
    swap:()=>lobby('swap'),
    reconnect:()=>{
      if (info.phase!=='paused' || info.plan || stopped) return
      const time=now()
      if (socket?.readyState===1 && time-lastPong<tuning.timeout) {
        // The transport still works. Ask for fresh proof without dropping
        // either player's progress towards the shared recovery plan.
        recordNetwork('retry',{mode:'sync'})
        aligned=null
        resample(time)
        write({type:'sync'})
        return
      }
      if (socket?.readyState===0 && time-lastReceived<tuning.timeout) return
      recordNetwork('retry',{mode:'reopen'})
      clearInterval(timer)
      clearTimeout(retry)
      retries=0
      const previousSocket=socket
      open()
      previousSocket?.close()
    },
    send,close,frame,submitted,metrics,
    authority:()=>base,
    report:()=>structuredClone({info,timeline,metrics:metrics(),inputs,events,state:base,layout,corrections})
  }
}
