// Squeakville · market promenade. Static scenery is batched by primitive.
globalThis.makeTown = function (T, scene, Sim) {
  const batches = new Map(), obj = new T.Object3D(), mat = new T.MeshStandardMaterial({roughness:.84});
  const box=new T.BoxGeometry(), sphere=new T.SphereGeometry(.5,12,8), drum=new T.CylinderGeometry(.5,.5,1,20);
  function put(geo,c,x,y,z,w,h,d,rx=0,ry=0,rz=0){
    obj.position.set(x,y,z); obj.rotation.set(rx,ry,rz); obj.scale.set(w,h,d); obj.updateMatrix();
    if(!batches.has(geo)) batches.set(geo,[]);
    batches.get(geo).push([obj.matrix.clone(),new T.Color(c)]);
  }
  const B=(...a)=>put(box,...a), S=(...a)=>put(sphere,...a), C=(...a)=>put(drum,...a);
  const white=0xfff9df, gold=0xffb437, mint=0x20b5a1, red=0xf45948, green=0x86ca67, dark=0x365062;
  const g=Sim.gap, r=Sim.ramp, f=Sim.finish;
  function road(a,b,y1=0,y2=0){
    const tilt=Math.atan2(y2-y1,a-b), len=Math.hypot(a-b,y2-y1);
    function stripe(c,x,w,h,y){
      B(c,x,(y1+y2)/2+y*Math.cos(tilt),(a+b)/2+y*Math.sin(tilt),w,h,len,tilt);
    }
    stripe(0xe6be8d,0,12,1,-.5);
    stripe(0xffdfa9,0,11.48,.012,.002);
    for(const side of [-1,1]){
      stripe(white,side*5.55,.1,.018,.01);
      stripe(green,side*13,14,1.5,-.75);
      stripe(0xffede0,side*7.25,2.5,.22,.08);
    }
  }
  road(15,r.start);road(r.start,r.end,0,r.h);road(g.end,f-17);
  B(0x38bde4,0,-2.7,(g.start+g.end)/2,40,.5,10);
  for(let i=0;i<32;i++) B(0xc6faf6,14*Math.sin(i*43),-2.443,g.end+(i%8)*.25,.72,.01,.088);
  for(let i=0;i<5;i++){
    const z=r.start-(i+.45)*(r.start-r.end)/5;
    for(let x of [-1,1]) B(white,x*.68,Sim.ground(z)+.055,z,1.58,.035,.35,Math.atan(r.h/(r.start-r.end)),x*-.42);
  }
  const paint=[0xfe8974,0x45c1b6,0xf5ae3c,0x89a5ee,0xf4829a];
  function tree(x,z,i){
    const y=Sim.ground(z), a=1+(i%3)*.14;
    C(0xa57455,x,y+.7,z,.29,1.45,.29);
    S(0x449763,x,y+1.62,z,1.45,1.6*a,1.5);
    S(i%2?0x9cdb59:0x65c478,x,y+1.9,z,1.55,1.6*a,1.52);
    for(let j of [-1,1]) S(0xff9341,x+j*.38,y+1.93+j*.19,z+.65,.25,.28,.25);
    C(0x72b452,x,y+.014,z,1.8,.025,1.8);
  }
  for(let side of [-1,1]){
    for(let i=0;i<17;i++){
      const z=8-6.45*i, color=paint[(i+(side>0?2:0))%paint.length], x=side*11.8;
      if(z<-29 && z>-43) continue;
      const h=3.25+(i%3)*.93;
      B(i%2?0xffecd4:0xffd5bf,x,h/2,z,5.9,h,6);
      B(color,x,h+.2,z,6.4,.46,6.34);
      B(white,x,h-.12,z,6.15,.26,6.2);
      B(color,x,h+.62,z,5.66,.59,5.7);
      C(0xd4735e,x+side,h+1,z+1.25,.65,1.1,.65);
      C(white,x+side,h+1.58,z+1.25,.82,.19,.82);
      for(let j=-1;j<=1;j++){
        const zz=z+j*1.8;
        B(color,side*8.81,1.35,zz,.18,2.25,1.62);
        B(dark,side*8.69,1.37,zz,.08,1.96,1.35);
        B(0x8fd5de,side*8.64,1.5,zz,.045,1.59,1.16);
        B(white,side*8.59,1.72,zz,.09,.11,1.38);
        B(white,side*8.59,1.5,zz,.09,1.8,.085);
        if(h>4){
          B(white,side*8.8,h-.91,zz,.22,1.22,1.34);
          B(0x6ba9c5,side*8.67,h-.91,zz,.07,1,1.1);
          B(white,side*8.57,h-1.48,zz,.34,.17,1.53);
        }
      }
      for(let j=-5;j<=5;j++){
        const c=j%2?color:white;
        B(c,side*8.15,2.76,z+j*.53,1.56,.15,.53,0,0,side*.32);
        S(c,side*7.44,2.49,z+j*.53,.29,.46,.57);
      }
      tree(side*8.18,z+3.02,i);
      B(0xff9673,side*7.33,.42,z+2.61,1.22,.46,.67);
      for(let k=-1;k<=1;k++) S(k?green:gold,side*7.33+k*.37,.69,z+2.61,.55,.54,.58);
    }
    for(let z=7;z>f-10;z--){
      if(z<=g.start&&z>=g.end) continue;
      const y=Sim.ground(z);
      B(z%2?white:0xfb9578,side*6.05,y+.09,z,.31,.22,.975);
      if(z%3===0) B(white,side*4.96,y+.021,z,.13,.015,.73);
    }
  }
  for(const z of Sim.checkpoints) {
    for(let i=-5;i<=5;i++) B(z?mint:white,i,.017,z+1.25,.78,.017,.2);
    for(let j of [-1,1]){
      C(white,j*6.31,1.31,z,.11,2.4,.11);
      S(gold,j*6.31,2.56,z,.24,.24,.24);
      B(mint,j*6.31,2.14,z,.12,.54,1.06,0,-.87);
    }
  }
  for(const {x,y,z,w,h,d} of Sim.blocks){
    B(0xcb7446,x,y,z,w,h,d);
    B(0xf8ac5b,x,y+h*.07,z,w+.02,h*.8,d+.02);
    for(let j of [-1,1]) {
      B(0xffd69b,x,y+h*.42*j,z,w+.07,h*.14,d+.07);
      B(0xffd69b,x+w*.43*j,y,z,w*.09,h,d+.06);
    }
    B(red,x,y+h*.5,z,w*.18,.04,d+.07);
    B(red,x,y,z,w+.07,h+.04,d*.18);
    B(red,x,y,z,w*.18,h,d+.07);
    S(gold,x,y+h*.55,z,.46,.3,.46);
  }
  for(const {x,z,w,d} of Sim.pads){
    B(mint,x,.055,z,w,.11,d);
    B(0x93fff2,x,.117,z,w*.91,.026,d*.89);
    for(let j of [-1,1]) B(mint,x+j*w*.13,.14,z,w*.33,.04,.28,0,-j*.58);
  }
  for(let i=0;i<24;i++)for(let j=0;j<3;j++)B((i+j)%2?white:dark,i*.5-5.75,.022,f-j*.5,.5,.025,.5);
  for(const side of [-1,1]){
    C(red,side*6.18,2.2,f,.32,4.4,.32);
    for(let i=0;i<4;i++){
      C(white,side*6.18,.52+i,f,.34,.48,.34);
      S(paint[i],side*(6.28+.42*(i%2)),4.1+i*.46,f+.3*Math.sin(i*4),.92,1.14,.92);
    }
  }
  B(mint,0,1.6,f-7,14,3.2,2);
  B(white,0,3.3,f-7,14.7,.34,2.5);
  B(dark,0,1.4,f-5.96,4.2,2.8,.15);
  for(let j of [-1,1]) S(gold,j*1.3,4.5,f-7,1.5,1.5,1.5);
  S(gold,0,3.92,f-7,3.4,2.3,2);
  for(let j of [-1,1]) S(dark,j*.62,4.13,f-6.05,.24,.29,.24);
  S(red,0,3.85,f-6,.32,.23,.2);
  for(const [geo,list] of batches){
    const mesh=new T.InstancedMesh(geo,mat,list.length);
    list.forEach(([matrix,c],i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,c)});
    mesh.receiveShadow=true; scene.add(mesh);
  }
  const paw=new T.Group();scene.add(paw);
  function toe(c,x,y,z,w,h,d){
    const piece=new T.Mesh(sphere,new T.MeshStandardMaterial({color:c}));
    piece.position.set(x,y,z); piece.scale.set(w,h,d); paw.add(piece);
  }
  toe(0xd78d53,0,.93,-.13,.86,1.86,.75);
  toe(0xf4b978,0,.39,-.05,1.03,.78,.89);
  for(let j=-1;j<=1;j++){
    toe(0xffcf91,j*.308,.21,.27,.382,.42,.49);
    toe(white,j*.308,.145,.468,.165,.15,.127);
  }
  const alert=new T.Mesh(box,new T.MeshBasicMaterial({color:red,transparent:true,opacity:.38,depthWrite:false}));
  scene.add(alert);
  return s=>{
    const p=s.press;
    if(!p)return;
    paw.position.set(p.x,p.y-p.h/2,p.z);paw.scale.set(p.w,p.h,p.d);
    alert.position.set(p.x,.044,p.z);alert.scale.set(p.w,.013,p.d);
    alert.material.opacity=p.warn ? .39+.18*Math.sin(s.time*16) : .12;
    alert.material.color.set(p.warn?red:dark);
  };
};
