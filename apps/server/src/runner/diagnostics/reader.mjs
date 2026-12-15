import {createHash,createPublicKey,verify} from 'node:crypto'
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

let reader
export function storePart(info,source,bytes) {
  if (!reader || !info) return
  return dispatch('put',{info,source,bytes})
}

// A short issue number is a locator, not an access credential. Neither the
// number nor the signed request is put in the URL or in application logs.
export function readHandler(fingerprint,load=code=>dispatch('get',code)) {
  const used=new Map()
  return async (req,res)=>{
    res.set('Cache-Control','private, no-store')
    const match=/^Squeak ([0-9]{8})\.(\d{13})\.([a-f0-9]{32})\.([A-Za-z0-9_-]{59})\.([A-Za-z0-9_-]{86})$/.exec(req.get('Authorization')??'')
    const now=Date.now()
    if (!fingerprint || !match || Math.abs(Number(match[2])-now)>90000 || used.has(match[3]))
      return res.sendStatus(403)
    const der=Buffer.from(match[4],'base64url')
    if (createHash('sha256').update(der).digest('hex')!==fingerprint) return res.sendStatus(403)
    const key=createPublicKey({format:'der',type:'spki',key:der})
    if (key.asymmetricKeyType!=='ed25519' ||
        !verify(null,Buffer.from(match.slice(1,5).join('.')),key,Buffer.from(match[5],'base64url')))
      return res.sendStatus(403)
    for (const [nonce,until] of used) if (until<now) used.delete(nonce)
    if (used.size>=128) return res.sendStatus(429)
    used.set(match[3],now+180000)
    try {
      const data=await load(match[1])
      if (!data) return res.sendStatus(404)
      res.set('Content-Encoding','gzip').type('json').end(data)
    } catch { res.sendStatus(503) }
  }
}

export function installReader(app) {
  // Only this development deployment trusts the operator fingerprint.
  // Other installations must explicitly configure their own reader.
  const pin=process.env.RENDER_EXTERNAL_HOSTNAME==='squeak-out-s1.onrender.com'
    ? 'ed3cf79510efff2037deb43553d68255e418ab10ee1965e104da74ed711cf1c6' : null
  const fingerprint=process.env.RUNNER_DIAG_READER_SHA256 ?? pin
  reader=/^[a-f0-9]{64}$/.test(fingerprint) ? fingerprint : null
  app.post('/v3/diagnostics/read',readHandler(reader))
}
