import {startRace,tick} from '@hamster/shared/src/runner/race/sim.mjs';
import {rules} from '@hamster/shared/src/runner/race/course.mjs';

// Local clock, same fixed physics step as the room. Never catch up time
// spent off screen or waiting for the player to dismiss the exit prompt.
export function soloTrial(stamp){
  const world=startRace({solo:true});
  const queue=[];
  let last=stamp,remaining=3000,carry=0,seq=0;
  function advance(now){
    if(world.result) return;
    let elapsed=Math.max(0,now-last);
    last=now;
    const waiting=Math.min(elapsed,remaining);
    remaining-=waiting;
    elapsed-=waiting;
    // Bound recovery work on a stalled WebGL frame.
    carry+=Math.min(150,elapsed);
    while(carry>=rules.tick && !world.result){
      tick(world,[queue]);
      queue.length=0;
      carry-=rules.tick;
    }
  }
  return {
    world,
    get phase(){return world.result?'result':remaining>0?'countdown':'running';},
    get remaining(){return remaining;},
    advance,
    resume(now){last=now;},
    input(action,now){
      if(remaining || world.result) return false;
      // Commit preceding steps before timestamping a new edge.
      advance(now);
      if(world.result) return false;
      queue.push({action,role:['left','right'].includes(action)?'A':'B',seq:++seq,at:world.t+carry});
      return true;
    }
  };
}
