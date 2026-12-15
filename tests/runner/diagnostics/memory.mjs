// Estimate only the retained ring on V8 using a real exported client trace.
// Excludes live browser internals, the game, workers and pinned incident windows.
import {readFileSync} from 'node:fs'
import {Recorder} from '../../../packages/shared/src/runner/diagnostics/index.mjs'

if (!global.gc || !process.argv[2]) throw Error('node --expose-gc tests/runner/diagnostics/memory.mjs FILE')
const f=JSON.parse(readFileSync(process.argv[2],'utf8'))
const source=process.argv[3]??'clientA'
const data=f[source]
if (!data?.rows?.length) throw Error('Missing source')
const stream=data.rows.map(r=>JSON.stringify(r))
function load() {
  const rec=new Recorder(()=>{},data.coverage.sampleHz)
  let previous=null
  for (const line of stream) {
    const {kind,t,serverTime,local,n,...row}=JSON.parse(line)
    const p=row.display
    const sample=kind==='FRAME' && previous &&
      ['target','pose','lastLane','vx'].every(k=>p[k]===previous[k])
    rec.add(kind,{t,serverTime,local},row,!!sample)
    if (kind==='FRAME') previous=p
  }
  return rec
}
function used() {
  global.gc()
  global.gc()
  return process.memoryUsage().heapUsed
}
load()
const before=used()
const rings=Array.from({length:4},load)
const after=used()
const {events,frames}=rings[0]
console.log({source,retainedBytesPerRing:Math.round((after-before)/rings.length),
  records:events.length+frames.length,dropped:events.lost+frames.lost,
  archiveBytes:Buffer.byteLength(JSON.stringify(data))})
