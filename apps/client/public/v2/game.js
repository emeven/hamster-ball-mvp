import * as T from './three.module.min.js';
const $=id=>document.getElementById(id), show=(id,on)=>$(id).hidden=!on;
const scene=new T.Scene(),cam=new T.PerspectiveCamera(47,1,.08,85);
import {lite} from './lite.js';
let renderer;
try{renderer=new T.WebGLRenderer({antialias:true})}catch(err){renderer=lite();$('keys').textContent='轻量模式 · 一起滚到终点！'}
document.body.appendChild(renderer.domElement);
renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));
scene.background=new T.Color(0xb8e5ed);scene.fog=new T.Fog(0xffefd9,20,49);
scene.add(new T.HemisphereLight(0xfff8ee,0xffd9ca,1.86));
const sun=new T.DirectionalLight(0xfff3d9,2.05);sun.position.set(-6,10,5);scene.add(sun);
const town=makeTown(T,scene,Sim),ball=makeBall(T);scene.add(ball.group);
const shadow=new T.Mesh(new T.CircleGeometry(.85,32),new T.MeshBasicMaterial({color:0x633f47,transparent:true,opacity:.22}));
shadow.rotation.x=-Math.PI/2;scene.add(shadow);
function resize(){renderer.setSize(innerWidth,innerHeight);cam.aspect=innerWidth/innerHeight;cam.updateProjectionMatrix()}
onresize=resize;resize();
let s=Sim.create(),mode='',net,seat=0,live=false,room,elapsed=0,last=performance.now(),acc=0;
const down=new Set(),stick=[[0,0],[0,0]],touch=navigator.maxTouchPoints>0;
function controls(){
 show('j1',touch&&live&&!s.won);show('j2',touch&&live&&mode==='local'&&!s.won);
 show('menu',!live);show('keys',!live);show('hud',live);show('end',live&&s.won);
 show('tray',!mode);show('waiting',mode==='net'&&!live);
}
function clear(){down.clear();stick.forEach((v,i)=>{v.fill(0);$('j'+(i+1)).firstChild.style.transform=''})}
window.onblur=clear;
for(let i=0;i<2;i++){
 const el=$('j'+(i+1));
 el.onpointerdown=e=>{el.setPointerCapture(e.pointerId);el.onpointermove(e)};
 el.onpointermove=e=>{
  if(!el.hasPointerCapture(e.pointerId))return;
  const b=el.getBoundingClientRect(),x=e.clientX-b.left-b.width/2,z=e.clientY-b.top-b.height/2,n=Math.max(b.width*.25,Math.hypot(x,z));
  stick[i]=[x/n,z/n];el.firstChild.style.transform='translate('+x/n*50+'%,'+z/n*50+'%)';
 };
 el.onlostpointercapture=()=>{stick[i]=[0,0];el.firstChild.style.transform=''};
}
function start(m,id){
 mode=m;s=Sim.create();clear();elapsed=0;live=m!=='net';
 if(!live){
  room=id||Net.id();history.replaceState(null,'','?room='+room);$('link').value=location.href;
  net=Net.connect(room,(status,idx)=>{
    seat=idx;live=status==='playing';
    $('status').textContent=({connecting:'连接中…',waiting:'复制邀请链接 · 等待好友',offline:'连接断开，点击重连',full:'房间已满，点击返回'})[status]||'已连接';
    $('status').onclick=async()=>{
      if(status==='offline')location.reload();
      if(status==='full')exit();
      if(status==='waiting')try{await navigator.clipboard.writeText(location.href);$('status').textContent='已复制 · 等待好友加入'}catch{show('link',true);$('link').select()}
    };controls();
  });
 }controls();
}
function exit(){net?.close();net=null;live=false;mode='';s=Sim.create();history.replaceState(null,'',location.pathname);clear();show('link',false);controls()}
function reset(){if(!live)return;if(net)net.reset();else s=Sim.create();clear();elapsed=0;controls()}
$('local').onclick=()=>start('local');$('solo').onclick=()=>start('solo');$('online').onclick=()=>start('net');
$('home').onclick=$('back').onclick=exit;$('again').onclick=$('replay').onclick=reset;
onkeydown=e=>{
 if(e.code==='F3'){e.preventDefault();$('debug').hidden=!$('debug').hidden;return}
 if(e.code==='KeyR'&&!e.repeat)reset();
 if(e.code==='Escape')exit();
 if(e.code.startsWith('Arrow'))e.preventDefault();down.add(e.code)
};onkeyup=e=>down.delete(e.code);
const id=new URLSearchParams(location.search).get('room');
if(id&&/^[a-zA-Z0-9_-]{8,64}$/.test(id))start('net',id);
const key=k=>+down.has(k),limit=v=>Math.max(-1,Math.min(1,v));
function tick(){
 const a=[key('KeyD')-key('KeyA')+stick[0][0],key('KeyS')-key('KeyW')+stick[0][1]],b=[key('ArrowRight')-key('ArrowLeft')+stick[1][0],key('ArrowDown')-key('ArrowUp')+stick[1][1]];
 const one=a.map((v,i)=>limit(v+b[i]));
 if(net)s=net.step(...one);
 else if(!s.won){
  if(!s.time&&!a.some(Boolean)&&!b.some(Boolean))return;
  if(mode==='solo')Sim.step(s,...one,...one,1/60);
  else Sim.step(s,...a.map(limit),...b.map(limit),1/60);
 }
}
let fps=60,oldHit=0,quip='',until=0,oldReset=0;
function frame(now){
 const dt=Math.min(.12,(now-last)/1000);last=now;fps+=.05*(1/Math.max(.005,dt)-fps);
 if(live){elapsed+=dt;acc+=dt;while(acc>=1/60){tick();acc-=1/60}}
 town(s,dt);ball.update(s,dt);ball.group.position.set(s.x,s.y,s.z);
 shadow.position.set(s.x,Sim.ground(s.z)+.065,s.z);shadow.rotation.x=-Math.PI/2+(s.z<-32&&s.z>-37?Math.atan(.4):0);
 const h=live?+ $('zoom').value:6.3, dist=h*Math.max(1,.84/cam.aspect),ang=(live?+$('angle').value:32)*Math.PI/180;
 const y=Math.max(0,s.y-1)*.6,x=s.x*.82;
 cam.position.set(x,y+dist*Math.sin(ang)+.8,s.z+dist*Math.cos(ang));cam.lookAt(x,y+1,s.z-(live?2.45:1.14));
 renderer.render(scene,cam,s,live);
 if(live){
  const p=Math.max(0,-s.z);
  $('place').textContent=(p<26?'早餐大街':p<44?'飞跃断桥':p<65?'巨爪广场':'避难所')+' · '+Math.max(0,Math.ceil(85-p))+' m';
  document.querySelector('progress').value=p;
  if(s.hits>oldHit||s.resets>oldReset){
    quip=s.resets>oldReset?'吱导：再来，留点距离助跑！':s.flat?'吱导：今天供应鼠鼠饼。':'吱导：小镇的箱子很结实。';until=now+1550
  }
  oldHit=s.hits;oldReset=s.resets;
  const msg=s.press.warn&&p>47&&p<60?'⚠ 巨爪落下！避开红色区域':p>26&&p<35?'一起向前跑，冲过断桥！':until>now?quip:elapsed<5||s.time===0?(mode==='local'?(touch?'左摇杆 · 橙鼠　右摇杆 · 白鼠':'橙鼠 WASD　 ·　白鼠 ↑ ↓ ← →'):(mode==='solo'?'双鼠同步':seat?'你是白鼠':'你是橙鼠')+(touch?' · 拖动摇杆':' · WASD 或方向键')):'';
  $('note').textContent=msg;show('note',!!msg&&!s.won);
  if(s.won)$('stats').textContent=s.time.toFixed(1)+' 秒　碰撞 '+s.hits+' 次　弹跳 '+s.bounces+' 次';
  if($('end').hidden===s.won)controls()
 }else show('note',false);
 if(!$('debug').hidden)$('perf').textContent=Math.round(fps)+' FPS · '+Math.hypot(s.vx,s.vz).toFixed(1)+' m/s · '+renderer.info.render.calls+' draws';
 requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
