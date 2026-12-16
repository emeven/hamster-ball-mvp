import net from 'node:net'
import {once} from 'node:events'
import {pathToFileURL} from 'node:url'

// Preserve TCP ordering (including ping/pong) while varying one-way delay.
export async function link(port,rtt,share,flip=false) {
  const sockets = new Set()
  let switched = false, primary, heldUntil = 0
  const proxy = net.createServer(client=>{
    const upstream = net.connect(port,'127.0.0.1')
    primary ??= upstream
    for (const [src,dst] of [[client,upstream],[upstream,client]]) {
      let index = 0
      const queue = []
      function flush() {
        while (queue.length && queue[0].due<=performance.now()) {
          const {bytes} = queue.shift()
          if (!dst.destroyed) dst.write(bytes)
        }
        if (queue.length) setTimeout(flush,Math.max(0,queue[0].due-performance.now()))
      }
      sockets.add(src)
      src.setNoDelay(true)
      src.on('error',()=>src.destroy())
      src.on('close',()=>dst.destroy())
      src.on('data',bytes=>{
        const up = switched ? 1-share : share
        const jitter = [0,-2,1,0,-1,2][index++%6]
        const ms = (flip && !switched ? .86 : 1)*rtt*(src===client ? up : 1-up)+jitter
        const due = performance.now()+ms
        queue.push({bytes,due:src===primary ? Math.max(due,heldUntil) : due})
        if (queue.length===1) setTimeout(flush,ms)
      })
    }
  })
  proxy.listen(0,'127.0.0.1')
  await once(proxy,'listening')
  return {
    url:'ws://127.0.0.1:'+proxy.address().port+'/v3/ws',
    flip:()=>{ switched=true },
    // Simulate head-of-line blocking on the first connection only.
    holdDownlink(ms) { heldUntil=performance.now()+ms },
    close() {
      for (const sock of sockets) sock.destroy()
      proxy.close()
    }
  }
}

// Standalone proxy for Playwright. Closing stdin tears down the link.
if (import.meta.url===pathToFileURL(process.argv[1]).href) {
  const proxy = await link(...process.argv.slice(2).map(Number))
  console.log(proxy.url)
  process.stdin.on('data',()=>proxy.flip()).on('end',()=>proxy.close())
}
