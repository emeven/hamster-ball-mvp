import {createFeedback} from './feedback.mjs';
import {resetHUD,rewardHUD} from './reward-hud.mjs';
import {protection} from './protection.mjs';
import {localGame} from './local.mjs';
import {lightView} from './view/light.mjs';
import {connect} from './net/index.mjs';
import {bind} from './input/index.mjs';
import {createRun} from '@hamster/shared/src/runner/sim/index.mjs';
import {getFinish} from '@hamster/shared/src/runner/levels/index.mjs';
import {routes,validCode,makeCode} from '@hamster/shared/src/runner/protocol/index.mjs';
import {unlock,toggle,mix,silence,finish} from './audio.mjs';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const gap = params.get('gap')==='2.16' ? 2.16 : 2.70;
const idle = createRun('full',gap);
let diagnostics, graphics, client, info, last = 0, refresh = 0, dirty = true, view;
const guide = {
  A:'左右滑动或按 ← → 换道',
  B:'上滑 ↑ 跳跃，下滑 ↓ 蹲下或快落'
};
const seatName = {A:'换道',B:'跳蹲'};
const fmt = n => Number.isFinite(n) ? Math.round(n)+' ms' : '—';
const recovery = protection($('hud'),$('count'),()=>client.reconnect(),()=>$('leave').click());
$('count').setAttribute('role','status');
const fx=createFeedback();
let leaving=false, wonAt;
function confirmed(e) {
  if(!leaving && info?.phase==='running' && !document.hidden) fx.confirm(e);
}
function freeze() {
  fx.pause();
  silence();
}
function reset() {
  fx.reset();
  resetHUD();
  silence();
}
window.addEventListener('pagehide',freeze);
document.addEventListener('visibilitychange',()=>{if(document.hidden) freeze();});
for(const event of ['click','touchend','keydown']) {
  window.addEventListener(event,unlock,{capture:true,passive:true});
}
let loading = true;
function updateStart() {
  const waiting = loading && (info?.mode ?? $('route').value)==='full';
  $('solo').disabled = $('duo').disabled = waiting;
  $('solo').textContent = waiting?'场景加载中…':'单人试跑';
  if (!info) return;
  const {phase,ready,players,role,local} = info;
  const done = phase==='won' || phase==='lost';
  $('ready').textContent = ready?'取消准备':waiting?'场景加载中…':done?'原路再来一局':'准备出发';
  $('ready').disabled = (waiting && !ready) || (!local && (players<2 || !role));
}
function sceneStatus() {
  if (graphics==='Canvas') return '轻量版';
  if ((info?.mode ?? $('route').value)!=='full') return '';
  if (loading) return '加载中';
  const {level,cast} = $('game').dataset;
  return level==='r3' && cast==='2'?'':'简化版';
}
const exitPrompt = $('exitPrompt');
let peerNoticeTimer;
function updateExit(next,screen) {
  const canExit = !next.local && ['countdown','running'].includes(next.phase);
  $('exitRun').hidden = !canExit;
  if (!canExit && exitPrompt.open) exitPrompt.close();
  if (screen!=='waiting') $('peerLeft').hidden = true;
  if (screen==='waiting' && next.peerLeft) {
    $('stats').hidden = true;
    $('peerLeft').hidden = false;
    clearTimeout(peerNoticeTimer);
    peerNoticeTimer = setTimeout(()=>$('peerLeft').hidden=true,2500);
  }
}
function change(next) {
  if(next.phase!==info?.phase || next.round!==info?.round) {
    if(next.phase==='paused') freeze();
    else if(next.phase!=='running') {
      const done=next.phase==='won'||next.phase==='lost';
      if(next.phase==='won') wonAt=performance.now();
      const terminal=done?fx.frame(client.authority?.() ?? client.frame()).sounds:[];
      reset();
      if(!leaving && done) finish(next.phase,terminal);
    }
  }
  $('hud').classList.toggle('weak',!!next.weak);
  if (info?.phase==='countdown' && next.phase==='running') {
    $('go').getAnimations().forEach(a=>a.cancel());
    $('go').animate([{opacity:1,scale:'.7'},{opacity:1,scale:'1.1',offset:.3},{opacity:0,scale:'1.2'}],520);
  }
  info = next;
  dirty = true;
  const {phase,role,mode,code,players,ready,otherReady} = next;
  const screen = phase==='waiting' ? (players<2?'waiting':'ready') : phase;
  document.body.dataset.screen = screen;
  updateExit(next,screen);
  $('routes').hidden = true;
  $('join').hidden = true;
  $('invite').hidden = screen!=='waiting';
  $('receipt').hidden = screen==='ready';
  $('seats').hidden = screen!=='ready';
  $('guide').hidden = screen==='waiting';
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
  $('number').textContent = code?.slice(0,3) ?? '';
  const suffix=document.createElement('span');
  suffix.textContent=code?.slice(3) ?? '';
  $('number').append(suffix);
  $('title').textContent = ({connecting:'正在连接…',error:'连接失败',won:'一起逃出来了！',
    lost:'差一点就逃掉了',waiting:players<2?'等好友加入':'搭档已到齐'})[phase];
  const state = done ? client.frame() : null;
  if (done) {
    const result = phase==='won'?'通关':state.reason==='caught'?'被购物车追上':'球体破裂';
    if(state.rewards) $('guide').textContent=state.rewards.score+' 分 · 瓜子 '+state.rewards.seeds+' · 爆发 '+state.rewards.bursts+' 次';
    $('chapter').textContent = result+' · '+Math.floor(state.s)+' U · '+(state.t/1000).toFixed(2)+' 秒';
  }
  if (screen==='waiting') {
    $('chapter').textContent = routes[mode]+'　1/2';
    $('title').textContent = '等待好友加入…';
  }
  if (screen==='ready') {
    [...$('seats').children].forEach((el,i)=>{
      const me = role===['A','B'][i], ok = me?ready:otherReady;
      el.classList.toggle('ok',ok);
      const label=document.createElement('b');
      label.textContent=(me?'你':'队友')+' · '+(ok?'已准备':'未准备');
      el.replaceChildren(label);
      const hint = document.createElement('small');
      hint.textContent = i?'↑ 跳跃　↓ 蹲 / 快落':'← → 换道';
      hint.dataset.touch = i?'上滑跳跃 · 下滑蹲 / 快落':'左右滑动换道';
      el.append(hint);
    });
  }
  $('mark').hidden = !!next.local || !diagnostics;
  updateStart();
  $('ready').classList.toggle('cancel',!!ready);
  $('swap').disabled = !!(ready || otherReady || players<2 || !role);
  $('swap').textContent = '交换角色';
  if (ready || otherReady) {
    const reason=document.createElement('small');
    reason.textContent='角色已锁定';
    $('swap').append(reason);
  }
  $('swap').hidden = !!next.local;
  $('ready').parentElement.hidden = !done && screen!=='ready';
  $('leave').textContent = next.local?'返回首页':'退出房间';
  $('role').textContent = next.local?next.label:role+' · '+seatName[role];
  if (next.local && !state?.rewards) $('guide').textContent = next.label;
  if (phase==='error') {
    $('room').hidden = true;
    $('join').hidden = false;
    $('joinError').textContent = next.message;
    $('code').value = code;
    paintCode();
  }
  recovery.update(next);
  $('count').style.fontSize = phase==='countdown'?'':'clamp(16px,4vw,28px)';
  if (screen==='waiting') $('receipt').append($('leave'));
  else $('room').append($('leave'));
  $('net').classList.toggle('poor',!!next.weak);

}
function join(code,intent='join') {
  $('stats').hidden=true;
  $('joinError').textContent='';
  client?.close();
  const options = {code,intent,mode:$('route').value,gap};
  change({...options,phase:'connecting',players:0});
  client = connect({...options,diagnostics,onChange:change,onEvent:confirmed});
}
$('create').onclick = () => join(makeCode(),'create');
$('openJoin').onclick = () => {
  document.body.dataset.screen='join';
  $('home').hidden=true;
  $('join').hidden=false;
  $('code').focus();
};
$('back').onclick = () => location.replace(location.pathname);
function fitJoinForm(){
  const viewport=window.visualViewport;
  if (!viewport) return;
  const inset=Math.max(0,innerHeight-viewport.height-viewport.offsetTop);
  $('join').style.setProperty('--keyboard',inset+'px');
}
window.visualViewport?.addEventListener('resize',fitJoinForm);
function paintCode(){
  const value=$('code').value;
  document.querySelectorAll('.digits span').forEach((box,i)=>box.textContent=value[i]??'');
  $('enter').disabled = !validCode(value);
}
$('code').oninput = () => {
  $('joinError').textContent='';
  $('code').value = $('code').value.replace(/[^0-9]/g,'');
  paintCode();
};
for (const id of ['solo','duo']) $(id).onclick=()=>{
  $('stats').hidden=true;
  client = localGame(id,$('route').value,gap,change,confirmed);
  client.ready();
};
$('join').onsubmit = e => {e.preventDefault();join($('code').value)};
$('ready').onclick = () => {info.ready?client.cancelReady():client.ready()};
$('swap').onclick = () => client.swap();
$('exitRun').onclick = () => {
  $('stats').hidden = true;
  exitPrompt.showModal();
};
$('stay').onclick = () => exitPrompt.close();
$('confirmExit').onclick = () => {
  if (!exitPrompt.open || $('exitRun').hidden) return;
  exitPrompt.close();
  $('leave').click();
};
exitPrompt.onkeydown = e => {
  if (e.repeat && ['Enter',' '].includes(e.key)) e.preventDefault();
};
$('leave').onclick = async () => {
  if ($('leave').disabled) return;
  $('leave').disabled=$('exitRun').disabled=true;
  leaving=true;
  reset();
  await client.close();
  location.replace(location.pathname);
};
$('copy').onclick = async () => {
  const url = new URL(location.pathname,location.origin);
  url.searchParams.set('roomId',info.code);
  try {
    await navigator.clipboard.writeText(url.href);
    $('share').textContent = '已复制 ✓';
    setTimeout(()=>$('share').textContent='复制邀请链接',1800);
  } catch { window.prompt('复制邀请链接', url.href) }
};
$('sound').onclick = () => {
  const on=toggle();
  $('sound').setAttribute('aria-pressed',String(on));
  $('sound').classList.toggle('muted',!on);
  $('sound').textContent=on?'声音 开':'声音 关';
};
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
  const actual=client?.authority?.() ?? state;
  const running=info?.phase==='running' && !leaving && !document.hidden;
  const won=info?.phase==='won' && $('game').dataset.mall==='a3e';
  const victory=won && now-wonAt<1320;
  const feedback=won?{victory:Math.max(0,now-wonAt)}:
    $('hud').hidden?null:fx.frame(actual,info.phase==='paused');
  if(running) mix(actual,feedback);
  if (dirty || victory || !$('hud').hidden) {
    const menu = $('hud').hidden;
    diagnostics?.render();
    if(dirty) document.body.classList.toggle('mall-win',won);
    view.render(menu && !won ? idle : state, Math.min(.1,(now-last)/1000),
      menu ? $('panel').getBoundingClientRect() : null,won,feedback);
    client?.submitted();
    dirty = false;
  }
  last = now;
  if (!$('hud').hidden) {
    const fraction = Math.min(1,state.s/getFinish(state.mode));
    $('progress').style.width = fraction*100+'%';
    const percent=Math.floor(fraction*100)+'%';
    if($('distance').textContent!==percent) $('distance').textContent=percent;
    rewardHUD(actual,feedback);
    if (info.phase==='countdown') $('count').textContent = Math.ceil(state.countdownMs/1000)||'出发！';
    if (info.phase==='paused' && info.plan) {
      const seconds = Math.ceil(state.resumeMs/1000);
      $('count').textContent = seconds>3?'同步暂停 · 准备恢复':seconds>0?'恢复倒计时 '+seconds:'等待同步恢复';
    }
  }
  if (now>=refresh) {
    refresh = now+250;
    recovery.tick();
    const m = client?.metrics();
    const status = sceneStatus();
    $('net').textContent = m?[status,fmt(m.rtt)].filter(Boolean).join(' · '):status||'性能';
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
  let gl, lowPower = false;
  if (preference !== 'light') {
    gl = $('game').getContext('webgl2',{
      antialias:true, powerPreference:'high-performance',
      failIfMajorPerformanceCaveat: preference !== '3d'
    });
    // Some browsers reject the performance request even though WebGL 2
    // works without multisampling. Keep the same scene on room invites.
    if (!gl) {
      lowPower = true;
      gl = $('game').getContext('webgl2',{antialias:false,powerPreference:'default',
        failIfMajorPerformanceCaveat:false});
    }
  }
  if (gl) {
    const {createView} = await import('./view/index.mjs');
    view = createView($('game'),()=>dirty=true,{context:gl,lowPower});
    graphics = 'WebGL 2';
  } else {
    view = lightView($('game'));
    graphics = 'Canvas';
  }
  if (params.get('diag')!=='off') {
    try {
      const {setup} = await import('./diagnostics/index.mjs');
      diagnostics = setup(view,graphics,params.get('diag')==='60'?60:30);
    } catch { console.warn('诊断不可用'); }
  }
  bind($('game'),(...args)=>!exitPrompt.open && client?.send(...args),diagnostics);
  window.addEventListener('resize',()=>dirty=true);
  $('notice').hidden = true;
  $('create').disabled = $('openJoin').disabled = false;
  if (Object.hasOwn(routes,params.get('mode'))) $('route').value = params.get('mode');
  // Room creation and joining stay available during asset loading. Only
  // starting a full run waits, with an escape if a request never completes.
  loading = !!view.ready;
  if (loading) {
    const allowStart = () => { loading=false; updateStart(); refresh=0; };
    const limit = setTimeout(allowStart,20000);
    view.ready.then(()=>{clearTimeout(limit);allowStart();});
  }
  $('route').onchange = updateStart;
  updateStart();
  const invitedCode = params.get('roomId') ?? params.get('room');
  if (validCode(invitedCode)) join(invitedCode);
  requestAnimationFrame(render);
} catch (e) {
  $('notice').textContent = '请开启 WebGL 2 并刷新浏览器';
  console.error(e);
}
