// node --experimental-eventsource tests/net.test.cjs
const path=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:sleep}=require('node:timers/promises');
const express=require(path.resolve('apps/server/node_modules/express'));
const app=express();
app.use(express.json());
require(path.resolve('apps/server/src/rooms.cjs'))(app);
require(path.resolve('apps/client/public/v2/net.js'));
const server=app.listen(0,'127.0.0.1',async()=>{
 const url='http://127.0.0.1:'+server.address().port;
 const E=EventSource,F=fetch;
 globalThis.EventSource=class extends E {constructor(u){super(url+u)}};
 globalThis.fetch=(u,v)=>F(url+u,v);
 const stats=[],states=[],clients=[];
 let timer;
 try {
   for(let i=0;i<3;i++){
     clients.push(Net.connect('01234567',(status,slot)=>stats[i]=status+slot));
     await sleep(120);
   }
   assert.deepEqual(stats,['playing0','playing1','full0']);
   timer=setInterval(()=>clients.forEach((c,i)=>states[i]=c.step(0,-1)),16);
   await sleep(850);
   assert(states[0].z<-3 && Math.abs(states[0].z-states[1].z)<.5);
   clients[1].reset();
   clearInterval(timer);
   await sleep(150);
   assert(Math.abs(clients[0].step(0,0).z)<1);
   clients[1].close();
   await sleep(150);
   assert.equal(stats[0],'waiting0');
   console.log('Two players, full room, input, reset and disconnect passed');
 }finally{
   clearInterval(timer);
   clients.forEach(c=>c.close());
   server.close();
   server.closeAllConnections();
 }
});
