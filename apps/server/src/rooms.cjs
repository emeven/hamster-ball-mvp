// Single-instance, transient rooms. No changes to the Colyseus transport.
const { randomUUID } = require('node:crypto');
module.exports = function mountRooms(app, simulation) {
  if(!simulation) require('../../client/public/v2/sim.js');
  const sim = simulation || globalThis.Sim;
  const rooms = new Map();

  function publish(room) {
    const frame = JSON.stringify([room.state,room.players.map(p=>p && [p.x,p.z,p.seq]),room.epoch]);
    for(const p of room.players) if(p && p.res.writableLength<8192)
      p.res.write('data: '+frame+'\n\n');
  }
  function tick(room) {
    const [a,b]=room.players;
    const now=Date.now();
    for(const p of room.players) if(p) {
      if(now-p.last>15000) p.res.destroy();
      if(now-p.last>1250) p.x=p.z=0;
    }
    if(a && b) {
      const count=Math.min(10,Math.floor((now-room.base)*.06)-room.ticks);
      for(let i=0;i<count;i++) sim.step(room.state,a.x,a.z,b.x,b.z,1/60);
      room.ticks+=Math.max(0,count);
    } else {
      room.base=now; room.ticks=0;
    }
    if((a && b) || now-room.published>1000) {
      publish(room); room.published=now;
    }
  }
  app.get('/api/v2/live/:id',(req,res)=>{
    const {id}=req.params;
    if(!/^[a-zA-Z0-9_-]{8,64}$/.test(id) || req.headers['sec-fetch-site']==='cross-site') return res.sendStatus(400);
    let room=rooms.get(id);
    if(!room && rooms.size>=64) return res.sendStatus(503);
    res.set({'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
    res.removeHeader('Access-Control-Allow-Origin');
    if(!room){
      room={players:[null,null],state:sim.create(),ticks:0,base:Date.now(),published:0,epoch:0};
      rooms.set(id,room);
      room.timer=setInterval(()=>tick(room),50);
    }
    const slot=room.players.indexOf(null);
    if(slot<0) return res.end('data: "full"\n\n');
    const p={key:randomUUID(),res,x:0,z:0,last:Date.now(),seq:0};
    room.players[slot]=p;
    res.on('close',()=>{
      room.players[slot]=null;
      if(room.players.some(Boolean)) publish(room);
      else { clearInterval(room.timer); rooms.delete(id); }
    });
    res.write('data: '+JSON.stringify({slot,key:p.key})+'\n\n');
    publish(room);
  });
  app.post('/api/v2/input/:id',(req,res)=>{
    const room=rooms.get(req.params.id);
    const {key,x,z,seq,reset}=req.body||{};
    const p=room?.players.find(v=>v && v.key===key);
    if(!p) return res.sendStatus(403);
    if(!Number.isFinite(x)||!Number.isFinite(z)||Math.abs(x)>1||Math.abs(z)>1||!Number.isSafeInteger(seq)) return res.sendStatus(400);
    if(seq>p.seq) {
      Object.assign(p,{x,z,seq,last:Date.now()});
      if(reset && p.last-(room.resetAt||0)>1000){
        room.state=sim.create(); room.epoch++; room.resetAt=p.last; publish(room);
      }
    }
    res.status(204).end();
  });
};
