import {guard,cleanNote} from '@hamster/shared/src/runner/diagnostics/index.mjs'
import {Observer} from './observe.mjs'

const $ = id=>document.getElementById(id)
const categories = ['其他','操作无响应','换道异常','跳跃异常','下蹲异常','碰撞异常','画面卡顿','网络延迟','双端不同步','镜头或视野异常']
const label = n=>'#'+String(n).padStart(3,'0')
const time = t=>String(Math.floor(t/60000)).padStart(2,'0')+':'+(t%60000/1000).toFixed(3).padStart(6,'0')
function toast(message) {
  $('diagToast').textContent=message
  $('diagToast').hidden=false
  clearTimeout(toast.timer)
  toast.timer=setTimeout(()=>$('diagToast').hidden=true,2600)
}
function download({blob,name}) {
  const link = document.createElement('a')
  link.href=URL.createObjectURL(blob)
  link.download=name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
function list(worker,items) {
  const root = $('incidents')
  for (const node of [...root.children]) {
    if (!items.some(i=>i.incidentId===node.id)) node.remove()
  }
  for (const item of items.slice().reverse()) {
    const {incidentId:id,number,role,t,manual,clue,sources,category,note}=item
    let row = $(id)
    if (!row) {
      row=document.createElement('div')
      row.id=id
      const heading = document.createElement('div')
      const select = document.createElement('select')
      select.setAttribute('aria-label','问题类型')
      for (const name of categories) select.add(new Option(name,name))
      select.value=category
      const input=document.createElement('input')
      input.placeholder='可选备注，勿填个人信息'
      input.maxLength=160
      input.value=note
      input.onchange=select.onchange=()=>{
        const safe=cleanNote(input.value)
        if (input.value!==safe) toast('已移除疑似敏感信息')
        input.value=safe
        worker.postMessage({type:'edit',id,category:select.value,note:safe})
      }
      row.append(heading,select,input)
      for (const [type,text] of [['download','导出'],['delete','删除']]) {
        const button=document.createElement('button')
        button.textContent=text
        button.onclick=()=>worker.postMessage({type,id})
        row.append(button)
      }
      root.prepend(row)
    }
    row.firstChild.textContent=[label(number),time(t),role,manual?'手动':'自动 '+clue,
      sources.length+'/3',item.draft?'本端预存':'',sources.map(s=>s==='server'?'服':s.at(-1)).join('')].filter(Boolean).join(' · ')
  }
  $('exportAll').disabled=!items.length
}
export function setup(view,graphics,hz) {
  const worker=new Worker(new URL('./worker.mjs',import.meta.url),{type:'module'})
  const log=guard(new Observer(worker,hz,graphics,view,toast))
  worker.onerror=()=>toast('诊断存储不可用，游戏可继续')
  worker.onmessage=({data:m})=>{
    if (m.type==='marked') log.capture(m.mark)
    if (m.type==='saved') toast('已记录问题 '+label(m.number)+' · '+time(m.t))
    if (m.type==='list') list(worker,m.list)
    if (m.type==='failure') toast('部分诊断数据无法保存或共享')
    if (m.type==='download') download(m)
  }
  worker.postMessage({type:'list'})
  $('diagnostics').hidden=false
  $('mark').onclick=()=>log.mark()
  $('exportAll').onclick=()=>worker.postMessage({type:'download'})
  window.addEventListener('keydown',e=>{
    if (e.key==='F8' && !e.repeat) { e.preventDefault(); log.mark() }
  })
  window.addEventListener('pagehide',()=>log.stop('pagehide'))
  window.addEventListener('resize',()=>log.visibility())
  document.addEventListener('visibilitychange',()=>log.visibility())
  window.addEventListener('error',e=>log.error(e.target===window?'javascript':'resource'),true)
  window.addEventListener('unhandledrejection',()=>log.error('unhandledrejection'))
  $('game').addEventListener('webglcontextlost',()=>log.error('webglcontextlost'))
  if (globalThis.PerformanceObserver?.supportedEntryTypes.includes('longtask')) {
    new PerformanceObserver(entries=>{
      for (const e of entries.getEntries()) log.add('LONG_TASK',{startTime:e.startTime,duration:e.duration})
    }).observe({type:'longtask'})
  }
  toast('诊断开启 · 标记后与队友、服务器共享本局前 30 秒和后 5 秒的操作、网络和画面参数')
  return log
}
