import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
import {Recent,read,save,ticket} from '../../../apps/server/src/runner/diagnostics/archive.mjs'
import {readHandler} from '../../../apps/server/src/runner/diagnostics/reader.mjs'
import {limits,VERSION} from '../../../packages/shared/src/runner/diagnostics/index.mjs'

const roomId='a'.repeat(32)
const create=()=>ticket({manual:true,round:1,incidentId:randomBytes(16).toString('hex'),role:'A',t:100},roomId)
function packet(info,source='clientA',changes={}) {
  const part={mark:info.mark,meta:{roomId,source,role:source.at(-1),round:1,logSchemaVersion:VERSION},
    rows:[{n:1,t:100,kind:'MARK'}],coverage:{},...changes}
  return {info,source,bytes:gzipSync(JSON.stringify(part))}
}
test('only manual incidents receive a random 16-character mixed code',()=>{
  assert.equal(ticket({manual:false},roomId),undefined)
  const codes=new Set()
  for (let i=0;i<1024;i++) {
    const {code}=create()
    assert.match(code,/^[A-Z0-9]{16}$/)
    assert.match(code,/[A-Z]/)
    assert.match(code,/[0-9]/)
    codes.add(code)
  }
  assert.equal(codes.size,1024)
})
test('retention follows mark order despite late fragments, duplicates and collisions',async()=>{
  const db=new Recent()
  const [a,b,c,d]=Array.from({length:4},create)
  for(const item of [b,a,d,c]) await save(db,packet(item))
  assert.equal(await save(db,packet(a,'clientB')),0)
  assert.equal(await read(db,a.code),null)
  assert.equal(await save(db,packet(b)),1)
  assert.equal(await save(db,packet(b,'clientB')),2)
  await assert.rejects(save(db,packet({...create(),code:c.code})),/Duplicate/)
  for (const item of [b,c,d]) {
    const file=JSON.parse(gunzipSync(await read(db,item.code)))
    assert.equal(file.incident.incidentId,item.mark.incidentId)
    assert.ok(file.missingData.some(e=>e.source==='server'))
  }
})
test('rejects corrupt, oversized, mismatched and non-telemetry payloads',async()=>{
  const db=new Recent(),info=create()
  for (const changes of [{note:'private'},{rows:[{kind:'ERROR',token:'sensitive'}]},
    {rows:[]},{mark:create().mark},{meta:{roomId:'wrong'}},{rows:[null]}]) {
    await assert.rejects(save(db,packet(info,'clientA',changes)))
  }
  await assert.rejects(save(db,{...packet(info),bytes:Buffer.from('invalid')}))
  await assert.rejects(save(db,{...packet(info),bytes:gzipSync(Buffer.alloc(limits.raw+1))}))
  await assert.rejects(save(db,packet({...info,code:'12345678'})))
  assert.equal(db.entries.size,0)
})
test('readable reports retain evidence without exposing session and room identifiers',async()=>{
  const db=new Recent(), info=create()
  info.mark.sessionId='b'.repeat(32)
  await save(db,packet(info))
  const file=JSON.parse(gunzipSync(await read(db,info.code)))
  assert.equal(file.incident.reportId,info.code)
  assert.equal(file.clientA.mark.incidentId,info.mark.incidentId)
  assert.equal(file.clientA.rows[0].kind,'MARK')
  assert.doesNotMatch(JSON.stringify(file),/roomId|sessionId/)
})

async function request(handler,header,remoteAddress='127.0.0.1') {
  const result={}
  await handler({socket:{remoteAddress},get:key=>key==='Authorization'?header:undefined},{
    set(k,v){result[k]=v;return this},type(){return this},
    sendStatus(status){result.status=status},end(data){result.status=200;result.data=data}
  })
  assert.equal(result['Cache-Control'],'private, no-store')
  return result
}

test('only the exact bearer code reads its report, legacy signatures cannot authorize',async()=>{
  const {code}=create(), seen=[]
  const handler=readHandler(id=>{seen.push(id);return id===code?'ok':null})
  for (const header of [undefined,'Bearer 12345678','Bearer '+code+'X','Bearer '+code.toLowerCase(),
    'Bearer '+'9'.repeat(16),'Bearer '+'X'.repeat(16),'Squeak 12345678.1234567890123.legacy']) {
    assert.equal((await request(handler,header)).status,403)
  }
  assert.equal(seen.length,0)
  assert.equal((await request(handler,'Bearer '+create().code)).status,404)
  for (let i=0;i<2;i++) assert.equal((await request(handler,'Bearer '+code)).data,'ok')
  assert.equal(seen.length,3)
})

test('bad reads count towards per-address and global limits, then the window resets',async()=>{
  let now=0, loads=0
  const handler=readHandler(()=>{loads++;return 'ok'},()=>now)
  const valid='Bearer '+create().code
  for (let i=0;i<15;i++) assert.equal((await request(handler,undefined)).status,403)
  now=15000
  const limited=await request(handler,valid)
  assert.equal(limited.status,429)
  assert.equal(limited['Retry-After'],'45')
  assert.equal(loads,0)
  for (let i=0;i<45;i++) assert.equal((await request(handler,valid,'peer'+i)).status,200)
  assert.equal((await request(handler,valid,'new')).status,429)
  assert.equal(loads,45)
  now=60000
  assert.equal((await request(handler,valid)).status,200)
})
