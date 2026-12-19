import {rows,local} from '../../packages/shared/src/runner/race/course.mjs';

// Distance-based test pilot. Uses the four public actions only. A fresh
// driver is used per player/attempt and never changes world state.
export function pilot(safe=false){
  const sent=new Set();
  let seq=0;
  return p=>{
    const out=[];
    const s=local(p.s);
    const row=rows.find(x=>x.end+.38>=s);
    if(!row || (row.group===1 && p.target!==0)) return out;
    const id=Math.floor(p.s/1104)+'/'+row.id;
    const seconds=(row.start-.375-s)/p.speed;
    if(seconds>.52) return out;
    function press(action) {
      out.push({role:['left','right'].includes(action)?'A':'B',action,seq:++seq,at:p.t});
    }
    const fork=row.lanes.join()==='low,bar,wall';
    const lane=fork?(safe?1:0):row.lanes.every(l=>l===row.lanes[0])?p.target+1:row.lanes.findIndex(k=>k!=='wall');
    const move=lane-1-p.target;
    for(let j=0;j<Math.abs(move);j++) press(move>0?'right':'left');
    if(row.id==='27-2' && p.pose!=='run' && p.t-p.crouchAt<560) return out;
    if(!sent.has(id)&&seconds<=.29){
      if(row.lanes[lane]==='low') press('up');
      if(row.lanes[lane]==='bar' && (p.pose==='run'||p.t-p.crouchAt>=560)) press('down');
      sent.add(id);
    }
    return out;
  };
}
