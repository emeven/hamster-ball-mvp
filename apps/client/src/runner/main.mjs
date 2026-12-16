import {lightView} from './view/light.mjs';
import {connect} from './net/index.mjs';
import {bind} from './input/index.mjs';
import {createState} from '@hamster/shared/src/runner/sim/index.mjs';
import {getFinish} from '@hamster/shared/src/runner/levels/index.mjs';
import {routes,validCode,makeCode} from '@hamster/shared/src/runner/protocol/index.mjs';
import {unlock,toggle,wheels,sound} from './audio.mjs';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const gap = params.get('gap')==='2.16' ? 2.16 : 2.70;
const idle = createState('full',gap);
let diagnostics, graphics, client, info, last = 0, refresh = 0, dirty = true, view;
const guide = {
  A:'左右滑动或按 ← → 换道',
  B:'上滑 ↑ 跳跃，下滑 ↓ 蹲下或快落'
};
const seatName = {A:'换道',B:'跳蹲'};
const fmt = n => Number.isFinite(n) ? Math.round(n)+' ms' : '—';
const recovery = document.createElement('div');
recovery.style.cssText = 'position:fixed;top:42%;width:100%;text-align:center;pointer-events:auto';
for (const [label,action] of [['重新连接',()=>client.reconnect()],['退出房间',()=>$('leave').click()]]) {
  const button = document.createElement('button');
  button.textContent = label;
  button.onclick = action;
  recovery.append(button);
}
recovery.hidden = true;
$('hud').append(recovery);
$('count').setAttribute('role','status');
function change(next) {
  info = next;
  dirty = true;
  const {phase,role,mode,code,players,ready,otherReady} = next;
  const live = ['countdown','running','paused'].includes(phase);
  const done = ['won','lost'].includes(phase);
  document.body.classList.toggle('playing',live);
  $('panel').hidden = live;
  $('hud').hidden = !live;
  $('home').hidden = true;
  $('room').hidden = live;
  $('notice').hidden = true;
  $('role').textContent = role+' · '+seatName[role];
  $('chapter').textContent = routes[mode]+'　/　'+(next.gap===2.16?'对照组':'双人联机');
  $('number').textContent = code;
  $('title').textContent = ({connecting:'正在连接…',error:'连接失败',won:'一起逃出来了！',
    lost:'差一点就逃掉了',waiting:players<2?'等好友加入':'搭档已到齐'})[phase];
  const state = done ? client.frame() : null;
  if (done) {
    const result = phase==='won'?'通关':state.reason==='caught'?'被购物车追上':'球体破裂';
    $('chapter').textContent = result+' · '+Math.floor(state.s)+' U · '+(state.t/1000).toFixed(2)+' 秒';
  }
  $('seats').textContent = role ? ['A','B'].map(r=>{
    const me = r===role;
    const status = !me && players<2 ? '待加入' : (me?ready:otherReady)?'已准备':'未准备';
    return r+'　'+seatName[r]+'　'+(me?'你　':'队友')+'　'+status;
  }).join('\n') : '';
  $('guide').textContent = next.message || guide[role] || '';
  $('ready').textContent = ready?'已准备，等队友':done?'原路再来一局':'准备出发';
  $('ready').disabled = ready || players<2 || !role;
  $('swap').disabled = players<2 || !role;
  $('copy').hidden = $('ready').hidden = $('swap').hidden = phase==='error';
  recovery.hidden = phase!=='paused' || !!next.plan;
  $('count').style.fontSize = phase==='countdown'?'':'clamp(16px,4vw,28px)';
  $('count').textContent = phase==='paused' ? '同步暂停 · '+(next.message?'正在重连':'等待队友') :
    phase==='running' && next.weak ? '弱网 · 正在同步' : '';
}
function join(code) {
  unlock();
  const options = {code,mode:$('route').value,gap};
  change({...options,phase:'connecting',players:0});
  client = connect({...options,diagnostics,onChange:change,onEvent:sound});
}
$('create').onclick = () => join(makeCode());
$('join').onsubmit = e => {e.preventDefault();join($('code').value)};
$('ready').onclick = () => {unlock();client.ready()};
$('swap').onclick = () => client.swap();
$('leave').onclick = () => {
  client.close();
  location.replace(location.pathname);
};
$('copy').onclick = async () => {
  const url = new URL(location.pathname,location.origin);
  url.searchParams.set('room',info.code);
  try {
    await navigator.clipboard.writeText(url.href);
    $('share').textContent = '已复制 ✓';
    setTimeout(()=>$('share').textContent='复制邀请',1800);
  } catch { window.prompt('复制邀请链接', url.href) }
};
$('sound').onclick = () => $('sound').textContent = toggle()?'声音 开':'声音 关';
$('net').onclick = () => $('stats').hidden = !$('stats').hidden;
function report() {
  return client && {...client.report(),graphics,viewport:[innerWidth,innerHeight],device:navigator.userAgent};
}
$('download').onclick = () => {
  if (!client) return;
  const link = document.createElement('a');
  const data = report();
  delete data.info.code;
  delete data.device;
  link.download = ['squeak',info.round,info.role].join('-')+'.json';
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),5000);
};
window.squeakReport = report;
function render(now) {
  const state = client?.frame() || idle;
  if (dirty || !$('hud').hidden) {
    const menu = $('hud').hidden;
    diagnostics?.render();
    view.render(menu ? idle : state, Math.min(.1,(now-last)/1000),
      menu ? $('panel').getBoundingClientRect() : null);
    client?.submitted();
    dirty = false;
  }
  last = now;
  if (!$('hud').hidden) {
    const fraction = Math.min(1,state.s/getFinish(state.mode));
    $('progress').style.width = fraction*100+'%';
    $('distance').textContent = Math.floor(fraction*100)+'%';
    $('life').textContent = '♥'.repeat(state.hp)+'♡'.repeat(5-state.hp);
    $('gap').value = state.gap/state.maxGap;
    if (info.phase==='countdown') $('count').textContent = Math.ceil(state.countdownMs/1000)||'跑！';
    if (info.phase==='paused' && info.plan) {
      const seconds = Math.ceil(state.resumeMs/1000);
      $('count').textContent = seconds>3?'同步暂停 · 准备恢复':seconds>0?'恢复倒计时 '+seconds:'等待同步恢复';
    }
    if (info.phase==='running') wheels(state);
  }
  if (now>=refresh) {
    refresh = now+250;
    const m = client?.metrics();
    $('net').textContent = m?'▂▅▇ '+fmt(m.rtt):graphics;
    $('download').hidden = !client;
    $('metrics').textContent = !m?'进入房间后显示双端指标':[
      graphics+' · '+info.role+' · '+info.code+' · 第 '+info.round+' 局',
      'RTT　'+fmt(m.rtt)+'　抖动 '+fmt(m.jitter),'权威等待 '+fmt(m.waitMs),
      '本地提交 P95 '+fmt(m.localP95),'队友显示 P95 '+fmt(m.peerP95),
      '权威确认 P95 '+fmt(m.ackP95),'拒收 '+m.rejected+'　长帧 '+m.longFrames,
      '车距 '+state.gap.toFixed(2)+' U　'+state.speed.toFixed(1)+' U/s'
    ].join('\n');
  }
  requestAnimationFrame(render);
}
try {
  const preference = params.get('view');
  let gl;
  if (preference !== 'light') {
    gl = $('game').getContext('webgl2',{
      antialias:true, powerPreference:'high-performance',
      failIfMajorPerformanceCaveat: preference !== '3d'
    });
  }
  if (gl) {
    const {createView} = await import('./view/index.mjs');
    view = createView($('game'));
    graphics = 'WebGL 2';
  } else {
    view = lightView($('game'));
    graphics = 'Canvas';
    $('net').textContent = '轻量版';
  }
  if (params.get('diag')!=='off') {
    try {
      const {setup} = await import('./diagnostics/index.mjs');
      diagnostics = setup(view,graphics,params.get('diag')==='60'?60:30);
    } catch { console.warn('诊断不可用'); }
  }
  bind($('game'),(...args)=>client?.send(...args),diagnostics);
  window.addEventListener('resize',()=>dirty=true);
  $('notice').hidden = true;
  $('create').disabled = $('enter').disabled = false;
  if (Object.hasOwn(routes,params.get('mode'))) $('route').value = params.get('mode');
  if (validCode(params.get('room'))) join(params.get('room'));
  requestAnimationFrame(render);
} catch (e) {
  $('notice').textContent = '请开启 WebGL 2 并刷新浏览器';
  console.error(e);
}
