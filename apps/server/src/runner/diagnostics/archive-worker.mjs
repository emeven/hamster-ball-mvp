import {parentPort} from 'node:worker_threads'
import {Recent,read,save} from './archive.mjs'

const store = new Recent()
parentPort.on('message',async ({id,operation,payload})=>{
  try {
    const result=operation==='get'?await read(store,payload):await save(store,payload)
    parentPort.postMessage({id,result})
  } catch {
    // Don't forward exception text or connection strings to the game process.
    parentPort.postMessage({id,failed:true})
  }
})
