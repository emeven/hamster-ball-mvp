import {createHash,createPrivateKey,createPublicKey,generateKeyPairSync,randomBytes,sign} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {validate} from './index.mjs'

async function readerKey(init) {
  // A configured secret takes precedence, even if empty or malformed.
  // Never persist its contents or fall back to another operator's identity.
  const secret=process.env.SQUEAK_READER_PEM
  const keyFile=process.env.SQUEAK_READER_FILE ?? new URL('../../../.squeak-reader.pem',import.meta.url)
  if (init) {
    if (secret!==undefined) throw Error('已设置 SQUEAK_READER_PEM，不能执行 --init')
    const {privateKey}=generateKeyPairSync('ed25519')
    try {
      await writeFile(keyFile,privateKey.export({format:'pem',type:'pkcs8'}),{flag:'wx',mode:0o600})
    } catch (error) {
      throw Error(error.code==='EEXIST'?'读取密钥文件已存在，拒绝覆盖':'无法创建读取密钥文件')
    }
    return privateKey
  }
  let pem
  if (secret!==undefined) {
    pem=secret.replace(/\\r\\n|\\n/g,'\n').trim()
  } else {
    try {
      pem=await readFile(keyFile)
    } catch {
      throw Error('无法读取私钥文件，请检查 SQUEAK_READER_FILE 或配置 SQUEAK_READER_PEM')
    }
  }
  try {
    const key=createPrivateKey(pem)
    if (key.asymmetricKeyType==='ed25519') return key
  } catch { /* Do not include key data or crypto library errors in CLI output. */ }
  throw Error((secret!==undefined?'SQUEAK_READER_PEM':'读取密钥文件')+' 无效，请提供 Ed25519 PEM 私钥')
}

async function main() {
  const [arg,out]=process.argv.slice(2)
  const fingerprint=arg==='--init' || arg==='--fingerprint'
  const code=arg?.replace(/^#/,'')
  if (!fingerprint && !/^[0-9]{8}$/.test(code)) throw Error('请提供 8 位服务器编号')
  const key=await readerKey(arg==='--init')
  const der=createPublicKey(key).export({format:'der',type:'spki'})
  if (fingerprint) {
    console.log(createHash('sha256').update(der).digest('hex'))
    return
  }
  const endpoint=new URL(process.env.SQUEAK_SERVER || 'https://squeak-out-s1.onrender.com')
  if (endpoint.protocol!=='https:' && !['127.0.0.1','localhost'].includes(endpoint.hostname))
    throw Error('非本机连接必须使用 HTTPS')
  const request=[code,Date.now(),randomBytes(16).toString('hex'),der.toString('base64url')].join('.')
  const signature=sign(null,Buffer.from(request),key).toString('base64url')
  const response=await fetch(new URL('/v3/diagnostics/read',endpoint),{
    method:'POST',headers:{Authorization:'Squeak '+request+'.'+signature},
    redirect:'error',signal:AbortSignal.timeout(60000)})
  if (response.status===403) throw Error('403 读取签名未获授权，请检查读取密钥与时钟')
  if (response.status===404) throw Error('404 未找到该编号，可能已被最近 3 条记录替换或缓存已清空')
  if (!response.ok) throw Error('读取服务暂不可用 '+response.status)
  const file=await response.json()
  validate(file)
  if (file.incident.reportId!==code) throw Error('返回的编号不匹配')
  if (out) await writeFile(out,JSON.stringify(file),{flag:'wx',mode:0o600})
  console.log(JSON.stringify({reportId:code,summary:file.summary,missingData:file.missingData},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
