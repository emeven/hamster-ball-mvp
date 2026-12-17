import {comboFactor} from '@hamster/shared/src/runner/sim/rewards.mjs';

const items={magnet:'磁铁',double:'双倍积分',shield:'泡泡护盾',bomb:'炸弹'};
const labels={team:'默契配合',near:'极限躲避',break:'撞碎',shield:'护盾抵挡',burst:'无敌爆发',warning:'即将结束'};
const $=id=>document.getElementById(id);
const write=(id,value)=>{if($(id).textContent!==value) $(id).textContent=value;};
let until=0;
export function feedback(e) {
  const label=e.type==='item'?items[e.result]:labels[e.type];
  if(!label) return;
  write('bonus',label+(e.points?' +'+e.points:''));
  until=e.at+820;
}
export function resetHUD(){until=0;}
export function rewardHUD({rewards:r,t}) {
  $('tally').hidden=!r;
  if(!r) return;
  const age=t-r.burstAt, active=age<5000;
  const slot=r.item?items[r.item]+(r.expires?' '+Math.max(0,Math.ceil((r.expires-t)/1000))+'s':''):'';
  write('score',r.score+' 分');
  write('sunflower','瓜子 '+r.seeds);
  write('combo',r.combo+' 连收 ×'+comboFactor(r.combo));
  write('slot',slot);
  write('charge',active?'无敌 '+((5000-age)/1000).toFixed(1)+'s':age<5500?'保护中':'能量 '+r.energy);
  $('chargeFill').style.transform='scaleX('+(active?1-age/5000:r.energy/100)+')';
  $('tally').classList.toggle('boost',active);
  $('tally').classList.toggle('warning',active && age>=4000 && Math.floor(age/125)%2===0);
  $('bonus').hidden=t>=until;
}
