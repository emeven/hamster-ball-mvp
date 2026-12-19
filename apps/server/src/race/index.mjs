import {randomUUID,randomInt} from 'node:crypto';
import {WebSocketServer,WebSocket} from 'ws';
import {PATH as COOP_PATH} from '../../../../packages/shared/src/runner/protocol/index.mjs';
import {rules} from '../../../../packages/shared/src/runner/race/course.mjs';
import {startRace,tick,warned} from '../../../../packages/shared/src/runner/race/sim.mjs';
import {snapshot,protocol,PATH} from '../../../../packages/shared/src/runner/race/wire.mjs';

const STEP=rules.tick, clock=()=>performance.now();
const valid=code=>typeof code==='string' && /^\d{6}$/.test(code);
const send=(socket,m)=>{
  if(socket?.readyState!==WebSocket.OPEN) return;
  if(socket.bufferedAmount>128*1024) return socket.terminate();
  socket.send(JSON.stringify(m));
};

export class RaceRoom {
  constructor(code) {
    this.code=code;
    this.seats=[null,null];
    this.round=0;
    this.epoch=0;
    this.clear();
  }
  clear() {
    this.phase='lobby';
    this.world=null;
    this.epoch++;
    this.resetInputs();
  }
  resetInputs(){
    for(const seat of this.seats) if(seat){
      seat.ready=false; seat.input=[]; seat.seq=0;seat.sent=0;
      if(this.world) this.world.players[seat.i].ack=0;
    }
  }
  pair(){return this.seats.every(p=>p?.ws && !p.away);}
  countdown(now,resume=false) {
    if(!resume){
      this.round++;
      this.world=startRace();
    }
    this.epoch++;
    this.resetInputs();
    this.phase='countdown';
    this.delay=Math.min(400,Math.max(160,Math.ceil(Math.max(...this.seats.map(s=>s.rtt))/100)*50+90));
    this.begin=now+3000;
    this.zero=this.begin-this.world.t;
  }
  freeze(now) {
    if(!['running','countdown'].includes(this.phase)) return;
    this.phase='paused';
    this.epoch++;
    this.resetInputs();
    // Do not count time spent disconnected as a warning.
    for(const a of this.world.attacks) a.seen=null;
    this.push(now);
  }
  announce(seat) {
    send(seat.ws,{type:'seat',code:this.code,token:seat.token,i:seat.i,version:protocol});
  }
  join(ws,token,now){
    let seat=token && this.seats.find(s=>s && s.token===token);
    if(!seat) {
      const i=this.seats.indexOf(null);
      if(i<0) return false;
      seat=this.seats[i]={i,token:randomUUID(),ready:false,input:[],seq:0,sent:0,rtt:0};
    }
    const previous=seat.ws;
    Object.assign(seat,{ws,last:now,away:false});
    previous?.close(1000,'replaced');
    this.announce(seat);
    if(this.phase==='paused' && this.pair()) this.countdown(now,true);
    this.push(now);
    return seat;
  }
  remove(seat,now,leave) {
    if(this.seats[seat.i]!==seat) return;
    seat.ws=null;
    seat.offline=now;
    if(leave || !this.world){
      this.seats[seat.i]=null;
      this.clear();
    } else this.freeze(now);
    this.push(now);
  }
  command(seat,m,now){
    seat.last=now;
    if(m.type==='ping') {
      send(seat.ws,{type:'pong',echo:m.time,now});
      if(Number.isFinite(m.rtt)) seat.rtt=Math.max(0,Math.min(1000,m.rtt));
      return;
    }
    if(m.type==='focus') {
      if(seat.away===!!m.away) return;
      seat.away=!!m.away;
      if(seat.away) this.freeze(now);
      else if(this.phase==='paused' && this.pair()) this.countdown(now,true);
      this.push(now);
      return;
    }
    if(m.round!==this.round || m.epoch!==this.epoch) return;
    if(m.type==='swap' && this.phase==='lobby' && this.pair() && !this.seats.some(s=>s.ready)){
      // Keep the session with its owner. Invalidate simultaneous swaps and
      // ready clicks made against the old layout before either player starts.
      this.epoch++;
      this.seats.reverse();
      this.seats.forEach((s,i)=>{s.i=i;this.announce(s);});
      this.push(now);
    } else if(m.type==='ready' && ['lobby','result'].includes(this.phase) && this.pair()){
      seat.ready=m.value===true;
      if(this.seats.every(s=>s.ready)) this.countdown(now);
      this.push(now);
    } else if(m.type==='seen' && this.phase==='running') {
      warned(this.world,seat.i,m.id);
    } else if(m.type==='input' && this.phase==='running'){
      if(!Number.isSafeInteger(m.seq)||m.seq<=seat.seq||!Number.isFinite(m.at)||
        !['left','right','up','down'].includes(m.action)||seat.input.length>=24) return;
      // Clamp to the open interval only. An old packet cannot rewrite a hit,
      // give another pad reward, rewind a finished round or control a peer.
      const hi=now-this.zero+40,lo=this.world.t;
      if(m.at<lo-400 || m.at>hi+300) return;
      const at=Math.max(lo,seat.input.at(-1)?.at??0,Math.min(hi,m.at));
      seat.seq=m.seq;
      seat.input.push({at,seq:m.seq,action:m.action,role:['left','right'].includes(m.action)?'A':'B'});
    }
  }
  advance(now){
    for(const seat of this.seats) if(seat){
      if(seat.ws && now-seat.last>5000) {
        seat.ws.terminate();
        this.remove(seat,now,false);
      } else if(!seat.ws && now-seat.offline>60000) this.remove(seat,now,true);
    }
    if(this.phase==='countdown' && now>=this.begin) this.phase='running';
    if(this.phase==='running'){
      const target=now-this.zero-this.delay;
      if(target-this.world.t>1500) {
        this.freeze(now);
        if(this.pair()) this.countdown(now,true);
      } else while(this.world.t+STEP<=target){
        const until=this.world.t+STEP;
        const commands=this.seats.map(s=>{
          const edges=[];
          while(s.input.length && s.input[0].at<=until) edges.push(s.input.shift());
          return edges;
        });
        tick(this.world,commands);
        if(this.world.result) {this.phase='result';this.push(now);break;}
      }
    }
    if(now-this.lastPush>=(this.phase==='running'?50:this.phase==='countdown'?100:1000)) this.push(now);
  }
  push(now){
    this.lastPush=now;
    const msg={type:'state',now,round:this.round,epoch:this.epoch,phase:this.phase,
      present:this.seats.map(s=>!!(s?.ws&&!s.away)),ready:this.seats.map(s=>!!s?.ready),
      zero:this.zero,begin:this.begin,world:this.world && snapshot(this.world)};
    for(const s of this.seats) if(s?.ws){
      const events=this.world?.events.filter(e=>e.i===s.i && e.id>s.sent)??[];
      send(s.ws,{...msg,events});
      s.sent=this.world?.serial??0;
    }
  }
}

export function attachRace(server,coop) {
  const races=new WebSocketServer({noServer:true,maxPayload:2048});
  const rooms=new Map();
  const upgrade=(req,socket,head)=>{
    const path=req.url.split('?')[0];
    const handler=path===PATH?races:path===COOP_PATH?coop:null;
    if(!handler) return socket.destroy();
    handler.handleUpgrade(req,socket,head,ws=>handler.emit('connection',ws,req));
  };
  server.on('upgrade',upgrade);
  races.on('connection',ws=>{
    let room,seat,window=clock(),count=0;
    const timeout=setTimeout(()=>ws.terminate(),12000);
    ws.on('error',()=>ws.terminate());
    ws.on('message',raw=>{
      const now=clock();
      if(now-window>=1000){window=now;count=0;}
      if(++count>70) return ws.close(1008);
      let m;
      try{m=JSON.parse(raw);}catch{return ws.close(1003);}
      if(!m || typeof m!=='object') return;
      if(!seat) {
        if(m.type!=='join'||m.version!==protocol|| (m.code && !valid(m.code))) return ws.close(1008);
        let code=m.code;
        if(!code) do{code=String(randomInt(100000,1000000));}while(rooms.has(code));
        room=rooms.get(code)??new RaceRoom(code);
        rooms.set(code,room);
        seat=room.join(ws,m.token,now);
        if(!seat) {send(ws,{type:'full'});return ws.close();}
        clearTimeout(timeout);
        return;
      }
      if(seat.ws!==ws) return;
      if(m.type==='leave'){
        room.remove(seat,now,true);
        return ws.close();
      }
      room.command(seat,m,now);
    });
    ws.on('close',()=>{
      clearTimeout(timeout);
      if(seat?.ws===ws) room.remove(seat,clock(),false);
    });
  });
  const timer=setInterval(()=>{
    const now=clock();
    for(const [code,r] of rooms){
      r.advance(now);
      if(!r.seats.some(Boolean)) rooms.delete(code);
    }
  },10);
  server.on('close',()=>{clearInterval(timer);races.close();coop.close();});
  return races;
}
