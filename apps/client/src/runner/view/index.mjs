import * as T from 'three';
import {preview} from './preview.mjs';
import {getRows,getFinish,speedAt} from '@hamster/shared/src/runner/levels/index.mjs';
import {mouse,shop,street,obstacle,finishGate} from './models.mjs';

const clamp = x=>Math.min(1,Math.max(0,x));

function bubble(race){
  const mat=new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{power:{value:0},roll:{value:0},damage:{value:0},impact:{value:0}},
    vertexShader:`
      varying vec3 n,eye,p;
      void main(){
        vec4 v=modelViewMatrix*vec4(position,1.);
        eye=-v.xyz;
        n=normalMatrix*normal;
        p=position;
        gl_Position=projectionMatrix*v;
      }`,
    fragmentShader:`
      varying vec3 n,eye,p;
      uniform float roll,damage,impact,power;
      void main(){
        vec3 N=normalize(n);
        float f=pow(1.-max(dot(N,normalize(eye)),0.),2.);
        vec2 q=N.xy;
        float edge=smoothstep(.18,.54,f);
        float glint=1.-smoothstep(.085,.108,length((q-vec2(-.53,.57))*vec2(.55,1.6)));
        glint+=1.-smoothstep(.031,.048,length(q-vec2(-.34,.52)));
        float ring=1.-smoothstep(.006,.016,abs(p.y*cos(roll)-p.z*sin(roll)));
        float split=abs(abs(p.x)-.69-.061*sin(p.y*29.)-.022*sin(p.y*69.));
        float crack=(1.-smoothstep(.003,.014,split))*step(.01,damage)*step(p.y+.43,damage);
        vec3 tint=mix(vec3(.26,.80,.96),vec3(1.),clamp(edge+glint+crack,0.,1.));
        tint=mix(tint,power<0.?vec3(.06,.95,.83):vec3(1.,.68,.05),abs(power)*edge);
        gl_FragColor=vec4(mix(tint,vec3(1.,.36,.22),impact),min(1.,.058+1.25*f+.91*glint+.13*ring+.83*crack+.14*impact));
      }`
  });
  const shell=new T.Mesh(new T.SphereGeometry(.5,race?28:48,race?18:32),mat);
  shell.renderOrder=3;
  return shell;
}

export function createView(canvas,invalidate=()=>{},{context=null,lowPower=false,race=null}={}){
  const renderer=new T.WebGLRenderer({canvas,context,antialias:!lowPower,alpha:false,
    powerPreference:lowPower?'default':'high-performance'});
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(60,1,.04,62);
  scene.background=new T.Color(0xc1ecf5);
  scene.fog=new T.Fog(0xffeccd,14,54);
  const sun=new T.DirectionalLight(0xffecd4,2.05);
  sun.position.set(-4,8,4);
  scene.add(sun,new T.HemisphereLight(0xfffaff,0xffd3b8,1.87));
  const paint=new T.MeshLambertMaterial({vertexColors:true});
  const map=preview(camera);
  scene.add(camera);
  const ghost=paint.clone();
  ghost.transparent=true; ghost.opacity=.19; ghost.depthWrite=false;
  const fallback=new T.Group();
  scene.add(fallback);
  const deck=street(paint);
  const shops=Array.from({length:4},(_,i)=>shop(paint,i));
  const sections=Array.from({length:10},(_,i)=>{
    const lane=deck.clone();
    fallback.add(lane);
    for(const side of [-1,1]){
      const house=shops[(i+(side===1?2:0))%4].clone();
      house.position.set(side*3.96,0,0);
      house.rotation.y=-side*Math.PI/2;
      lane.add(house);
    }
    return lane;
  });
  const gate=finishGate(paint);
  fallback.add(gate);
  const kinds=['wall','low','bar'];
  const prototypes=Object.fromEntries(kinds.map(k=>[k,obstacle(paint,k)]));
  const slots=[];
  const ball=new T.Group(), shell=bubble(race), mice=[mouse(paint,false),mouse(paint,true)];
  ball.add(shell,...mice.map(m=>m.body));
  scene.add(ball);
  const rival=race?.setup(scene,bubble(race),ball,mice);
  let disposed=false;
  const assets=import('./assets.mjs');
  const cast=assets.then(m=>m.installAssets(scene,ball,mice,()=>disposed))
    .then(count=>{canvas.dataset.cast=String(count);invalidate();})
    .catch(e=>console.warn('场景使用基础模型',e));

  // Decals on the floor avoid per-frame shadow maps on phone GPUs.
  const shade=document.createElement('canvas');
  shade.width=shade.height=64;
  const ctx=shade.getContext('2d'), grad=ctx.createRadialGradient(32,32,0,32,32,32);
  grad.addColorStop(0,'#412237');
  grad.addColorStop(.55,'#41223790');
  grad.addColorStop(1,'#41223700');
  ctx.fillStyle=grad;
  ctx.fillRect(0,0,64,64);
  const texture=new T.CanvasTexture(shade);
  const plane=new T.PlaneGeometry(1,1).rotateX(-Math.PI/2);
  function shadow(){
    const mark=new T.Mesh(plane,new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false}));
    mark.position.y=.018;
    scene.add(mark);
    return mark;
  }
  const ground=shadow(), cart=shadow(), wheels=[shadow(),shadow()];
  cart.scale.set(5,1,2.6);
  for(const wheel of wheels) wheel.scale.set(.68,1,1.5);

  let mall,districts,art;
  canvas.dataset.mall='loading';
  if(race) canvas.dataset.level='base';
  const read=async path=>(await assets).loadAsset(path,()=>disposed);
  const library=import('./mall.mjs')
    .then(module=>module.loadMall(read,()=>disposed,plane,texture))
    .then(next=>{
      if(!next) return;
      if(disposed) return next.dispose();
      mall=next;
      scene.add(mall.root);
      // A3-E alone draws the co-op course. Keep the race layout until R3.
      if(!race) fallback.visible=false;
      canvas.dataset.mall='a3e';
      invalidate();
      return mall.library;
    }).catch(error=>{
      canvas.dataset.mall='fallback';
      console.warn('商场资源未加载，保留基础场景',error);
    });
  const level=import('./districts.mjs')
    .then(mod=>mod.loadDistricts(read,library,plane,texture,race))
    .then(next=>{
      if(!next) return;
      if(disposed) return next.dispose();
      districts=next;
      scene.add(next.root);
      canvas.dataset.level='r3';
      invalidate();
    }).catch(error=>console.warn('四区资源未加载',error));
  // Optional art never gates rendering of the underlying R3 districts.
  const kit=import('./art.mjs').then(m=>m.loadArt(read,()=>disposed))
    .then(async next=>{
      await level;
      if(disposed || !districts) return next.dispose();
      districts.install(next);
      art=next;
      scene.add(art.root);
      canvas.dataset.art=String(art.count);
      invalidate();
    }).catch(error=>console.warn('ART-004 部分资源不可用',error));
  const ready=Promise.all([cast,library,level,kit]);

  function layout({mode,s,rewards}){
    for (let i=0;i<sections.length;i++) sections[i].position.z=(s-6*i+114)%60-54;
    gate.position.z=s-getFinish(mode);
    gate.visible=!race;
    let count=0;
    for(const row of race?.rows??getRows(mode)){
      if(row.start-s>48) break;
      if(row.end<s-.42) continue;
      for(let i=0;i<3;i++){
        const kind=row.lanes[i];
        if(!kind || (race && rewards.broken[row.id+':'+i]!=null)) continue;
        if(!slots[count]){
          const mesh=prototypes[kind].clone();
          const contact=shadow();
          contact.material.opacity=.32;
          fallback.add(mesh,contact);
          slots.push({mesh,contact});
        }
        const {mesh,contact}=slots[count++];
        const d=row.end-row.start;
        mesh.geometry=prototypes[kind].geometry;
        mesh.material=row.start-s<.37?ghost:paint;
        mesh.visible=contact.visible=true;
        mesh.scale.z=d;
        mesh.position.set(1.25*(i-1),0,s-row.start-d/2);
        contact.position.set(mesh.position.x,.016,mesh.position.z);
        contact.scale.set(1.83,1,d+.8);
      }
    }
    for(let i=count;i<slots.length;i++) slots[i].mesh.visible=slots[i].contact.visible=false;
  }

  let width=0,height=0,tilt=0,compact=false;
  let slow=0,samples=0,reduced=lowPower;
  function render(state,dt=1/60,panel=null,won=false,fx=null){
    if(!state) return;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!(w&&h)) return;
    // One downgrade per session. Never feed frame times back into the game,
    // or resize repeatedly when performance hovers around the threshold.
    if(race || panel || document.hidden || !mall){
      samples=slow=0;
    } else if(!reduced){
      if(dt>.036) slow++;
      if(++samples===16){
        if(slow>=12){
          reduced=true;
          width=0;
        }
        samples=slow=0;
      }
    }
    if(width!==w||height!==h){
      width=w; height=h;
      // Keep the camera and HUD in CSS pixels. Limit multisample work on touch devices.
      const touch=window.matchMedia('(pointer:coarse)').matches;
      compact=touch || w<h;
      const pixels=race?(touch?440000:920000):(touch?780000:1450000);
      const ratio=Math.min(race?1.15:touch?1.25:1.65,devicePixelRatio,
        Math.sqrt(pixels/(w*h)));
      renderer.setDrawingBufferSize(w,h,reduced?ratio*.72:ratio);
      camera.aspect=w/h;
    }
    const {x,y,s,t,hp,gap,maxGap,vx,pose,hitAt,landAt,crouchAt}=state;
    const r=state.rewards, r3=Boolean(r && districts);
    if(districts) districts.root.visible=r3;
    if(race) fallback.visible=!r3;
    if(mall) mall.root.visible=!r3 && !race;
    camera.far=r3?84:62;
    scene.fog.far=r3?86:54;
    if(r3) districts.update(state,won,compact,!!race && reduced);
    else if(mall && !race) mall.update(state,won,compact);
    else layout(state);
    const danger=clamp(1-(fx?.ratio ?? gap/maxGap));
    const shock=clamp(1-(t-hitAt)/260);
    const landed=t>=landAt?clamp(1-(t-landAt)/156):0;
    const low=pose==='crouch'?clamp((t-crouchAt)/80):clamp((.85-state.height)/.51);
    const squash=.6*low+.093*Math.sin(landed*6)*landed+.16*shock;
    ball.position.set(x,y+(1-squash)*.5,0);
    ball.scale.set(1+squash*.13,1-squash,1+squash*.13);
    const age=fx?.age ?? t-(r?.burstAt??-10000);
    shell.material.uniforms.power.value=age<5000?(age<4000?1:.64+.36*Math.cos(age*.026))
      :age<5500 || r?.item==='shield'?-1:0;
    shell.material.uniforms.roll.value=s*2;
    shell.material.uniforms.damage.value=(5-hp)/4;
    shell.material.uniforms.impact.value=shock;
    tilt+=(Math.sign(vx)-tilt)*clamp(dt*22);
    mice.forEach((m,i)=>{
      if(rival && i!==state.i) return;
      if(m.sample){m.sample(state,fx);return;}
      const look=i===0?Math.max(shock,clamp((danger-.5)*2)):shock*.55;
      m.animate(t/1000,clamp(y*2),low,tilt,shock,look);
    });
    ground.position.x=x;
    ground.scale.set(1.32+y*.26,1,1.24+y*.26);
    ground.material.opacity=.66-.35*y;
    cart.position.z=1.75-danger*1.55;
    cart.material.opacity=danger<.5?0:.22+danger*.47;
    wheels.forEach((wheel,i)=>{
      wheel.position.set((i?1:-1)*1.24,.021,cart.position.z-.54);
      wheel.material.opacity=danger<.5?0:.35+danger*.45;
    });
    const u=(speedAt(t)-8)/6.4;
    if(camera.view?.enabled) camera.clearViewOffset();
    camera.fov=60+12*u;
    camera.updateProjectionMatrix();
    // Keep the outside lane visible even when the phone is narrower than the track.
    const follow=Math.max(.35,1-Math.max(0,camera.aspect-.56)*.69);
    // Fixed per viewport. Leave room for the 1 U jump apex even in portrait,
    // without zooming when an input, correction or hit changes ball height.
    const distance=Math.max(1.8+.48*clamp((.54-camera.aspect)*4),.98/camera.aspect);
    // Follow the presented ball laterally with a fixed heading. Reset the
    // finish camera's reverse angle even when restarting in the same view.
    camera.position.set(x*follow,1.61+.15*y,distance);
    camera.rotation.set(-.293+.047*u,0,0);
    if(won && mall){
      // After confirmation, look back from outside the exit at the blocked cart.
      const portrait=w<h;
      camera.position.set(0,1.45,portrait?-8:-5.6);
      camera.rotation.set(0,Math.PI,0);
      camera.setViewOffset(w,h,portrait?0:-w*.2,portrait?h*.22:0,w,h);
    } else if (panel) {
      // Frame the two mice in the free area alongside or above the ticket.
      const portrait = panel.right > w*.66;
      if (portrait) {
        camera.position.z = Math.max(2.4, h / Math.max(1,panel.top-70));
        camera.rotation.x = -Math.atan2(1.11,camera.position.z) - .28;
      } else {
        camera.position.x = -(panel.right / h) * 1.25;
        camera.rotation.x = -.45;
      }
    }
    if(rival) rival.render(state,camera,districts,art,compact);
    map.update(panel || state.intro ? [] : (race?.rows??getRows(state.mode)),s,w,h,r,r3?districts.dynamic:null);
    art?.update(ball,camera,r3 && r,fx,districts.pullTarget,compact || reduced);
    renderer.render(scene,camera);
  }
  function dispose(){
    disposed=true;
    art?.dispose();
    districts?.dispose();
    mall?.dispose();
    mice.forEach(m=>m.dispose?.());
    const assets=new Set([plane,paint,texture,...kinds.map(k=>prototypes[k].geometry)]);
    scene.traverse(m=>{if(m.isMesh){assets.add(m.geometry);assets.add(m.material);}});
    for(const a of assets) a.dispose();
    map.dispose(); ghost.dispose();
    renderer.dispose();
  }
  function projection(){
    const point=ball.position.clone().project(camera);
    return {ballX:(point.x+1)*width/2,ballY:(1-point.y)*height/2,
      camera:camera.position.toArray(),fov:camera.fov};
  }
  function reduce(){ reduced=true;width=0; }
  return {render,dispose,projection,ready,reduce};
}
