// Presentation only. The network accepts a single generation and ordered
// event stream before this queue. Never replay the cues on a frozen baseline.
export function createFeedback() {
  let cursor, queue, bonus, effect, lastSeed, denseUntil, endedAt, collisions;
  function reset() {
    cursor=0;
    collisions=new Set();
    pause();
  }
  function pause() {
    queue=[];
    bonus=effect=endedAt=null;
    lastSeed=denseUntil=-Infinity;
  }
  reset();
  function confirm(e) {
    const id=e.eventId ?? e.id;
    if(id<=cursor) return;
    cursor=id;
    queue.push(e);
  }
  function frame({t,rewards:r,mode,gap,maxGap}) {
    const age=r ? t-r.burstAt : Infinity;
    const burst=age>=0 && age<5000;
    const ratio=mode==='drill'||!(maxGap>0)?1:Math.min(1,Math.max(0,gap/maxGap));
    const sounds=[];
    let seed,upgrade;
    for(const e of queue) {
      if(t-e.at>600) continue;
      const {at,type,points,combo,obstacle}=e;
      if(type==='seed') {
        if(at-lastSeed<350) denseUntil=at+540;
        lastSeed=at;
        seed=combo;
        if(combo%10===0 && combo<=40) upgrade=1+combo/10;
      } else if(type==='team'||type==='near') {
        const group=e.group ?? parseInt(obstacle,10);
        if(!bonus || (bonus.at!==at && (bonus.group!==group || at-bonus.at>100))) {
          bonus={at,group,points:0};
        }
        bonus[type]=true;
        bonus.points+=points;
        bonus.kind=bonus.near && bonus.team?'both':bonus.team?'duo':'dodge';
        bonus.until=at+(bonus.kind==='both'?1550:1150);
      } else if(type==='item') {
        effect={at,label:({magnet:'磁铁',double:'双倍积分',shield:'泡泡护盾',bomb:'炸弹'})[e.result]};
        sounds.push('item');
      } else if(['hit','shield','break'].includes(type)) {
        if(collisions.has(obstacle)) continue;
        collisions.add(obstacle);
        sounds.push(({hit:'hit',shield:'block',break:'smash'})[type]);
        if(type!=='hit') effect={at,label:type==='break'?'撞碎 +'+points:'护盾抵挡'};
      } else if(type==='burst') sounds.push('burst-on');
      else if(type==='warning' && age<5000) sounds.push('burst-warn');
      else if(type==='jump') sounds.push('jump');
    }
    queue.length=0;
    if(seed) sounds.push(upgrade?'combo-x'+upgrade:'seed-'+(1+(seed-1)%5));
    if(burst) endedAt=r.burstAt+5000;
    if(endedAt!=null && t>=endedAt) {
      if(t-endedAt<300) sounds.push('burst-off');
      endedAt=null;
    }
    if(bonus && t>=bonus.until) bonus=null;
    if(effect && t-effect.at>=850) effect=null;
    return {ratio,burst,age,bonus,effect,sounds,seed,upgrade,dense:t<denseUntil};
  }
  return {reset,pause,confirm,frame};
}
