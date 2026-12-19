// Real-time, two independent WebSocket clients. No debug hooks in the server.
import assert from 'node:assert/strict';
import {WebSocket} from 'ws';
import {pilot} from './pilot.mjs';
import {expand,protocol} from '../../packages/shared/src/runner/race/wire.mjs';
import {LAP} from '../../packages/shared/src/runner/race/course.mjs';

const url=process.env.RACE_SOCKET??'ws://127.0.0.1:2568/race/ws';
const clients=[];
const watchdog=setTimeout(()=>{throw Error('Race session timed out');},150000);
let maxGap=0,passes=0,lead=0,across=false;
function open(code=''){
  const ws=new WebSocket(url);
  const c={ws,script:pilot(!code),seen:new Set(),last:0};
  clients.push(c);
  function send(m){ws.send(JSON.stringify({round:c.round,epoch:c.epoch,...m}));}
  const timer=setInterval(()=>send({type:'ping',time:performance.now()}),800);
  ws.on('close',()=>clearInterval(timer));
  ws.on('open',()=>send({type:'join',code,version:protocol}));
  ws.on('message',raw=>{
    const m=JSON.parse(raw);
    if(m.type==='seat'){
      c.i=m.i;
      if(!code) open(m.code);
    }
    if(m.type!=='state') return;
    c.round=m.round;c.epoch=m.epoch;
    if(m.phase==='lobby' && m.present.every(Boolean)&&!m.ready[c.i]) send({type:'ready',value:true});
    if(m.phase==='running'){
      const w=expand(m.world),[a,b]=w.players,p=w.players[c.i];
      c.last=w.t;
      if(c.i===0){
        const d=a.s-b.s;
        if(Math.abs(d)>.5){
          if(lead && lead!==Math.sign(d)) passes++;
          lead=Math.sign(d);
        }
        if(Math.floor(a.s/LAP)!==Math.floor(b.s/LAP)) across=true;
        maxGap=Math.max(maxGap,a.gap,b.gap);
      }
      for(const e of m.events){assert(!c.seen.has(e.id));c.seen.add(e.id);}
      for(const h of w.attacks) if(h.from!==c.i&&h.seen==null) send({type:'seen',id:h.id});
      for(const e of c.script(p)) send({...e,type:'input'});
      if(a.s>LAP+45 && b.s>LAP+45) {
        c.done=true;
        if(clients.every(x=>x.done)){
          console.log('two sockets across lap',a.s,b.s,'hp',a.hp,b.hp,'passes',passes,'straddled',across,'max gap',maxGap);
          assert(passes>=1 && across);
          clearTimeout(watchdog);
          for(const x of clients)x.ws.close();
        }
      }
    }
    if(m.phase==='result') throw Error('Eliminated before seam '+JSON.stringify(m.world.result));
  });
}
open();
