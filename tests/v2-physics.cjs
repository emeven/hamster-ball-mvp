const assert=require("node:assert/strict");
require("../apps/client/public/v2/sim.js");
const {create,step}=Sim;
const run=(s,n,x,z,bx=x,bz=z)=>{
 for(let t=0;t<n;t++)step(s,x,z,bx,bz,1/60);
 return s;
};
const dual=run(create(),60,0,-1);
const solo=run(create(),60,0,-1,0,0);
assert(dual.z<solo.z && solo.z<0);
assert(Math.abs(run(create(),60,1,0,-1,0).x)<.001);
assert.equal(run(create(),300,0,-1).z,-15);
const crash=Object.assign(create(),{z:-57,time:2.5});
assert(run(crash,25,0,0).flat>0);
assert.equal(run(crash,90,0,0).flat,0);
const drop=Object.assign(create(),{z:-36.98,checkpoint:-26,y:3,vz:-2});
run(drop,60,0,0);
assert.equal(drop.resets,1);
assert.equal(drop.z,-26);
const play=()=>{
 const s=create();
 for(let i=0;i<1800&&!s.won;i++){
   const target=s.z>-9?0:s.z>-18?2:s.z>-25?-1:s.z>-61?0:s.z>-70?-2.5:0;
   const x=(target-s.x)*1.5-s.vx*.38;
   run(s,1,Math.max(-1,Math.min(1,x)),-1);
   for(const m of s.mice)assert(Math.hypot(m.x,m.y,m.z)<.681);
 }
 return s;
};
const end=play();
console.log({z:end.z,x:end.x,seconds:end.time,hits:end.hits,resets:end.resets,bounces:end.bounces});
assert(end.won&&end.bounces>0);
assert.deepEqual(end,play());
