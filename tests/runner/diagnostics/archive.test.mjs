import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto'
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
test('only manual incidents receive an eight-digit server ticket',()=>{
  assert.equal(ticket({manual:false},roomId),undefined)
  assert.match(create().code,/^[1-9]\d{7}$/)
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
  assert.equal(db.entries.size,0)
})
test('requires a fresh signed read for the exact code and refuses replay',async()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ed25519')
  const der=publicKey.export({format:'der',type:'spki'})
  const handler=readHandler(createHash('sha256').update(der).digest('hex'),code=>code==='12345678'?Buffer.from('ok'):null)
  function auth(code,stamp=Date.now()) {
    const data=[code,stamp,randomBytes(16).toString('hex'),der.toString('base64url')].join('.')
    return 'Squeak '+data+'.'+sign(null,Buffer.from(data),privateKey).toString('base64url')
  }
  async function call(header,fn=handler) {
    let status
    await fn({get:()=>header},{set(){return this},type(){return this},sendStatus(n){status=n},end(){status=200}})
    return status
  }
  const request=auth('12345678')
  assert.equal(await call(undefined),403)
  assert.equal(await call(request,readHandler(null)),403)
  assert.equal(await call(request.replace('12345678','88888888')),403)
  assert.equal(await call(auth('12345678',Date.now()-120000)),403)
  assert.equal(await call(request),200)
  assert.equal(await call(request),403)
  assert.equal(await call(auth('88888888')),404)
})
