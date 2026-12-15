import {VERSION, sources, limits} from './index.mjs'

export function merge(file) {
  return sources.flatMap(source=>(file[source]?.rows ?? []).map(row=>({...row,inputSource:row.source,source})))
    .sort((a,b)=>a.t-b.t || a.source.localeCompare(b.source) || a.n-b.n)
}

export function report(incident,parts) {
  const file = {schemaVersion:VERSION,incident,summary:{},environment:{},gameConfig:null,
    clockMapping:{basis:'round ms',order:'estimated; local monotonic clocks are independent'},
    clientA:null,clientB:null,server:null,timeline:[],anomalies:[],missingData:[],replay:{}}
  for (const source of sources) {
    const part = parts[source]
    if (!part) { file.missingData.push({source,reason:'not-received'}); continue }
    const {meta,coverage,rows}=part
    file[source] = part
    file.gameConfig ??= meta.configuration
    if (meta.environment) file.environment[source] = meta.environment
    const {start,offset,waitMs} = meta
    file.clockMapping[source] = {start,offset,waitMs}
    if (coverage.preShort || coverage.postShort || coverage.dropped || coverage.observerError ||
        rows.some(r=>r.kind==='LOSS'||r.omitted)) file.missingData.push({source,reason:'limited',coverage})
  }
  const rows = merge(file)
  for (const r of rows) {
    const {source,n,t,kind,role,seq,status,reason,action,event,clue}=r
    if (kind==='ANOMALY') file.anomalies.push(r)
    if (!['STEP','FRAME','COMPARE','SNAP','CLOCK','RX','TX','PERF'].includes(kind))
      file.timeline.push({source,n,t,kind,role,seq,status,reason,action,event:event?.type,clue})
  }
  const {role,t} = incident
  const local = file['client'+role]?.rows ?? []
  const input = local.findLast(r=>r.kind==='INPUT' && r.t<=t+1 && r.sent!=null)
  const ack = input && local.findLast(r=>r.kind==='ACK' && r.role===role && r.seq===input.seq)
  const same = r=>r.kind==='COMPARE' && (Math.abs(r.dx)>.0001 || Math.abs(r.dy)>.0001 || r.predicted.target!==r.authoritative.target)
  const first = rows.filter(same).sort((a,b)=>a.at-b.at)[0]
  const near = local.filter(r=>Math.abs(r.t-t)<=2000)
  const correction = near.filter(r=>r.kind==='CORRECTION').sort((a,b)=>b.distance-a.distance)[0]
  const frames = local.filter(r=>r.kind==='FRAME')
  const before = frames.findLast(r=>r.t<=t), after = frames.find(r=>r.t>=t+250)
  const sample = r=>r && ({t:r.t,predictedTarget:r.predicted.target,displayX:r.display.x,projection:r.projection})
  const steps = file.server?.rows.filter(r=>r.kind==='STEP') ?? []
  const authority = steps.findLast(r=>r.state.t<=t)
  file.summary = {t,role,clue:incident.clue,lastSent:input && {seq:input.seq,action:input.action,at:input.at},
    status:ack?.status,reason:ack?.reason,lateMs:ack?.lateMs,before:sample(before),after:sample(after),
    authority:authority && {t:authority.state.t,x:authority.state.x,target:authority.state.target},
    largestCorrectionWithin2s:correction,firstDivergence:first,comparisons:rows.filter(r=>r.kind==='COMPARE').length,
    anomalies:file.anomalies.length}
  file.replay = {source:'server.STEP',initialTick:steps[0]?.tick,lastTick:steps.at(-1)?.tick,
    checkpoints:steps.length,tickHz:60,thresholds:limits}
  return file
}
