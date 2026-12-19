import {validCode} from '@hamster/shared/src/runner/protocol/index.mjs';

const $=id=>document.getElementById(id);

// Only presentation is shared. Each mode owns its connection, identity and start gate.
export function bindRoomCode(){
  function fitJoinForm(){
    const viewport=window.visualViewport;
    if (!viewport) return;
    const inset=Math.max(0,innerHeight-viewport.height-viewport.offsetTop);
    $('join').style.setProperty('--keyboard',inset+'px');
  }
  window.visualViewport?.addEventListener('resize',fitJoinForm);
  fitJoinForm();
  const input=$('code'), boxes=document.querySelectorAll('.digits span');
  function paintCode(){
    boxes.forEach((box,i)=>box.textContent=input.value[i]??'');
    $('enter').disabled=!validCode(input.value);
  }
  input.oninput=()=>{
    $('joinError').textContent='';
    input.value=input.value.replace(/[^0-9]/g,'');
    paintCode();
  };
  return paintCode;
}

export function showNumber(code=''){
  const suffix=document.createElement('span');
  suffix.textContent=code.slice(3);
  $('number').replaceChildren(code.slice(0,3),suffix);
}

let copied;
export async function copyInvite(code,fallback=url=>window.prompt('复制邀请链接',url)){
  const url=new URL(location.pathname,location.origin);
  url.searchParams.set('roomId',code);
  try {
    await navigator.clipboard.writeText(url.href);
    clearTimeout(copied);
    $('share').textContent='已复制 ✓';
    copied=setTimeout(()=>$('share').textContent='复制邀请链接',1800);
  } catch { fallback(url.href); }
}

export function showSeats(mine,ready,peer,hints){
  [...$('seats').children].forEach((el,i)=>{
    const label=document.createElement('b'),hint=document.createElement('small');
    el.classList.toggle('ok',!!ready[i]);
    label.textContent=(i===mine?'你':peer)+' · '+(ready[i]?'已准备':'未准备');
    hint.textContent=hints[i].text;
    hint.dataset.touch=hints[i].touch??hints[i].text;
    el.replaceChildren(label,hint);
  });
}

export function showLock(locked,unavailable=false){
  $('swap').disabled=locked||unavailable;
  $('swap').textContent='交换角色';
  if(locked){
    const reason=document.createElement('small');
    reason.textContent='角色已锁定';
    $('swap').append(reason);
  }
}

export function showGo(){
  $('go').getAnimations().forEach(a=>a.cancel());
  $('go').animate([{opacity:1,scale:'.7'},{opacity:1,scale:'1.1',offset:.3},{opacity:0,scale:'1.2'}],520);
}

export function bindExitPrompt(onExit){
  const prompt=$('exitPrompt');
  $('exitRun').onclick=()=>{
    $('stats').hidden=true;
    prompt.showModal();
  };
  $('stay').onclick=()=>prompt.close();
  $('confirmExit').onclick=()=>{
    if(!prompt.open || $('exitRun').hidden) return;
    prompt.close();
    onExit();
  };
  prompt.onkeydown=e=>{
    if(e.repeat && ['Enter',' '].includes(e.key)) e.preventDefault();
  };
}
