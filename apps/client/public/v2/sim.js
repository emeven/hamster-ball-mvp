// Fixed-step game simulation. World coordinates use metres, +Y up, -Z forward.
(() => {
  const blocks = [
    [-4, -9, 4, 1.6], [4, -9, 4, 1.6],
    [-1.6,-17, 4, 2], [4.9,-19,2.2,2],
    [3.5,-24,5,1.6],
    [-4,-48,4,2], [4,-48,4,2],
    [3.7,-61,4.6,2], [-4.6,-61,2.8,2],
    [1.8,-69,4.8,2.5], [-3.8,-77,4.4,2],
    [4.6,-79,2.8,2]
  ].map(([x,z,w,d])=>({x,z,w,d,h:2,y:1}));
  const ramp = {start:-32,end:-37,h:2};
  const gap = {start:-37,end:-39};
  const pads = [{x:0,z:-52,w:5,d:2.5},{x:-2,z:-73,w:4,d:2}];
  const checkpoints = [0,-26,-44,-65], finish = -85;
  const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
  function ground(z) {
    if(z < gap.start && z > gap.end) return -20;
    if(z < ramp.start && z >= ramp.end) return ramp.h*(z-ramp.start)/(ramp.end-ramp.start);
    return 0;
  }
  function create(){
    return {x:0,y:1,z:0,vx:0,vy:0,vz:0,grounded:true,won:false,flat:0,
      mice:[-.33,.33].map(x=>({x,y:-Math.sqrt(.68**2-x*x),z:0,vx:0,vz:0,vy:0})),
      press:{x:0,y:8,z:-57,w:6,h:4,d:3,warn:false},
      time:0,checkpoint:0,hits:0,resets:0,bounces:0};
  }
  function input(x,z){
    const n=Math.max(1,Math.hypot(x,z));
    return {x:x/n,z:z/n};
  }
  function inside(s,r){return Math.abs(s.x-r.x)<r.w/2 && Math.abs(s.z-r.z)<r.d/2}
  // Each mouse runs up the inner shell, then slides back under gravity.
  function mice(s,inputs,dt){
    const [a,b]=s.mice;
    for (const [i,m] of s.mice.entries()){
      const u=inputs[i];
      m.vx+=(u.x*34-m.x*72-m.vx*12)*dt;
      m.vz+=(u.z*34-m.z*72-m.vz*12)*dt;
      m.x+=m.vx*dt; m.z+=m.vz*dt;
    }
    let dx=a.x-b.x,dz=a.z-b.z,dist=Math.hypot(dx,dz);
    if(dist<.64){
      const nx=dist?dx/dist:-1,nz=dist?dz/dist:0;
      const correction=(.64-dist)/2;
      const impulse=Math.max(0,-.65*((a.vx-b.vx)*nx+(a.vz-b.vz)*nz));
      for(const [m,k] of [[a,1],[b,-1]]){
        m.x+=k*nx*correction; m.z+=k*nz*correction;
        m.vx+=k*nx*impulse; m.vz+=k*nz*impulse;
      }
    }
    for (const m of s.mice){
      const r=Math.hypot(m.x,m.z);
      if(r>.625){m.x*=.625/r;m.z*=.625/r}
      const bottom=-Math.sqrt(Math.max(0,.68**2-m.x*m.x-m.z*m.z));
      m.vy-=18*dt; m.y+=m.vy*dt;
      if(m.y<bottom){m.y=bottom;m.vy=0}
      if(m.y>-bottom){m.y=-bottom;m.vy=0}
    }
  }
  function reflect(s,nx,nz) {
    const impact=-(s.vx*nx+s.vz*nz);
    if(impact<=0)return;
    if(impact>2.5)s.hits++;
    s.vx+=nx*impact*1.22; s.vz+=nz*impact*1.22;
    for(const m of s.mice){
      m.vx-=nx*impact*.42; m.vz-=nz*impact*.42;
      if(impact>4)m.vy=Math.min(3,impact*.32);
    }
  }
  function collide(s,r){
    if(s.y-1>=r.y+r.h/2 || s.y+1<=r.y-r.h/2)return;
    const dx=s.x-clamp(s.x,r.x-r.w/2,r.x+r.w/2);
    const dz=s.z-clamp(s.z,r.z-r.d/2,r.z+r.d/2);
    const d=Math.hypot(dx,dz);
    if(d>0 && d<1){
      s.x+=dx*(1-d)/d; s.z+=dz*(1-d)/d;
      reflect(s,dx/d,dz/d);
    }
  }
  function step(s,ax,az,bx,bz,dt=1/60) {
    if(s.won)return;
    s.time+=dt;
    const p=s.press,phase=s.time%4;
    p.y=8-6*clamp(Math.min((phase-2.5)/.33,(3.85-phase)/.6),0,1);
    p.warn=phase>=1.15 && phase<2.83;
    if(s.flat>0){
      s.flat=Math.max(0,s.flat-dt);return;
    }
    const inputs=[input(ax,az),input(bx,bz)];
    mice(s,inputs,dt);
    if(s.grounded){
      for(const [i,m] of s.mice.entries()){
        if(m.y>-.12)continue;
        s.vx+=(inputs[i].x*7.5+m.x*8)*dt;
        s.vz+=(inputs[i].z*7.5+m.z*8)*dt;
      }
      if(s.z<ramp.start && s.z>=ramp.end)s.vz+=6*dt;
      const drag=Math.exp(-2.05*dt);
      s.vx*=drag;s.vz*=drag;
    }
    const prev=s.z;
    s.x+=s.vx*dt;s.z+=s.vz*dt;
    if(Math.abs(s.x)>5){const side=Math.sign(s.x);s.x=side*5;reflect(s,-side,0)}
    if(s.z>3){s.z=3;reflect(s,0,-1)}
    for(const r of blocks)collide(s,r);
    if(inside(s,p) && p.y<4 && phase<2.84){
      s.flat=.96;s.hits++;s.vx=s.vz=s.vy=0;s.y=1;s.grounded=true;return;
    }
    if(!inside(s,p)){
      // The descending edge flings the shell sideways, a direct hit flattens it.
      if(p.y<4 && phase<2.84 && Math.abs(s.x)<p.w/2+1 && Math.abs(s.z-p.z)<p.d/2){
        s.vx=9*Math.sign(s.x);s.vy=4;s.grounded=false;
      }
      collide(s,p);
    }
    if(prev>=ramp.end && s.z<ramp.end && s.grounded){
      s.vy=-s.vz*.4;s.grounded=false;s.y=3;
    }
    if(prev<=gap.end && s.z>gap.end)s.grounded=false;
    const floor=ground(s.z)+1;
    if(!s.grounded){
      s.vy-=22*dt; s.y+=s.vy*dt;
      if(prev<gap.start && s.z>=gap.start){
        s.z=gap.start-.001;s.vz=0;
      } else if(s.y<.85 && prev>gap.end && s.z<=gap.end){
        s.z=gap.end+.001;s.vz=0;
      } else if(s.y<=floor){
        if(s.vy<-4)for(const m of s.mice)m.vy=2.1;
        s.y=floor;s.vy=0;s.grounded=true;
      }
    } else s.y=floor;
    if(s.grounded && pads.some(r=>inside(s,r)&&!inside({x:s.x-s.vx*dt,z:prev},r))){
      s.vy=8;s.grounded=false;s.bounces++;
    }
    if(s.y<-3){
      const {time,hits,resets,checkpoint,bounces}=s;
      Object.assign(s,create(),{time,hits,resets:resets+1,checkpoint,z:checkpoint,bounces});
    }
    if(s.grounded)for(const z of checkpoints)if(s.z<=z&&z<s.checkpoint)s.checkpoint=z;
    if(s.z<=finish)s.won=true;
  }
  globalThis.Sim={create,step,blocks,pads,ground,ramp,gap,checkpoints,finish};
})();
