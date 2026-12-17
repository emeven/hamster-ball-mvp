import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises'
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
// Synthetic credentials. No inherited secrets, repository keys or live URLs.
const code='A7K9M2PX4Q8N6R3B'
const file={schemaVersion:VERSION,incident:{incidentId:'a'.repeat(32),reportId:code},
  summary:{},missingData:[]}
const fetchReport=(server,args,env={})=>run(process.execPath,[cli,...args],{
  env:{SQUEAK_SERVER:server,...env}
})

async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'squeak-report-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const handler=readHandler(id=>id===code?gzipSync(JSON.stringify(file)):null)
  const server=createServer((req,res)=>{
    assert.equal(req.method,'POST')
    assert.equal(req.url,'/v3/diagnostics/read')
    assert.equal(req.headers.authorization,'Bearer '+code)
    handler({socket:req.socket,get:name=>req.headers[name.toLowerCase()]},{
      set(k,v){res.setHeader(k,v);return this},
      type(){return this},
      sendStatus(n){res.writeHead(n).end()},
      end(bytes){res.end(bytes)}
    })
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  return {url:'http://127.0.0.1:'+server.address().port,out:join(dir,'report.json')}
}

test('reject old credentials, six-digit rooms, malformed and unmixed codes before HTTP',async()=>{
  for (const arg of ['--init','--fingerprint','123456','12345678','A'.repeat(16),'1'.repeat(16),
    'A7K9M2PX4Q8N6R3!','ß7K9M2PX4Q8N6R3']) {
    await assert.rejects(fetchReport('http://127.0.0.1:1',[arg]),/16 位字母数字混合问题码/)
  }
  await assert.rejects(fetchReport('http://example.invalid',[code]),/HTTPS/)
})

test('no key needed, accept pasted codes and never print the bearer in summaries',async t=>{
  const {url,out}=await fixture(t)
  const plain=await fetchReport(url,[code,out])
  const pasted=await fetchReport(url,['#'+code.toLowerCase()],{
    SQUEAK_READER_PEM:'invalid-secret-marker',SQUEAK_READER_FILE:join(out,'missing')})
  assert.deepEqual(plain,pasted)
  assert.deepEqual(JSON.parse(plain.stdout),{summary:file.summary,missingData:[]})
  assert.equal(plain.stderr,'')
  assert.deepEqual(JSON.parse(await readFile(out,'utf8')),file)
  const summary=await run(process.execPath,[join(cli,'..','index.mjs'),out,'summary'])
  assert.ok(!summary.stdout.includes(code))
  if (process.platform!=='win32') assert.equal((await stat(out)).mode&0o777,0o600)
  await assert.rejects(fetchReport(url,[code,out]),/EEXIST/)
})

test('wrong report, throttling, redirect and missing report never write a file',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'squeak-code-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const out=join(dir,'private.json')
  let status
  const server=createServer((req,res)=>{
    res.writeHead(status,{'Retry-After':'23',Location:'/forbidden'})
    res.end(JSON.stringify({...file,incident:{...file.incident,reportId:'B1'.repeat(8)}}))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const url='http://127.0.0.1:'+server.address().port
  for (const [n,reason] of [[200,/问题码不匹配/],[404,/404 未找到/],[429,/23 秒/],[307,/fetch failed/]]) {
    status=n
    await assert.rejects(fetchReport(url,[code,out]),error=>{
      assert.match(error.stderr,reason)
      assert.ok(!error.stderr.includes(code))
      return true
    })
  }
  await assert.rejects(stat(out),{code:'ENOENT'})
})
