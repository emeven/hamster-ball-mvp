import {limits, idPattern} from './index.mjs'

// A dedicated connection, including its own rate budget and back pressure.
export class Outbox {
  queue = []
  constructor(ws) { this.ws = ws }
  send(id,source,bytes) {
    if (this.queue.length >= limits.active*2 || bytes.length > limits.chunk*limits.chunks) return false
    this.queue.push({id,source,bytes,index:0,expires:performance.now()+limits.ttl})
    if (!this.timer) this.timer = setInterval(()=>this.pump(),limits.pace)
    return true
  }
  pump() {
    const item = this.queue[0]
    if (this.ws.readyState !== 1 || !item) return this.close()
    if (item.expires < performance.now()) return this.queue.shift()
    if (this.ws.bufferedAmount>32768) return
    const {id,source,bytes,index} = item
    const data = btoa(String.fromCharCode(...bytes.subarray(index*limits.chunk,(index+1)*limits.chunk)))
    const last = ++item.index*limits.chunk >= bytes.length
    try { this.ws.send(JSON.stringify({type:'part',id,source,index,data,last})) }
    catch { return this.close() }
    if (last) this.queue.shift()
  }
  close() {
    clearInterval(this.timer)
    this.timer = null
    this.queue.length = 0
  }
}

export class Inbox {
  parts = []
  accept(m) {
    if (!idPattern.test(m.id) || typeof m.data!=='string' || m.data.length>limits.chunk*4/3 ||
      m.index!==this.parts.length || m.index>=limits.chunks) return
    const bytes = Uint8Array.from(atob(m.data),c=>c.charCodeAt(0))
    this.parts.push(bytes)
    if (!m.last) return
    const result = new Uint8Array(this.parts.reduce((n,p)=>n+p.length,0))
    let offset = 0
    for (const part of this.parts) { result.set(part,offset); offset+=part.length }
    this.parts = []
    return result
  }
}
