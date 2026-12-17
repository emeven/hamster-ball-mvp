import {writeFile} from 'node:fs/promises'
import {text} from 'node:stream/consumers'
import {validReportCode} from '../../packages/shared/src/runner/diagnostics/index.mjs'
import {validate} from './index.mjs'

async function main() {
  const [arg,out]=process.argv.slice(2)
  const raw=(arg==='-'?await text(process.stdin):arg??'').trim().replace(/^#/,'')
  if (!/^[a-zA-Z0-9]{16}$/.test(raw) || !validReportCode(raw.toUpperCase()))
    throw Error('请提供 16 位字母数字混合问题码，旧 8 位编号仅支持本机导出')
  const code=raw.toUpperCase()
  const endpoint=new URL(process.env.SQUEAK_SERVER || 'https://squeak-out-s1.onrender.com')
  if (endpoint.protocol!=='https:' && !(endpoint.protocol==='http:' && ['127.0.0.1','localhost'].includes(endpoint.hostname)))
    throw Error('非本机连接必须使用 HTTPS')
  const response=await fetch(new URL('/v3/diagnostics/read',endpoint),{
    method:'POST',headers:{Authorization:'Bearer '+code},
    redirect:'error',signal:AbortSignal.timeout(60000)})
  if (response.status===403) throw Error('403 问题码格式无效或服务版本不匹配')
  if (response.status===404) throw Error('404 未找到该问题码，请核对输入。服务器仅保留最近 3 条，重启后清空')
  if (response.status===429) throw Error('429 查询过于频繁，请在 '+(Number(response.headers.get('retry-after'))||60)+' 秒后重试')
  if (!response.ok) throw Error('读取服务暂不可用 '+response.status)
  const file=await response.json()
  validate(file)
  if (file.incident.reportId!==code) throw Error('返回的问题码不匹配')
  if (out) await writeFile(out,JSON.stringify(file),{flag:'wx',mode:0o600})
  console.log(JSON.stringify({summary:file.summary,missingData:file.missingData},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
