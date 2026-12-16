import {createState,step} from '@hamster/shared/src/runner/sim/index.mjs';

// The secondary modes run the same simulation without a socket.
export function localGame(id,mode,gap,change,sound) {
  let state,start,seq,info,edges;
  const label=id==='solo'?'单人试跑':'A/D 换道 · ↑↓ 跳蹲';
  function phase(value) {
    info={...info,phase:value};
    change(info);
  }
  function frame(){
    const elapsed=performance.now()-start;
    if (info.phase==='countdown') {
      if (elapsed<0) return {...state,countdownMs:-elapsed};
      phase('running');
    }
    if (info.phase==='running') {
      const events=step(state,Math.max(0,elapsed-state.t),edges);
      edges=[];
      events.forEach(e=>sound(e));
      if (state.status!=='running') phase(state.status);
    }
    return state;
  }
  return {frame,ready(){
    state=createState(mode,gap); edges=[]; seq=0;
    info={local:true,label,round:(info?.round||0)+1,mode,gap};
    start=performance.now()+3000;
    phase('countdown');
  },send(action,_,source,key){
    if (info.phase!=='running') return false;
    const role=['left','right'].includes(action)?'A':'B';
    if (id==='duo' && !(role==='A'?['KeyA','KeyD']:['ArrowUp','ArrowDown']).includes(key)) return false;
    edges.push({role,action,at:performance.now()-start,seq:++seq});
    return true;
  },metrics:()=>null,report:()=>({info,state}),close(){},submitted(){}};
}
