// Presentation only. The network accepts a single generation and ordered
// event stream before this queue. Never replay the cues on a frozen baseline.
export function createFeedback() {
  let cursor, queue, bonus, effect, lastSeed, denseUntil, endedAt, collisions;
  let reaction, pickup, opened, brokenAt, risk;
  function react(name,at,priority,duration) {
    if(reaction && reaction.until>at && reaction.priority>priority) return;
    reaction={name,at,priority,until:at+duration};
  }
  function reset() {
    risk=0;
    reaction=pickup=opened=null;
    brokenAt=-Infinity;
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
  function frame({t,rewards:r,mode,gap,maxGap,pose},paused=false) {
    const age=r ? t-r.burstAt : Infinity;
    const burst=age>=0 && age<5000;
    const ratio=mode==='drill'||!(maxGap>0)?1:Math.min(1,Math.max(0,gap/maxGap));
    const nextRisk=ratio<=.2?2:ratio<=.5?1:0;
    const sounds=[];
    let seed,upgrade;
    let consumed=0;
    for(const e of queue) {
      // The ordered event can arrive one network tick before its ledger.
      if(e.at>t+1e-6) break;
      consumed++;
      if(t-e.at>600) continue;
      const {at,type,points,combo,obstacle}=e;
      if(type==='seed') {
        if(at-lastSeed<350) denseUntil=at+540;
        lastSeed=at;
        seed=combo;
        if(!pickup || at-pickup.at>=100) pickup=e;
        if(combo%10===0 && combo<=40) upgrade=1+combo/10;
      } else if(type==='team'||type==='near') {
        const group=e.group ?? parseInt(obstacle,10);
        if(!bonus || (bonus.at!==at && (bonus.group!==group || at-bonus.at>100))) {
          bonus={at,group,points:0};
        }
        if(type==='team') react('Celebrate',at,3,1320);
        bonus[type]=true;
        bonus.points+=points;
        bonus.kind=bonus.near && bonus.team?'both':bonus.team?'duo':'dodge';
        bonus.until=at+(bonus.kind==='both'?1550:1150);
      } else if(type==='item') {
        effect={at,label:({magnet:'磁铁',double:'双倍积分',shield:'泡泡护盾',bomb:'炸弹'})[e.result]};
        sounds.push('item');
        opened=e;
        if(!pickup || at-pickup.at>=100) pickup=e;
        if(e.result!=='bomb') react('Excited',at,1,680);
      } else if(['hit','shield','break'].includes(type)) {
        if(collisions.has(obstacle)) continue;
        collisions.add(obstacle);
        if(type==='hit') react('Impact',at,5,560);
        if(type==='shield') brokenAt=at;
        sounds.push(({hit:'hit',shield:'block',break:'smash'})[type]);
        if(type!=='hit') effect={at,label:type==='break'?'撞碎 +'+points:'护盾抵挡'};
      } else if(type==='burst') {
        sounds.push('burst-on');
        react('Excited',at,1,680);
      }
      else if(type==='warning' && age<5000) sounds.push('burst-warn');
      else if(type==='jump') sounds.push('jump');
    }
    if(consumed) queue.splice(0,consumed);
    if(upgrade) react('Excited',lastSeed,1,680);
    if(reaction && (t>=reaction.until || (pose && pose!=='run'))) reaction=null;
    // A hit often crosses a threshold during its 560 ms recoil. Wait
    // for a free run pose, then acknowledge the still-current risk once.
    if(paused || nextRisk<=risk) risk=nextRisk;
    else if((!pose || pose==='run') && (!reaction || reaction.priority<=(nextRisk===2?4:2))) {
      if(nextRisk===2) react('Panic',t,4,840);
      else react('LookBack',t,2,940);
      risk=nextRisk;
    }
    if(pickup && t-pickup.at>=320) pickup=null;
    if(opened && t-opened.at>=820) opened=null;
    if(seed) sounds.push(upgrade?'combo-x'+upgrade:'seed-'+(1+(seed-1)%5));
    if(burst) endedAt=r.burstAt+5000;
    if(endedAt!=null && t>=endedAt) {
      if(t-endedAt<300) sounds.push('burst-off');
      endedAt=null;
    }
    if(bonus && t>=bonus.until) bonus=null;
    if(effect && t-effect.at>=850) effect=null;
    return {ratio,burst,age,bonus,effect,sounds,seed,upgrade,dense:t<denseUntil,
      t,reaction,pickup,opened,brokenAt};
  }
  return {reset,pause,confirm,frame};
}
