// Local simulation at 60 Hz. Replay recent inputs on each authoritative snapshot.
globalThis.Net={
  id:()=>crypto.randomUUID().replaceAll('-','').slice(0,16),
  connect(id, notify){
    const path=encodeURIComponent(id);
    let slot=0,key,state=Sim.create(),display=Sim.create(),seq=0,epoch=-1;
    let closed=false,remote=[0,0],current=[0,0],playing=false,history=[];
    let lastSend=-Infinity,last=[0,0],sent=new Map(),lag=0,status='';
    function set(next){ if(status!==next){status=next;notify(status,slot)} }
    const source=new EventSource('/api/v2/live/'+path);
    function close(){ closed=true; playing=false; source.close(); clearInterval(heartbeat) }
    function fail(){if(!closed){close();set('offline')}}
    function send(reset=false){
      if(!key||closed) return;
      last=current;lastSend=performance.now();
      const serial=++seq;sent.set(serial,lastSend);
      const [x,z]=last;
      fetch('/api/v2/input/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({x,z,key,seq,reset})}).then(r=>{
        if(!r.ok)return fail();
        if(sent.has(serial))lag=Math.min(9,Math.round((performance.now()-sent.get(serial))*.03));
      }).catch(fail);
    }
    const heartbeat=setInterval(()=>{if(performance.now()-lastSend>350)send()},200);
    function advance(pair){
      if(slot) Sim.step(state,...remote,...pair,1/60);
      else Sim.step(state,...pair,...remote,1/60);
    }
    source.onerror=fail;
    source.onmessage=e=>{
      const data=JSON.parse(e.data);
      if(data==='full'){close();set('full');return}
      if(data.key){key=data.key;slot=data.slot;return}
      const [snapshot,inputs,round]=data;
      state=snapshot;
      if(round!==epoch){
        display=structuredClone(state);epoch=round;history=[];
      }
      playing=!!inputs[1-slot];
      set(playing?'playing':'waiting');
      if(!playing){history=[];return}
      remote=inputs[1-slot].slice(0,2);
      const ack=inputs[slot][2];
      for(const k of sent.keys())if(k<=ack)sent.delete(k);
      const firstPending=history.findIndex(h=>h.seq>ack);
      const frames=Math.max(lag,firstPending<0?0:history.length-firstPending);
      if(frames)for(const h of history.slice(-frames))advance(h.pair);
    };
    set('connecting');
    return {
      close,reset:()=>send(true),
      step(x,z){
        current=[x,z];
        if(playing){
          if((last[0]!==x||last[1]!==z)&&performance.now()-lastSend>28)send();
          history.push({seq,pair:current});
          if(history.length>12)history.shift();
          advance(current);
        }
        const snap=Math.hypot(display.x-state.x,display.z-state.z)>2;
        const lerp=k=>snap?state[k]:display[k]+(state[k]-display[k])*.42;
        display={...state,x:lerp('x'),y:lerp('y'),z:lerp('z')};
        return display;
      }
    };
  }
};
