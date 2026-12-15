import {createHash,randomBytes,sign,generateKeyPairSync,createPublicKey} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {validate} from './index.mjs'

// Private key stays in the operator's workspace, outside the checkout.
const keyFile=process.env.SQUEAK_READER_FILE || new URL('../../../.squeak-reader.pem',import.meta.url)
const endpoint=new URL(process.env.SQUEAK_SERVER || 'https://squeak-out-s1.onrender.com')
if (endpoint.protocol!=='https:' && !['127.0.0.1','localhost'].includes(endpoint.hostname))
  throw Error('非本机连接必须使用 HTTPS')

async function main() {
  const [arg,out]=process.argv.slice(2)
  if (arg==='--init') {
    const {privateKey}=generateKeyPairSync('ed25519')
    await writeFile(keyFile,privateKey.export({format:'pem',type:'pkcs8'}),{flag:'wx',mode:0o600})
  }
  const key=await readFile(keyFile)
  const der=createPublicKey(key).export({format:'der',type:'spki'})
  if (arg==='--init' || arg==='--fingerprint') {
    console.log(createHash('sha256').update(der).digest('hex'))
    return
  }
  const code=arg?.replace(/^#/,'')
  if (!/^[0-9]{8}$/.test(code)) throw Error('请提供 8 位服务器编号')
  const request=[code,Date.now(),randomBytes(16).toString('hex'),der.toString('base64url')].join('.')
  const signature=sign(null,Buffer.from(request),key).toString('base64url')
  const response=await fetch(new URL('/v3/diagnostics/read',endpoint),{
    method:'POST',headers:{Authorization:'Squeak '+request+'.'+signature},
    redirect:'error',signal:AbortSignal.timeout(60000)})
  if (response.status===403) throw Error('读取签名未获授权，请检查本地读取密钥与时钟')
  if (response.status===404) throw Error('未找到该编号，可能已被最近 3 条记录替换或缓存已清空')
  if (!response.ok) throw Error('读取服务暂不可用 '+response.status)
  const file=await response.json()
  validate(file)
  if (file.incident.reportId!==code) throw Error('返回的编号不匹配')
  if (out) await writeFile(out,JSON.stringify(file),{flag:'wx',mode:0o600})
  console.log(JSON.stringify({reportId:code,summary:file.summary,missingData:file.missingData},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
