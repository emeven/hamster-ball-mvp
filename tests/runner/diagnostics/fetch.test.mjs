import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {generateKeyPairSync} from 'node:crypto'
import {mkdtemp,readFile,readdir,rm,stat} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {gzipSync} from 'node:zlib'
import {readHandler} from '../../../apps/server/src/runner/diagnostics/reader.mjs'
import {VERSION} from '../../../packages/shared/src/runner/diagnostics/index.mjs'

const run=promisify(execFile)
const cli=fileURLToPath(new URL('../../../tools/runner-diagnostics/fetch.mjs',import.meta.url))
const pem=type=>generateKeyPairSync(type).privateKey.export({format:'pem',type:'pkcs8'})

async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'squeak-reader-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const path=join(dir,'key.pem')
  // Never inherit real operator credentials or contact the deployed service.
  const env={SQUEAK_READER_FILE:path,SQUEAK_SERVER:'http://127.0.0.1:1'}
  const call=(args,vars={})=>run(process.execPath,[cli,...args],{env:{...env,...vars}})
  return {dir,path,env,call}
}

test('file init stays exclusive and PEM overrides a different file without touching it',async t=>{
  const {dir,path,call}=await fixture(t)
  const first=await call(['--init'])
  const original=await readFile(path,'utf8')
  assert.match(first.stdout,/^[a-f0-9]{64}\n$/)
  if (process.platform!=='win32') assert.equal((await stat(path)).mode&0o777,0o600)
  await assert.rejects(call(['--init']),/拒绝覆盖/)
  const alternate=pem('ed25519')
  const second=await call(['--fingerprint'],{SQUEAK_READER_PEM:alternate})
  assert.notEqual(second.stdout,first.stdout)
  for (const newline of ['\r\n','\\n','\\r\\n']) {
    const result=await call(['--fingerprint'],{SQUEAK_READER_PEM:alternate.replaceAll('\n',newline)})
    assert.deepEqual(result,second)
  }
  assert.deepEqual(await call(['--fingerprint']),first)
  assert.ok(await readFile(path,'utf8')===original)
  assert.deepEqual(await readdir(dir),['key.pem'])
})

test('bad secrets never fall through to files, print key material, or initialize a file',async t=>{
  const {dir,call}=await fixture(t)
  await assert.rejects(call(['--fingerprint']),/SQUEAK_READER_FILE/)
  await assert.rejects(call(['--init'],{SQUEAK_READER_PEM:pem('ed25519')}),/不能执行/)
  assert.deepEqual(await readdir(dir),[])
  await call(['--init'])
  for (const secret of ['', 'invalid-secret-marker',pem('x25519')]) {
    await assert.rejects(call(['--fingerprint'],{SQUEAK_READER_PEM:secret}),error=>{
      assert.equal(error.stdout,'')
      assert.equal(error.stderr,'SQUEAK_READER_PEM 无效，请提供 Ed25519 PEM 私钥\n')
      return true
    })
  }
  await assert.rejects(call(['123456']),/8 位服务器编号/)
})

test('both sources sign the same ticket, keep 403 distinct from 404 and refuse overwrite',async t=>{
  const {dir,path,env,call}=await fixture(t)
  const {stdout}=await call(['--init'])
  const code='12345678'
  const file={schemaVersion:VERSION,incident:{incidentId:'a'.repeat(32),reportId:code},
    summary:{},missingData:[]}
  const handler=readHandler(stdout.trim(),id=>id===code?gzipSync(JSON.stringify(file)):null)
  const server=createServer((req,res)=>{
    assert.equal(req.method,'POST')
    assert.equal(req.url,'/v3/diagnostics/read')
    handler({get:()=>req.headers.authorization},{
      set(k,v){res.setHeader(k,v);return this},
      type(){return this},
      sendStatus(n){res.writeHead(n).end()},
      end(bytes){res.end(bytes)}
    })
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  env.SQUEAK_SERVER='http://127.0.0.1:'+server.address().port
  const secret={SQUEAK_READER_PEM:await readFile(path,'utf8'),SQUEAK_READER_FILE:join(dir,'absent')}
  const out=join(dir,'report.json')
  const viaPem=await call(['#'+code,out],secret)
  assert.deepEqual(viaPem,await call([code]))
  assert.deepEqual(JSON.parse(viaPem.stdout),{reportId:code,summary:{},missingData:[]})
  assert.deepEqual(JSON.parse(await readFile(out,'utf8')),file)
  if (process.platform!=='win32') assert.equal((await stat(out)).mode&0o777,0o600)
  await assert.rejects(call([code,out],secret),/EEXIST/)
  await assert.rejects(call(['11111111'],secret),/404 未找到/)
  await assert.rejects(call([code],{SQUEAK_READER_PEM:pem('ed25519')}),/403 读取签名/)
})
