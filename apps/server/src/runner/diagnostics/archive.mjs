// Only manual captures enter this store. The key is assigned by the server,
// never taken from an untrusted client's incidentId or local ordinal.
import {randomInt} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
import {limits,sources,validReportCode,VERSION} from '../../../../../packages/shared/src/runner/diagnostics/index.mjs'
import {safePeer} from '../../../../../packages/shared/src/runner/diagnostics/privacy.mjs'
import {report} from '../../../../../packages/shared/src/runner/diagnostics/report.mjs'

export const capacity = 3
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
function newCode() {
  // Uniform over mixed 16-character codes. No time, room or player data.
  let code
  do {
    code=Array.from({length:16},()=>alphabet[randomInt(alphabet.length)]).join('')
  } while (!validReportCode(code))
  return code
}
let previous = 0
export function ticket(mark,roomId) {
  if (!mark.manual) return
  const created = Date.now()
  previous = Math.max(previous+1,created*1000)
  return {code:newCode(),created,order:previous,roomId,mark}
}

export class Recent {
  entries = new Map()
  put(info,source,bytes) {
    let entry=this.entries.get(info.code)
    if (entry && entry.info.order!==info.order) throw Error('Duplicate report number')
    if (!entry) {
      entry={info,parts:{}}
      this.entries.set(info.code,entry)
      if (this.entries.size>capacity) {
        const oldest=[...this.entries.values()].sort((a,b)=>a.info.order-b.info.order)[0]
        this.entries.delete(oldest.info.code)
        if (entry===oldest) return 0
      }
    }
    entry.parts[source] ??= bytes
    return Object.keys(entry.parts).length
  }
  get(code) { return this.entries.get(code) }
}

function decode(bytes) {
  return JSON.parse(gunzipSync(bytes,{maxOutputLength:limits.raw}).toString('utf8'))
}

// Run validation, canonicalization and JSON assembly off the game thread.
// Never store original gzip headers or free-form fields from the client.
export async function save(store,{info,source,bytes}) {
  if (!info?.mark.manual || !validReportCode(info.code) || !sources.includes(source) ||
      !bytes?.length || bytes.length>limits.chunk*limits.chunks)
    throw Error('Invalid upload')
  const part=decode(bytes)
  if (part.mark?.incidentId!==info.mark.incidentId || part.meta?.roomId!==info.roomId ||
      part.meta.source!==source || part.meta.round!==info.mark.round ||
      part.meta.logSchemaVersion!==VERSION || !part.coverage || !Array.isArray(part.rows) ||
      !part.rows.length || part.rows.length>limits.events+limits.frames ||
      part.rows.some(r=>!r || typeof r.kind!=='string' || !Number.isFinite(r.t) || !Number.isSafeInteger(r.n))) throw Error('Unrelated capture')
  if (source!=='server') {
    if ('client'+part.meta.role!==source || !safePeer(part)) throw Error('Unsafe client report')
  }
  part.mark=info.mark
  return store.put(info,source,gzipSync(JSON.stringify(part),{level:3}))
}

// Keep incidentId for matching the three sources. Room/session identifiers
// are only needed for ingestion and must not link different shared reports.
const privateFields=new Set(['roomId','sessionId','token','ip','userAgent','note','authorization'])
export async function read(store,code) {
  if (!validReportCode(code)) return null
  const entry=await store.get(code)
  if (!entry) return null
  const {info,parts}=entry
  const data={}
  for (const source of sources) if (parts[source]) data[source]=decode(parts[source])
  const file=report({...info.mark,reportId:code,created:info.created},data)
  return gzipSync(JSON.stringify(file,(k,v)=>privateFields.has(k)?undefined:v),{level:3})
}
