// Prefer recent low-RTT probes. An asymmetric queue or one delayed main-thread
// callback must not move the course back and forth on each heartbeat.
export function raceClock(){
  let samples=[],offset,transit=0;
  function sync(server,received,echo){
    if(echo==null) {
      offset??=server-received;
      return;
    }
    const rtt=received-echo;
    if(!(rtt>=0 && rtt<=800)) return;
    const low=server-received,high=server-echo;
    samples=samples.filter(s=>received-s.at<6000 && s.offset>=low-1 && s.offset<=high+1);
    samples.push({at:received,offset:low+rtt/2,rtt});
    const best=samples.reduce((a,b)=>a.rtt<b.rtt?a:b);
    offset=best.offset;
    transit=best.rtt/2;
  }
  const time=(now,zero)=>now+offset-zero;
  function display(now,state,previous,elapsed){
    const t=state.world.t;
    const target=time(now,state.zero);
    // Allow for the server's input buffer and normal transit before applying
    // the stall cap. Never extend the budget just because a packet is late.
    const limit=Math.min(900,Math.max(580,state.now-state.zero-t+transit+100));
    if(!previous || elapsed>250) return Math.max(t,previous,Math.min(t+limit,target));
    const dt=Math.max(0,elapsed);
    // Absorb small calibration shifts over multiple frames. Input edges keep
    // using the live clock, never this presentation-only correction.
    const next=Math.max(previous+.9*dt,Math.min(previous+1.12*dt,target));
    return Math.max(t,previous,Math.min(t+limit,next));
  }
  return {sync,time,display};
}

// Count only consecutive foreground play/countdown intervals. No quality
// oscillation or recurring reallocations after an expensive shader warm-up.
export function frameBudget(){
  let n=0,slow=0,severe=0,tier=0;
  function reset(){ n=slow=severe=0; }
  function sample(ms){
    if(tier===2) return tier;
    n++;
    if(ms>(tier?46:36)) slow++;
    if(ms>70) severe++;
    if((n>=5 && severe>=n*.75) || (n===20 && slow>=14)){
      tier++;
      reset();
    } else if(n>=20) reset();
    return tier;
  }
  return {reset,sample};
}

// Ease a corrected speed or late impact back onto the authoritative track.
// Exactly preserve normal forward motion and the independent lateral control.
export function progress(predicted,last,speed,dt){
  if(dt>.25) return Math.max(last,predicted);
  const travel=speed*dt;
  return Math.max(last+travel*.56,Math.min(last+travel*1.28,predicted));
}
