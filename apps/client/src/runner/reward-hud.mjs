import {comboFactor} from '@hamster/shared/src/runner/sim/rewards.mjs';

const $=id=>document.getElementById(id);
const assets='./assets/ui-004/hud/';
const items={magnet:'磁铁',double:'双倍积分',shield:'泡泡护盾'};
const labels={dodge:'极限躲避',duo:'默契配合',both:'极限躲避 · 默契配合'};
const number=new Intl.NumberFormat('en-US');
function write(el,value) {
  if(el.textContent!==value) el.textContent=value;
}
function show(el,visible) {
  if(el.hidden===visible) el.hidden=!visible;
}
function animate(el,frames,duration) {
  if(matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  el.getAnimations().forEach(a=>a.cancel());
  el.animate(frames,duration);
}
function pop(el,high=false) {
  animate(el,[{scale:'1'},{scale:high?'1.24':'1.12',offset:.35},{scale:'1'}],high?360:150);
}
// Shared CSS-pixel reservation for the WebGL sign and Canvas fallback.
// Measure only at safe-area/viewport changes, never on the frame path.
export const previewBox={top:0,left:0};
function layout() {
  const hud=$('safeHUD'), {width:w,height:h,top,left}=hud.getBoundingClientRect();
  if(!w || !h) return;
  const portrait=w<=h;
  const scale=portrait?Math.min(1,w/390,h/575):Math.min(1,w/1060,Math.max(.56,h/810));
  const rules=portrait?[12,23,.6,15,90,.65,12.5,116.5,.65]:[26,37,.91,31,137,1,28,181,1.16];
  for(const [i,id] of ['board','chain','bonus'].entries()) {
    const [x,y,k]=rules.slice(3*i);
    $(id).style.transform='translate('+x*scale+'px,'+y*scale+'px) scale('+k*scale+')';
  }
  $('effect').style.transform='translate('+rules[6]*scale+'px,'+rules[7]*scale+'px) scale('+rules[8]*scale+')';
  previewBox.top=top+Math.ceil((portrait?149:233)*scale);
  previewBox.left=left+Math.round(rules[0]*scale);
}
new ResizeObserver(layout).observe($('safeHUD'));
window.addEventListener('resize',layout);
let lastEdge, lastCombo=0, previousHP, lastItem, lastScore, lastBonus;
export function resetHUD() {
  lastCombo=0;
  previousHP=lastItem=lastScore=lastBonus=undefined;
  for(const id of ['slot','bonus','combo','effect','streaks']) $(id).hidden=true;
  $('tally').getAnimations({subtree:true}).forEach(a=>a.cancel());
  $('chase').removeAttribute('data-risk');
  $('tally').className='';
}
function totals(r,fx) {
  if(lastScore!==r.score) {
    lastScore=r.score;
    const score=number.format(r.score);
    write($('score'),score);
    $('score').style.fontSize=Math.min(47,Math.floor(140/(score.length*.59)))+'px';
  }
  write($('seeds'),String(r.seeds));
  $('seeds').classList.toggle('small',r.seeds>=100);
  if(r.combo) {
    const n=comboFactor(r.combo);
    if(!lastCombo) $('combo').getAnimations().forEach(a=>a.cancel());
    show($('combo'),true);
    write($('numberCombo'),String(r.combo));
    write($('factor'),n>1?'×'+n:'');
    $('combo').classList.toggle('triple',r.combo>=100);
  } else if(lastCombo) {
    const el=$('combo');
    animate(el,[{opacity:1},{opacity:0}],180);
    Promise.allSettled(el.getAnimations().map(a=>a.finished)).then(()=>{
      if(!lastCombo) el.hidden=true;
    });
  }
  lastCombo=r.combo;
  if(fx.seed) {
    pop($('seeds'));
    pop($('numberCombo'));
    if(fx.upgrade) {
      pop($('factor'),true);
      animate($('combo').querySelector('i'),[{opacity:0,scale:'.35'},
        {opacity:1,scale:'1',offset:.34},{opacity:0,scale:'1.4',translate:'0 -9px'}],410);
    }
  }
}
function icon(el,name,label) {
  const img=el.firstElementChild;
  if(img.alt!==label) {
    img.alt=label;
    img.src=assets+name+'.svg';
  }
}
function effects(r,t,{age,burst,bonus,effect}) {
  const slot=$('slot');
  show(slot,!!r.item);
  if(r.item) {
    icon(slot,r.item,items[r.item]);
    write(slot.lastElementChild,r.expires?Math.max(0,Math.ceil((r.expires-t)/1000))+'s':'');
    if(lastItem!==r.item) pop(slot);
  }
  lastItem=r.item;
  const fill=burst?1-age/5000:r.energy/100;
  const edge=fill>0?27+235*fill:0;
  const bar=$('chargeFill');
  if(lastEdge!==edge) {
    bar.style.clipPath='inset(0 '+(278-edge)+'px 0 0)';
    lastEdge=edge;
  }
  const label=burst?'无敌倒计时':'能量 '+r.energy;
  if(bar.getAttribute('aria-label')!==label) bar.setAttribute('aria-label',label);
  $('tally').classList.toggle('boost',burst);
  $('tally').classList.toggle('warning',burst && age>=4000);
  show($('streaks'),burst);
  write($('charge'),burst?'无敌 '+Math.ceil((5000-age)/1000)+'s':age<5500?'免伤':'');
  const line=$('bonus');
  show(line,!!bonus);
  if(bonus) {
    icon(line,bonus.kind,labels[bonus.kind]);
    write(line.lastElementChild,labels[bonus.kind]+' +'+bonus.points);
    if(lastBonus!==bonus) animate(line,[{opacity:.2,translate:'-6px'},{opacity:1,translate:'0'}],130);
  }
  lastBonus=bonus;
  show($('effect'),!!effect && !bonus);
  if(effect) write($('effect'),effect.label);
}
export function rewardHUD({hp,rewards:r,t},fx) {
  if(hp!==previousHP) {
    const life=$('life');
    life.replaceChildren(...Array.from({length:5},(_,i)=>{
      const img=new Image();
      img.src=assets+(i<hp?'life':'life-empty')+'.svg';
      img.alt='';
      return img;
    }));
    life.setAttribute('aria-label','耐久 '+hp+'/5');
    previousHP=hp;
  }
  const risk=fx.ratio<=.2?'critical':fx.ratio<=.5?'close':'safe';
  if($('chase').dataset.risk!==risk) $('chase').dataset.risk=risk;
  show($('tally'),!!r);
  if(!r) return;
  totals(r,fx);
  effects(r,t,fx);
}
