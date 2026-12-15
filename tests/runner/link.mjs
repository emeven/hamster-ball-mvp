import net from 'node:net'
import {once} from 'node:events'
import {pathToFileURL} from 'node:url'

// Preserve TCP ordering (including ping/pong) while varying one-way delay.
export async function link(port,rtt,share,flip=false) {
  const sockets = new Set()
  let switched = false
  const proxy = net.createServer(client=>{
    const upstream = net.connect(port,'127.0.0.1')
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
        queue.push({bytes,due:performance.now()+ms})
        if (queue.length===1) setTimeout(flush,ms)
      })
    }
  })
  proxy.listen(0,'127.0.0.1')
  await once(proxy,'listening')
  return {
    url:'ws://127.0.0.1:'+proxy.address().port+'/v3/ws',
    flip:()=>{ switched=true },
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
