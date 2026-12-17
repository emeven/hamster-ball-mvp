import {guard,cleanNote,validReportCode} from '@hamster/shared/src/runner/diagnostics/index.mjs'
import {Observer} from './observe.mjs'

const $ = id=>document.getElementById(id)
const categories = ['其他','操作无响应','换道异常','跳跃异常','下蹲异常','碰撞异常','画面卡顿','网络延迟','双端不同步','镜头或视野异常']
const label = n=>'#'+String(n).padStart(3,'0')
const time = t=>String(Math.floor(t/60000)).padStart(2,'0')+':'+(t%60000/1000).toFixed(3).padStart(6,'0')
function toast(message,ms=2600) {
  $('diagToast').textContent=message
  $('diagToast').hidden=false
  clearTimeout(toast.timer)
  toast.timer=setTimeout(()=>$('diagToast').hidden=true,ms)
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
      row.dataset.localNumber=number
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
    const {reportId,uploaded}=item
    const local='本机 '+label(number)
    const current=validReportCode(reportId)
    const title=current?'问题码 #'+reportId+' · 已收 '+uploaded+'/3':reportId?'旧编号 · 仅本机导出':local
    const uploading=manual && !reportId && !item.unconfirmed && Date.now()-item.created<20000
    row.firstChild.textContent=[title,time(t),role,manual?'手动':'自动 '+clue,
      manual && !reportId?(uploading?'等待上传确认':'未确认上传'):'',
      '本机 '+sources.length+'/3',item.draft?'本端预存':'',sources.map(s=>s==='server'?'服':s.at(-1)).join('')].filter(Boolean).join(' · ')
    if (current && !row.querySelector('.copyReport')) {
      const copy=document.createElement('button')
      copy.className='copyReport'
      copy.textContent='复制问题码'
      copy.onclick=async ()=>{
        try {
          await navigator.clipboard.writeText(reportId)
          toast('问题码已复制，请仅发给可信人员')
        } catch { toast('问题码 #'+reportId,8000) }
      }
      row.append(copy)
    }
  }
  $('exportAll').disabled=!items.length
}
export function setup(view,graphics,hz) {
  const worker=new Worker(new URL('./worker.mjs',import.meta.url),{type:'module'})
  const log=guard(new Observer(worker,hz,graphics,view,toast))
  worker.onerror=()=>toast('诊断存储不可用，游戏可继续')
  worker.onmessage=({data:m})=>{
    if (m.type==='marked') log.capture(m.mark)
    if (m.type==='saved') toast(m.manual?'已记录，正在上传 · '+time(m.t):'自动记录 · 本机 '+label(m.number))
    if (m.type==='archived') toast((m.count===3?'已上传':'部分上传')+' · 问题码 #'+m.code+' · '+m.count+'/3',8000)
    if (m.type==='unconfirmed') toast('未收到服务器确认，已保留本机记录',5000)
    if (m.type==='list') list(worker,m.list)
    if (m.type==='failure') toast('部分诊断数据无法保存或共享')
    if (m.type==='download') download(m)
  }
  worker.postMessage({type:'list'})
  $('diagnostics').hidden=false
  $('mark').onclick=()=>log.mark()
  $('mark').hidden=false
  $('exportAll').onclick=()=>worker.postMessage({type:'download'})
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
  toast('诊断开启 · 与队友和服务器共享前 30 秒和后 5 秒的游戏记录，服务器保留最近 3 条手动上报')
  return log
}
