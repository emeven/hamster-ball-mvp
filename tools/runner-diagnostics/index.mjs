import {readFile,writeFile} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import {parseArgs} from 'node:util'
import {pathToFileURL} from 'node:url'
import {getLayout} from '../../packages/shared/src/runner/levels/index.mjs'
import {createState,step} from '../../packages/shared/src/runner/sim/index.mjs'
import {DT,controls} from '../../packages/shared/src/runner/protocol/index.mjs'
import {BUILD,VERSION,sources} from '../../packages/shared/src/runner/diagnostics/index.mjs'
import {merge,report} from '../../packages/shared/src/runner/diagnostics/report.mjs'

export function validate(f) {
  if (f.schemaVersion!==VERSION || !f.incident?.incidentId) throw Error('缺少问题编号或不兼容的日志版本')
  for (const source of sources) {
    const p = f[source]
    if (!p) continue
    if (p.meta?.buildVersion!==BUILD || p.meta.protocolVersion!=='v3' || p.meta.logSchemaVersion!==VERSION ||
        p.mark?.incidentId!==f.incident.incidentId || p.meta.round!==f.incident.round ||
        p.meta.source!==source || !Array.isArray(p.rows)) throw Error('版本、来源或局次不符 '+source)
  }
}
export function replay(f) {
  validate(f)
  if (!f.server) throw Error('缺少服务器记录，不能用预测替代权威重放')
  const {mode,gap} = f.server.meta.configuration
  const layout = getLayout(mode,gap)
  if (f.server.meta.layoutDigest!==layout.digest) throw Error('关卡摘要不兼容')
  const steps = f.server.rows.filter(r=>r.kind==='STEP')
  if (steps.length<2) throw Error('缺少连续的权威检查点')
  const state = structuredClone(steps[0].state)
  const keys = Object.keys(createState(mode,gap))
  if (state.rewards) keys.push('rewards')
  for (const [i,s] of steps.entries()) {
    if (!Number.isInteger(s.tick) || s.state?.mode!==mode || !Array.isArray(s.state.contacts) ||
        keys.some(k=>s.state[k]==null) || s.state.maxGap!==gap ||
        (s.state.status==='running' && Math.abs(s.tick*DT-s.state.t)>1e-6))
      throw Error('不完整的权威状态 '+s.tick)
    if (!i) continue
    if (s.tick!==steps[i-1].tick+1 || !Array.isArray(s.inputs) || s.inputs.some(e=>
      !Number.isFinite(e.at) || !Number.isInteger(e.seq) || !controls[e.role]?.includes(e.action) ||
      e.at<state.t-1e-8 || e.at>s.tick*DT+1e-8)) throw Error('缺步或无效输入 '+s.tick)
    step(state,s.tick*DT-state.t,s.inputs)
    for (const field of keys) {
      if (JSON.stringify(state[field])!==JSON.stringify(s.state[field]))
        return {match:false,tick:s.tick,field,actual:state[field],recorded:s.state[field]}
    }
  }
  return {match:true,from:steps[0].tick,to:steps.at(-1).tick,verified:steps.length-1}
}
export function slice(f,from,to) {
  const parts = {}
  for (const name of sources) {
    const part = f[name]
    if (!part) continue
    const rows = part.rows.filter(r=>r.t>=from && r.t<=to)
    if (rows.length) parts[name]={...part,rows,coverage:{...part.coverage,reason:'slice',
      from:rows[0].t,to:rows.at(-1).t,preShort:true,postShort:true}}
  }
  return report(f.incident,parts)
}
async function run() {
  const {positionals:[path,command='summary'],values:o} = parseArgs({allowPositionals:true,
    options:Object.fromEntries(['seq','from','to','out','number','speed'].map(k=>[k,{type:'string'}]))})
  if (!path) throw Error('node tools/runner-diagnostics/index.mjs FILE [summary|timeline|network|diff|replay|slice] [--seq A2] [--from -1000 --to 1500 --out cut.json]')
  const raw = JSON.parse(await readFile(path,'utf8'))
  const items = Array.isArray(raw)?raw:[raw]
  const selected = items.filter(f=>!o.number || f.incident.number===Number(o.number))
  if (!selected.length || o.out && selected.length!==1) throw Error('请用 --number 选一条问题')
  for (const f of selected) {
    validate(f)
    // A shared report code is a credential. Keep it out of summaries and slices.
    delete f.incident.reportId
    const {incident,summary,missingData}=report(f.incident,f)
    if (command==='replay') {
      const result=replay(f)
      console.log(JSON.stringify(result))
      if (!result.match) process.exitCode=2
    } else if (command==='slice') {
      const from=incident.t+Number(o.from), to=incident.t+Number(o.to)
      if (!(from<to) || !o.out) throw Error('缺少有效的 --from=相对毫秒 --to=相对毫秒 --out FILE')
      await writeFile(o.out,JSON.stringify(slice(f,from,to)),{flag:'wx'})
    } else if (command==='diff') {
      console.log(summary.firstDivergence ?? (summary.comparisons?'已比较的同刻样本无分歧':'缺少同刻样本'))
    } else if (command==='timeline'||command==='network'||o.seq) {
      const matches=e=>[e.role+String(e.seq),String(e.seq)].includes(o.seq)
      const speed=Number(o.speed??0)
      if (!Number.isFinite(speed) || speed<0) throw Error('无效的播放速度')
      let count=0, epoch
      for (const r of merge(f)) {
        if (o.seq && !matches(r) && !r.inputs?.some(matches)) continue
        if (command==='network' && !['RX','TX','SNAP','ACK','PENDING','RECEIVE','CLOCK','PHASE','DISCONNECT','RECONNECT'].includes(r.kind)) continue
        if (command==='timeline' && !o.seq && ['FRAME','SNAP','STEP','COMPARE'].includes(r.kind)) continue
        if (command==='network' && speed) {
          epoch ??= performance.now()-r.t/speed
          const wait=epoch+r.t/speed-performance.now()
          if (wait>0) await delay(wait)
        }
        console.log(JSON.stringify(r))
        count++
      }
      if (!count) console.error('没有匹配的记录')
    } else if (command==='summary') console.log(JSON.stringify({incident,summary,missingData},null,2))
    else throw Error('未知命令')
  }
}
if (import.meta.url===pathToFileURL(process.argv[1]).href) run().catch(e=>{console.error(e.message);process.exitCode=1})
