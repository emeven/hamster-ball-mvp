// UI timers only. Resume, freeze and input acceptance belong to the F1 protocol.
export function protection(root, count, retry, leave) {
  const panel=document.createElement('section');
  panel.id='recovery';
  panel.setAttribute('aria-live','polite');
  panel.innerHTML='<h2>同步暂停</h2><div class="links"><span></span><span></span></div><p></p><button class="gold">重新连接</button><button>退出本局</button>';
  const [me,peer]=panel.querySelectorAll('span');
  const [connect,exit]=panel.querySelectorAll('button');
  const title=panel.querySelector('h2'), note=panel.querySelector('p');
  panel.hidden=true;
  root.append(panel);
  let info, started,weakAt,confirming=false,retrying=0;
  function paint(){
    const now=performance.now();
    const late=now-started>=8000;
    const mine=!!info.message || info.unstable?.includes(info.role);
    const other=!info.message && (info.players<2 || info.unstable?.includes(info.role==='A'?'B':'A'));
    title.textContent=confirming?'确定退出本局？':now<retrying?'正在重连…':
      now-started<1200?'同步暂停':mine&&other?'双方连接不稳':other?'等待队友恢复':mine?'正在恢复连接':'正在同步进度';
    me.textContent='你 · '+(mine?'恢复中':'已连接');
    peer.textContent='队友 · '+(info.message?'待确认':other?'恢复中':'已连接');
    me.parentElement.hidden=confirming;
    note.textContent=confirming?'离开后，本局将结束。':now<retrying?'正在重新同步，无需重复点击':
      !mine&&!other?'正在确认双方进度，完成后自动倒计时':'游戏进度已冻结，连接恢复后自动继续';
    connect.hidden=!confirming && (!late || (!mine && other));
    connect.disabled=!confirming && now<retrying;
    connect.textContent=confirming?'继续等待':now<retrying?'正在重连…':'重新连接';
    exit.hidden=!late;
    exit.textContent=confirming?'确认退出':'退出本局';
  }
  connect.onclick=()=>{
    if(confirming) {
      confirming=false;
      paint();
      exit.focus({preventScroll:true});
      return;
    }
    retrying=performance.now()+2500;
    retry();
    paint();
  };
  panel.addEventListener('keydown',event=>{
    if (event.repeat && ['Enter',' '].includes(event.key)) event.preventDefault();
  });
  exit.onclick=()=>{
    if(confirming) return leave();
    confirming=true;paint();
    connect.focus({preventScroll:true});
  };
  function update(next){
    if(next.phase==='paused' && (info?.phase!=='paused'||info.generation!==next.generation)){
      started=performance.now();
      retrying=0;
    }
    if(next.weak && (!info?.weak || info.phase!=='running')) weakAt=performance.now();
    info=next;
    panel.hidden=info.phase!=='paused' || !!info.plan;
    if (panel.hidden) {
      confirming=false;
      if(panel.contains(document.activeElement)) document.activeElement.blur();
    }
    else paint();
    count.className=info.phase==='running'&&info.weak?'unstable':info.plan?'resuming':'';
    count.textContent=info.phase==='paused'?'同步暂停':info.phase==='running'&&info.weak?'网络波动，保持操作':'';
  }
  function tick(){
    if(!panel.hidden) paint();
    if(info?.phase==='running' && info.weak && performance.now()-weakAt>3000 && count.textContent)
      count.textContent='';
  }
  return {update,tick};
}
