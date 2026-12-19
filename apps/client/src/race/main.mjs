import {frameBudget,raceClock} from './pacing.mjs';
import {bind} from '/v3/input/index.mjs';
import * as audio from '/v3/audio.mjs';
import {createFeedback} from '/v3/feedback.mjs';
import {rewardHUD,resetHUD} from '/v3/reward-hud.mjs';
import {bindRoomCode,showNumber,showSeats,showLock,showGo,bindExitPrompt,copyInvite} from '/v3/lobby.mjs';
import {validCode} from '/v3/shared/protocol/index.mjs';
import {PATH,protocol,expand} from '/v3/shared/race/wire.mjs';
import {names,project,lane} from './present.mjs';

const $=id=>document.getElementById(id);
const now=()=>performance.now();
const budget=frameBudget();
const game=$('game'), params=new URLSearchParams(location.search);
const feedback=createFeedback(),paintCode=bindRoomCode();
let previous,view,socket,code='',token='',me=0,state,seq=0,pending=[],clock,rtt=0,last,
  retry,tries=0,closed=true,toastTimer,lastFrame=0,shownAt=0,order=0,near=false,
  cue=[],recent,connected=false;
function status(message) {
  clearTimeout(toastTimer);
  $('notice').textContent=message;
  $('notice').hidden=!message;
  if(message) toastTimer=setTimeout(()=>status(''),2500);
}
function screen(phase) {
  const playing=['countdown','running'].includes(phase);
  if(document.body.dataset.screen==='countdown' && phase==='running') showGo();
  document.body.dataset.screen=phase;
  document.body.classList.toggle('playing',playing);
  $('panel').hidden=playing;
  $('hud').hidden=!playing;
  $('exitRun').hidden=!playing;
  if(!playing && $('exitPrompt').open) $('exitPrompt').close();
  $('stats').hidden=true;
  for(const id of ['home','join','result','pause']) $(id).hidden=id!==phase;
  const ready=phase==='ready';
  $('room').hidden=!ready && phase!=='waiting' && phase!=='connecting';
  $('receipt').hidden=ready;
  $('invite').hidden=phase!=='waiting';
  $('seats').hidden=$('ready').parentElement.hidden=!ready;
  if(!$('room').hidden){
    $(ready?'room':'receipt').append($('leave'));
    $('title').textContent=phase==='connecting'?'正在连接…':'等待好友加入…';
    $('chapter').textContent=phase==='connecting'?'双球竞速':'双球竞速　1/2';
  }
  if(phase!=='running') audio.silence();
  lastFrame=0;budget.reset();
}
function pause(text) {
  screen('pause');
  $('pauseTitle').textContent=connected?'比赛暂停':'正在连接';
  $('pauseText').textContent=text;
}
function reset() {
  previous=null;
  seq=shownAt=order=0;
  pending=[];cue=[];recent=null;near=false;
  feedback.reset(); resetHUD();
  $('danger').hidden=true;
  $('count').hidden=true;
  delete $('danger').dataset.id;
}
function send(m) {
  if(socket?.readyState!==1) return false;
  socket.send(JSON.stringify({round:state?.round,epoch:state?.epoch,...m}));
  return true;
}
function exit() {
  closed=true;
  clearTimeout(retry);
  send({type:'leave'});
  socket?.close();socket=null;
  if(code) sessionStorage.removeItem('race/'+code);
  token=code='';state=null;me=0;connected=false;reset();
  history.replaceState(null,'','/race/');
  $('latency').textContent='信号';
  $('net').classList.remove('poor');
  $('link').hidden=true;
  $('share').textContent='复制邀请链接';
  screen('home');
}
// Fetch the exit board once a pair forms, off the home page's critical path.
let exitArtRequested=false;
function room(prev) {
  const pair=state.present.every(Boolean),phase=pair?'ready':'waiting';
  if(document.body.dataset.screen!==phase){
    screen(phase);
    $('link').hidden=true;
  } else if(prev?.epoch===state.epoch && state.ready.every((r,i)=>r===prev.ready[i])) return;
  showNumber(code);
  if(!pair) return;
  if(!exitArtRequested){
    exitArtRequested=true;
    for(const path of ['textures/board','controls/gold','controls/cream']){
      const image=new Image();
      image.fetchPriority='low';
      image.src='/v3/art/ui-003/'+path+'.svg';
    }
  }
  showSeats(me,state.ready,'对手',[{text:'金丝熊 · 左道'},{text:'白鼠 · 右道'}]);
  showLock(state.ready.some(Boolean));
  // Model downloads in the background must never gate the ready button.
  $('ready').classList.toggle('cancel',state.ready[me]);
  $('ready').textContent=state.ready[me]?'取消准备':'准备出发';
}
function showJoin(id='',message=''){
  screen('join');
  $('code').value=id;
  $('joinError').textContent=message;
  paintCode();
  $('code').focus();
  if(id) $('code').select();
}
function updateStats(){
  if($('stats').hidden) return;
  const tier={full:'标准',compact:'精简',economy:'轻量'}[game.dataset.quality];
  $('stats').textContent=(connected?'已连接 · 往返 '+$('latency').textContent:closed?'尚未加入房间':'连接中…')+'\n画质 · '+tier;
}
function verdict() {
  const {players,result}=state.world;
  const draw=result.winner==null,win=result.winner===me;
  $('verdict').textContent=draw?'平局！':win?'你赢了！':'惜败！';
  const why=p=>p.reason==='caught'?'被购物车追上':'耐久耗尽';
  $('reason').textContent=draw?'双方同时淘汰':(win?'对手':'你')+why(players[1-result.winner]);
  $('summary').replaceChildren(...[me,1-me].map(i=>{
    const row=document.createElement('div'),p=players[i];
    row.textContent=(i===me?'你':'对手')+' · '+Math.floor(p.s)+' 米 · '+p.loot.seeds+' 颗 · '+p.loot.score+' 分';
    return row;
  }));
  $('retry').disabled=!state.present.every(Boolean);
  $('retry').textContent=$('retry').disabled?'等待对手重连':state.ready[me]?'取消再战':state.ready[1-me]?'对手已准备 · 再来一局':'再来一局';
}
function receive(m) {
  last=now();
  if(m.type==='pong'){
    rtt=last-m.echo;
    clock.sync(m.now,last,m.echo);
    $('latency').textContent=Math.round(rtt)+' ms';
    $('net').classList.toggle('poor',rtt>250);
    updateStats();
    return;
  }
  if(m.type==='full'){
    const id=code;
    exit();showJoin(id,'房间已满，请换个房间号');return;
  }
  if(m.type==='seat'){
    tries=0;connected=true;me=m.i;token=m.token;code=m.code;
    sessionStorage.setItem('race/'+code,token);
    history.replaceState(null,'','/race/?roomId='+code);
    send({type:'ping',time:now(),rtt});
    if(document.hidden) send({type:'focus',away:true});
    return;
  }
  if(m.type!=='state')return;
  clock.sync(m.now,last);
  const prev=state;
  if(!prev || m.epoch!==prev.epoch) reset();
  state={...m,world:m.world?expand(m.world):null,arrival:last};
  const change=prev?.phase!==m.phase||prev.epoch!==m.epoch;
  if(change) {
    if(m.phase!=='lobby' && m.phase!=='paused') screen(m.phase);
    if(m.phase==='result') audio.finish(m.world.result.winner===me?'won':'lost',[]);
    if(m.phase==='lobby' && prev?.world) status('对手已退出，房间已保留');
  }
  if(m.phase==='lobby') return room(prev);
  if(m.phase==='result') return verdict();
  if(m.phase==='paused') return pause('对局和道具计时已冻结，等待双方恢复');
  if(m.phase!=='running') return;
  pending=pending.filter(e=>e.seq>state.world.players[me].ack);
  for(const e of m.events) {
    feedback.confirm(e);
    if(e.type==='item') recent={until:e.at+1250,text:(e.box?'开箱 · ':e.repeat?'追赶 · ':'')+names[e.result]};
    if(e.type==='slow') {recent={until:e.at+1200,text:names[e.source]+' · 减速'};cue.push('hit');}
  }
}
function connect() {
  if(closed) return;
  clearTimeout(retry);
  const old=socket;
  const ws=socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+PATH);
  old?.close();
  last=now();connected=false;clock=raceClock();state=null;
  if(tries || token) pause('正在同步竞速房间…');
  else screen('connecting');
  ws.onopen=()=>{if(socket===ws) send({type:'join',code,token,version:protocol});};
  ws.onmessage=e=>{if(socket===ws)receive(JSON.parse(e.data));};
  ws.onclose=e=>{
    if(socket!==ws || closed)return;
    if(e.reason==='replaced') {exit();status('已在另一个页面加入');return;}
    connected=false;state=null;pause('连接中断，正在自动重连…');
    retry=setTimeout(connect,Math.min(3000,350*++tries));
  };
}
function join(id) {
  closed=false;tries=0;rtt=0;code=id;token=id?sessionStorage.getItem('race/'+id)||'':'';
  connect();
}
setInterval(()=>{
  if(closed || !socket) return;
  // A cold TLS/WS handshake can take longer than a live heartbeat.
  if(now()-last>(connected?6500:15000) && socket.readyState<2) connect();
  else send({type:'ping',time:now(),rtt});
},1000);
bind(game,action=>{
  if(state?.phase!=='running'||document.hidden||$('exitPrompt').open)return false;
  // A congested GPU can keep received snapshots queued behind a long
  // frame. Bound visual extrapolation only. A fresh gesture must carry
  // the current synced input clock, never the stale display horizon.
  const at=Math.max(shownAt,clock.time(now(),state.zero));
  const e={action,role:['left','right'].includes(action)?'A':'B',seq:++seq,at};
  if(!send({type:'input',...e}))return false;
  pending.push(e);return true;
});
document.addEventListener('visibilitychange',()=>{
  lastFrame=0;budget.reset();
  if(document.hidden) audio.silence();
  send({type:'focus',away:document.hidden});
  if(!document.hidden && socket && now()-last>5000) connect();
});
for(const event of ['pointerdown','keydown']) window.addEventListener(event,audio.unlock,{capture:true});
$('sound').onclick=()=>{
  const on=audio.toggle();
  $('sound').setAttribute('aria-pressed',on);
  $('sound').classList.toggle('muted',!on);
  $('sound').textContent=on?'声音 开':'声音 关';
};
$('net').onclick=()=>{
  $('stats').hidden=!$('stats').hidden;
  updateStats();
};
$('create').onclick=()=>join('');
$('openJoin').onclick=()=>showJoin();
$('back').onclick=()=>screen('home');
$('join').onsubmit=e=>{e.preventDefault();if(validCode($('code').value)) join($('code').value);};
$('swap').onclick=()=>send({type:'swap'});
$('ready').onclick=$('retry').onclick=()=>send({type:'ready',value:!state.ready[me]});
$('help').onclick=()=>$('raceGuide').showModal();
$('understood').onclick=()=>$('raceGuide').close();
$('copy').onclick=()=>copyInvite(code,url=>{
  $('link').hidden=false;$('link').value=url;$('link').select();
});
bindExitPrompt(exit);
$('leave').onclick=$('return').onclick=$('quit').onclick=exit;
$('recover').onclick=connect;

function write(id,value) {if($(id).textContent!==value) $(id).textContent=value;}
function hud(p,w,fx) {
  const d=p.delta, meters=Math.abs(d), ahead=d<-.25,behind=d>.25;
  const sign=meters>.6?Math.sign(d):0;
  if(sign && order && sign!==order) recent={until:w.t+950,text:sign<0?'成功反超！':'对手反超'};
  if(sign) order=sign;
  write('order',(ahead?'领先 ':behind?'落后 ':'并排 ')+meters.toFixed(1)+' m');
  write('relative','对手 · '+lane(p.other.x)+' · '+p.other.hp+' ♥');
  const statuses=[];
  if(p.catchRate>.001 && !fx.burst) statuses.push('追赶 +'+Math.round(p.catchRate*100)+'%');
  if(w.t<p.chiliUntil) statuses.push('辣椒');
  if(w.t<p.slowUntil) statuses.push('减速');
  write('pace',Math.floor(p.total)+' m　'+p.speed.toFixed(1)+' m/s　车距 '+Math.max(0,p.gap).toFixed(1)+' m'+(statuses.length?'　'+statuses.join(' '):''));
  const approaching=!p.onScreen && d<0 && d>-5 && p.other.speed>p.speed+.04;
  if(approaching&&!near) cue.push('approach');
  near=approaching;
  // Only acknowledge a warning actually selected for this frame. An
  // overlapping warning that cannot be shown in time is exempt.
  const a=p.hazards.find(h=>h.at>w.t)??p.hazards[0],own=w.attacks.find(h=>h.from===me&&h.type==='ram');
  $('danger').hidden=!(a||own);
  if(a) {
    const laneName=['左道','中道','右道'][a.lane];
    $('danger').dataset.kind=a.type;
    const text=a.type==='ram'?'冲撞 · 避开对手':laneName+(a.type==='banana'?'香蕉皮 · 换道或跳':'闪电 · 换道或蹲');
    write('danger',text+(a.at>w.t?' '+((a.at-w.t)/1000).toFixed(1)+'s':''));
    if(a.seen==null && $('danger').dataset.id!==String(a.id)) {
      $('danger').dataset.id=a.id;cue.push('danger');
      if(a.seen==null) send({type:'seen',id:a.id});
    }
  } else if(own) write('danger',w.t<own.at?'冲撞蓄力中':'冲撞生效 · 靠近对手');
  if(recent?.until>w.t) fx.effect={label:recent.text};
  else if(fx.effect && !fx.effect.label) fx.effect=null;
  fx.sounds.push(...cue);cue=[];
  rewardHUD(p,fx);
  audio.mix({t:w.t,rewards:p.rewards},fx);
}
function frame() {
  requestAnimationFrame(frame);
  if(!view||document.hidden)return;
  const phase=state?.phase,live=phase==='running',count=phase==='countdown';
  if(!live && !count) return;
  const stamp=now(),elapsed=lastFrame?stamp-lastFrame:0;
  const dt=Math.min(.1,elapsed/1000);
  if(elapsed && gl && !switched) adjustQuality(budget.sample(elapsed));
  lastFrame=stamp;
  const w=state.world;
  const countdown=Math.max(0,-clock.time(now(),state.begin));
  $('count').hidden=!count;
  if(count) write('count',String(Math.max(1,Math.ceil(countdown/1000))));
  shownAt=live?clock.display(stamp,state,shownAt,elapsed):w.t;
  const p=project(w,me,shownAt,pending,false,count?countdown:null,live?previous:null);
  previous=p;
  const fx=feedback.frame({...p,t:w.t},!live);
  view.render(p,dt,null,false,fx);
  if(live)hud(p,w,fx);else rewardHUD(p,fx);
  if(game.dataset.player!==String(me)) game.dataset.player=String(me);
  const lap=String(Math.floor(p.total/p.race.lap)||0);
  if(game.dataset.lap!==lap) game.dataset.lap=lap;
}
const forced=params.get('view');
const gl=forced!=='light'&&game.getContext('webgl2',{antialias:false,powerPreference:'high-performance'});
let lightweight,switched=false;
function adjustQuality(tier){
  if(!tier || switched) return;
  if(game.dataset.quality==='full'){
    view.reduce();
    game.dataset.quality='compact';
    if(forced!=='3d') lightweight=import('./economy.mjs').catch(()=>null);
  }
  if(tier<2 || !lightweight) return;
  switched=true;
  lightweight.then(module=>{
    if(!module) return;
    // Keep the input target, pointer capture, room and game clock alive.
    const layer=document.createElement('canvas');
    layer.className='economy';
    layer.setAttribute('aria-hidden','true');
    const old=view;
    view=module.economy(layer);
    game.after(layer);
    game.dataset.quality='economy';
    old.ready.then(()=>{
      old.dispose();
      game.width=game.height=1;
    });
  });
}
if(gl) {
  const [{createView},{race}]=await Promise.all([import('/v3/view/index.mjs'),import('./scene.mjs')]);
  game.dataset.quality='full';
  view=createView(game,undefined,{context:gl,race});
}else{
  game.dataset.quality='economy';
  view=(await import('./economy.mjs')).economy(game);
}
// Static HTML may have painted long before the module graph resolves.
// Only now can a first click no longer be lost to the initial screen reset.
screen('home');
$('reload').hidden=true;
for(const id of ['create','openJoin','help','sound','net']) $(id).disabled=false;
requestAnimationFrame(frame);
const invitedCode=params.get('roomId')??params.get('room');
if(validCode(invitedCode)) join(invitedCode);
