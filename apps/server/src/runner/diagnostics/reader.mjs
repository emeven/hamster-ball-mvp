import {validReportCode} from '../../../../../packages/shared/src/runner/diagnostics/index.mjs'
import {Worker} from 'node:worker_threads'

let worker, serial=0
const pending=new Map()
function thread() {
  if (worker) return worker
  const current=new Worker(new URL('./archive-worker.mjs',import.meta.url))
  current.on('message',({id,result,failed})=>{
    const job=pending.get(id)
    if (!job) return
    pending.delete(id)
    clearTimeout(job.timer)
    if (failed) job.reject(Error('Archive unavailable'))
    else job.resolve(result)
  })
  current.on('error',()=>{})
  current.on('exit',()=>{
    worker=null
    for (const job of pending.values()) {
      clearTimeout(job.timer)
      job.reject(Error('Archive closed'))
    }
    pending.clear()
  })
  current.unref()
  return worker=current
}

function dispatch(operation,payload) {
  return new Promise((resolve,reject)=>{
    if (pending.size>=24) return reject(Error('Archive busy'))
    const id=++serial
    thread().postMessage({id,operation,payload})
    const timer=setTimeout(()=>{
      pending.delete(id)
      reject(Error('Archive timeout'))
    },12000)
    pending.set(id,{resolve,reject,timer})
  })
}

let enabled=false
export function storePart(info,source,bytes) {
  if (!enabled || !info) return
  return dispatch('put',{info,source,bytes})
}

// A code grants access to one report until eviction. Only accept it in the
// Authorization header, never in URLs, referrers or access logs.
export function readHandler(load=code=>dispatch('get',code),clock=()=>performance.now()) {
  const counts=new Map()
  let reset=0, total=0
  return async (req,res)=>{
    res.set('Cache-Control','private, no-store')
    // Count invalid attempts too. Use the connection address, not client-
    // supplied forwarding headers. The global cap bounds the map as well.
    const now=clock(), peer=req.socket.remoteAddress
    if (now>=reset) {
      reset=now+60000
      counts.clear()
      total=0
    }
    const count=counts.get(peer)??0
    if (count>=15 || total>=60) {
      res.set('Retry-After',String(Math.ceil((reset-now)/1000)))
      return res.sendStatus(429)
    }
    total++
    counts.set(peer,count+1)
    const header=req.get('Authorization')??''
    const code=header.startsWith('Bearer ')?header.slice(7):''
    if (!validReportCode(code)) return res.sendStatus(403)
    try {
      const data=await load(code)
      if (!data) return res.sendStatus(404)
      res.set('Content-Encoding','gzip').type('json').end(data)
    } catch { res.sendStatus(503) }
  }
}

export function installReader(app) {
  enabled=true
  app.post('/v3/diagnostics/read',readHandler())
}
