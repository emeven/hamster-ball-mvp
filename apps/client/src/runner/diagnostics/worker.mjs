// Worker modules do not inherit document import maps.
import {limits, cleanNote, sources, idPattern, validReportCode, VERSION} from '../shared/diagnostics/index.mjs'
import {Inbox,Outbox} from '../shared/diagnostics/transport.mjs'
import {safePeer} from '../shared/diagnostics/privacy.mjs'
import {report} from '../shared/diagnostics/report.mjs'

const incoming = new Map(), pending = new Map(), active = new Map()
let ws, out, connection, retry, chain = Promise.resolve()
const failure = ()=>postMessage({type:'failure'})
const request = r=>new Promise((resolve,reject)=>{
  r.onsuccess = ()=>resolve(r.result)
  r.onerror = ()=>reject(r.error)
})
const open = indexedDB.open('squeak-diagnostics',1)
open.onupgradeneeded = ()=>open.result.createObjectStore('incidents',{keyPath:'number',autoIncrement:true})
const db = request(open)
function notify(all) {
  postMessage({type:'list',list:all.map(({number,incident,blobs,draft})=>
    ({number,...incident,draft,sources:Object.keys(blobs).filter(s=>s!==draft)})).reverse()})
}

// One atomic read/modify/evict operation, including tabs sharing an origin.
async function update(id,change,create=false) {
  const tx = (await db).transaction('incidents','readwrite')
  const store = tx.objectStore('incidents')
  const all = await request(store.getAll())
  let item = all.find(x=>x.incident.incidentId===id)
  if (!item && create) {
    item = {incident:{incidentId:id,created:Date.now(),category:'其他',note:''},blobs:{}}
    all.push(item)
  }
  if (item) {
    if (change) {
      change(item)
      item.number = await request(store.put(item))
    } else {
      store.delete(item.number)
      all.splice(all.indexOf(item),1)
    }
  }
  const size = x=>Object.values(x.blobs).reduce((n,b)=>n+b.size,0)
  let total = all.reduce((n,x)=>n+size(x),0)
  while (all.length>limits.keep || total>limits.bytes) {
    const x = all.shift()
    total-=size(x)
    store.delete(x.number)
  }
  await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error)})
  notify(all)
  return item
}
async function encode(x) {
  const blob = new Blob([JSON.stringify(x)])
  if (blob.size>limits.raw) throw Error('capacity')
  return new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob()
}
async function decode(blob) {
  const reader = blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const chunks = []
  let length = 0
  for (;;) {
    const {done,value} = await reader.read()
    if (done) break
    length+=value.length
    if (length>limits.raw) { await reader.cancel(); throw Error('capacity') }
    chunks.push(value)
  }
  return JSON.parse(await new Blob(chunks).text())
}
async function download(id) {
  const all = await request((await db).transaction('incidents').objectStore('incidents').getAll())
  const items = id ? all.filter(x=>x.incident.incidentId===id) : all
  if (!items.length) return
  const chunks = id?[]:['[']
  for (const {incident,number,blobs} of items) {
    const parts = {}
    for (const [name,b] of Object.entries(blobs)) {
      try { parts[name] = await decode(b) } catch { /* report missing source */ }
    }
    if (chunks.length>1) chunks.push(',')
    const {reportId,...local}=incident
    chunks.push(new Blob([JSON.stringify(report({...local,number},parts))]))
  }
  if (!id) chunks.push(']')
  const stamp = new Date(items.at(-1).incident.created).toISOString().slice(0,19).replace(/[-:]/g,'').replace('T','_')
  postMessage({type:'download',name:'SqueakOut_BUG_'+(id?String(items[0].number).padStart(3,'0'):'ALL')+
    '_'+stamp+'.json',blob:new Blob(chunks,{type:'application/json'})})
}
function connect(c) {
  clearTimeout(retry)
  connection = c
  ws?.close()
  out?.close()
  const socket = ws = new WebSocket(c.url)
  out = new Outbox(socket)
  socket.onopen = ()=>socket.send(JSON.stringify({type:'diagConnect',key:c.key,code:c.code}))
  socket.onclose = ()=>{
    if (ws===socket && (c.tries??0)<3) retry=setTimeout(()=>connect({...c,tries:(c.tries??0)+1}),1200)
  }
  socket.onmessage = e=>{
    if (socket!==ws) return
    const m = JSON.parse(e.data)
    if (m.type==='marked') {
      const id = m.mark.incidentId
      pending.set(id,m.mark)
      setTimeout(()=>pending.delete(id),limits.ttl)
      postMessage(m)
      enqueue(()=>update(id,x=>Object.assign(x.incident,m.mark)))
    } else if (m.type==='archived' && pending.get(m.id)?.manual &&
               validReportCode(m.code) && [1,2,3].includes(m.count)) {
      enqueue(async ()=>{
        const item=await update(m.id,x=>{
          x.incident.reportId=m.code
          x.incident.uploaded=m.count
        })
        if (item) postMessage({type:'archived',code:m.code,count:m.count,id:m.id})
      })
    } else if (m.type==='part' && pending.has(m.id) && sources.includes(m.source)) {
      const key = m.id+m.source
      if (!incoming.has(key)) {
        incoming.set(key,new Inbox())
        setTimeout(()=>incoming.delete(key),limits.ttl)
      }
      const bytes = incoming.get(key).accept(m)
      if (bytes) {
        incoming.delete(key)
        enqueue(()=>receive(m,new Blob([bytes]),c.roomId))
      }
    }
  }
}
async function receive({id,source},blob,roomId) {
  const part = await decode(blob)
  if (part.mark.incidentId!==id || part.meta.roomId!==roomId || part.meta.source!==source ||
    part.meta.logSchemaVersion!==VERSION || !Array.isArray(part.rows) ||
    part.meta.round!==pending.get(id)?.round || part.rows.length>limits.events+limits.frames) return
  if (source!=='server' && !safePeer(part)) return failure()
  await update(id,x=>{x.blobs[source]=blob})
}
async function handle(m) {
  const id = m.mark?.incidentId ?? m.id
  switch(m.type) {
    case 'list': return update(null)
    case 'delete': return update(id)
    case 'edit': return update(id,x=>Object.assign(x.incident,{category:m.category,note:cleanNote(m.note)}))
    case 'download': return download(id)
    case 'begin': {
      const x = await update(id,x=>Object.assign(x.incident,m.mark,pending.get(id)),true)
      postMessage({type:'saved',number:x.number,t:m.mark.t,manual:m.mark.manual,id})
      if (m.mark.manual) setTimeout(()=>enqueue(async ()=>{
        const item=await update(id,x=>{ if (!x.incident.reportId) x.incident.unconfirmed=true })
        if (item?.incident.unconfirmed && !item.incident.reportId) postMessage({type:'unconfirmed',id})
      }),20000)
      break
    }
    case 'capture': {
      const {mark,meta,coverage,part,last,draft} = m
      const batch = id+(draft?'pre':'all')
      if (!active.has(batch)) active.set(batch,[])
      const rows = active.get(batch)
      rows.push(...part)
      if (last) {
        active.delete(batch)
        const blob = await encode({mark:pending.get(id)??mark,meta,coverage,rows})
        if (draft) return update(id,x=>{
          if (!x.blobs[meta.source]) {
            x.blobs[meta.source]=blob
            x.draft=meta.source
          }
        })
        const saved = await update(id,x=>{
          x.blobs[meta.source]=blob
          delete x.draft
        })
        if (saved && ws?.readyState===1 && connection.roomId===meta.roomId &&
            !out.send(id,meta.source,new Uint8Array(await blob.arrayBuffer()))) failure()
      }
      break
    }
  }
}
function enqueue(fn) { chain=chain.then(fn).catch(failure) }
onmessage = ({data:m})=>{
  if (m.type==='connect') return connect(m)
  if (m.type==='mark') {
    if (ws?.readyState===1 && idPattern.test(m.id)) ws.send(JSON.stringify(m))
    return
  }
  enqueue(()=>handle(m))
}
