import * as T from 'three';
import {getRows,getLayout} from '@hamster/shared/src/runner/levels/index.mjs';
import {pickups} from '@hamster/shared/src/runner/sim/rewards.mjs';
import {itemBadge} from './rewards.mjs';

const url='/v3/assets/level-004/';
const radians=Math.PI/180;
const clamp=x=>Math.min(1,Math.max(0,x));
const ease=x=>x*x*(3-2*x);
const slopeMeshes=new Set(['Track_6','LiftRails','Viaduct','UpperGallery','Apron',
  'DeckFoot','Skylight','Gardens','TrainBay','LowRails']);

export async function loadDistricts(read,library,plane,texture,race) {
  // Download both model sets together. Only assembly requires the base meshes.
  const [mall,data,burst,{scene}]=await Promise.all([library,read(url+'districts.json'),
    read(url+'burst.json'),read(url+'districts.glb')]);
  if(!mall) return;
  return createDistricts(mall,scene,data,burst,plane,texture,itemBadge,race);
}

export function createDistricts(mall,scene,data,burst,plane,texture,badge=itemBadge,race) {
  if(data.digest!==getLayout().digest || data.digest!==pickups.digest) throw Error('R3 route mismatch');
  const rows=race?.rows??getRows(), root=new T.Group(), lanes=pickups.laneCenters;
  const art=new Map([...mall.children,...scene.children].map(o=>[o.name,o]));
  const wood=art.get('Track_6').material;
  // Race draws two independently animated characters. Spend the extra
  // budget on nearby geometry; use the same painted atlas without PBR.
  const surface=race?new T.MeshLambertMaterial({map:wood.map,vertexColors:wood.vertexColors}):wood;
  const ghost=surface.clone();
  ghost.transparent=true; ghost.depthWrite=false; ghost.opacity=.19;
  const mark=new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,opacity:.32});
  const hint=new T.MeshBasicMaterial({color:0xffa637,transparent:true,depthWrite:false,opacity:.88,fog:false});
  const batches=new Map(), scenery=[], live=[], sprites=new Map();
  function batch(name,list=live,material=surface,geometry=art.get(name)?.geometry){
    if(!geometry) throw Error('Missing R3 mesh '+name);
    const obj=new T.InstancedMesh(geometry,material,64);
    obj.name=name;
    obj.frustumCulled=false;
    obj.instanceMatrix.setUsage(T.DynamicDrawUsage);
    obj.visible=false; obj.count=0;
    list.push(obj); root.add(obj);
    batches.set(name,obj);
  }
  const motions=new Map(data.motions.map(([index,channel,from,to,ms])=>[index,{channel,from,to,ms}]));
  let props=data.props.map(([name,x,s,yaw,y,size],i)=>({name,x,s,yaw,y,size,m:motions.get(i)}));
  if(race){
    // Extend the draw window across the flat seam without duplicating a lap.
    const end=race.lap;
    data={...data,tiles:data.tiles.slice(0,end/6+1).concat(
      data.tiles.slice(1,17).map(([at,...rest])=>[end+at,...rest]))};
    const ahead=props.filter(o=>o.s>=0 && o.s<64).map(o=>({...o,s:o.s+end}));
    const behind=props.filter(o=>o.s>=end-12 && o.s<end).map(o=>({...o,s:o.s-end}));
    props=props.filter(o=>o.s>=0 && o.s<end).concat(ahead,behind);
  }
  props.sort((a,b)=>a.s-b.s);
  const animated=props.filter(o=>o.m);
  let n=0;
  for(const o of animated) if(o.m.channel==='fallOut') o.m.delay=n++*120;
  const fixed=props.filter(o=>!o.m);
  for(const o of fixed) if(!batches.has(o.name)) batch(o.name,scenery);
  for(const o of animated) {
    const name=o.name;
    o.name+='-moving';
    if(!batches.has(o.name)) batch(o.name,live,surface,art.get(name).geometry);
  }
  for(const name of ['Track_6','Viaduct','LiftRails','ShoppingCart']) batch(name,scenery);
  for(const [name,bits] of Object.entries(burst.blocks)){
    batch(name);
    batch(name+'-fade',live,ghost,art.get(name).geometry);
    for(const bit of bits) batch(bit.mesh);
  }
  batch('Spark'); batch('Seed');
  batch('mark',live,mark,plane);
  batch('target',live,hint,plane);
  for(const o of race?[]:pickups.items){
    const sprite=badge(o.type);
    sprites.set(o.id,sprite);
    root.add(sprite);
  }
  function install(art) {
    if(art.seed) {
      const seeds=batches.get('Seed');
      seeds.geometry=art.seed.geometry;
      seeds.material=art.seed.material;
    }
    for(const o of race?[]:pickups.items) {
      const model=art.model(o.type);
      if(!model) continue;
      const old=sprites.get(o.id);
      old.removeFromParent();
      old.material.map?.dispose();
      old.material.dispose();
      model.name=o.id;
      model.visible=false;
      if(o.type==='magnet') model.rotation.z=-14*radians;
      sprites.set(o.id,model);
      root.add(model);
    }
  }
  const dynamic=new Map(data.dynamic.map(o=>[o.row+':'+o.lane,o]));
  const tile=s=>data.tiles[Math.max(0,Math.min(data.tiles.length-1,Math.floor(s/6)+1))];
  function H(s){
    const [center,a,b]=tile(s);
    return a+(b-a)*clamp((s-center+3)/6);
  }
  const dummy=new T.Object3D();
  function put(name,x,s,y=0,yaw=0,size=1,depth=size,rx=0,rz=0,width=size) {
    const obj=batches.get(name);
    dummy.position.set(x,H(s)+y,-s);
    dummy.rotation.set(rx*radians,yaw*radians,rz*radians,'YXZ');
    dummy.scale.set(width,size,depth);
    dummy.updateMatrix();
    // The long surfaces in R3 are six-unit, axis-aligned modules.
    // Shear their vertices along -Z, so shared edges land at identical Y.
    if(slopeMeshes.has(name)) {
      const [,a,b]=tile(s);
      dummy.matrix.elements[9]-=depth*(b-a)/6;
    }
    obj.setMatrixAt(obj.count++,dummy.matrix);
  }
  function flush(list) {
    for(const o of list) if((o.visible=o.count>0)) o.instanceMatrix.needsUpdate=true;
  }
  let segment,previousCompact,previousWin,previousReduced;
  function environment(s,t,r,compact,won,reduced){
    const range=race?(reduced?18:compact?30:40):compact?40:56;
    const index=Math.floor(s/6);
    if(segment!==index || compact!==previousCompact || won!==previousWin || reduced!==previousReduced){
      previousReduced=reduced;
      segment=index; previousCompact=compact; previousWin=won;
      for(const o of scenery) o.count=0;
      for(let i=Math.max(0,index-1);i<=Math.min(index+14,data.tiles.length-1);i++){
        const [at,,,,,extra]=data.tiles[i];
        put('Track_6',0,at);
        if(extra) put(extra,0,at);
      }
      for(const o of fixed){
        if(o.s<index*6-(race?4:10)) continue;
        if(o.s>index*6+range) break;
        put(o.name,o.x,o.s,o.y,o.yaw,o.size);
      }
      if(won) put(data.finishOnly.mesh,0,data.finishOnly.s);
      flush(scenery);
    }
    for(const {name,x,s:at,yaw,y,size,m} of animated){
      if(at<s-14 || at>s+(race?range+2:compact?42:56)) continue;
      const u=m.channel==='fallOut' ? (r.dominoAt==null?0:clamp((t-r.dominoAt-m.delay)/m.ms))
        : 1-Math.abs(t/m.ms%2-1);
      const v=m.from+(m.to-m.from)*ease(u);
      put(name,x,at+(m.channel==='s'?v:0),y+(m.channel==='localY'?v:0),yaw,size,size,
        m.channel==='rotX'?v:m.channel==='fallOut'?-v:0);
    }
  }
  function shatter(name,x,at,depth,age) {
    const [,middle,end]=burst.keyMs;
    if(age<0 || age>=end) return;
    const k=age<middle?0:1, f=(age-burst.keyMs[k])/(burst.keyMs[k+1]-burst.keyMs[k]);
    const mix=a=>a[k]+(a[k+1]-a[k])*f;
    const size=mix(burst.scale);
    for(const b of burst.blocks[name]){
      const [dx,dy,dz]=b.pivot.map((v,i)=>v+mix(b.delta.map(p=>p[i])));
      put(b.mesh,x+dx,at-dz*depth,dy,b.spinY*age/end,size,depth*size,0,b.spinZ*age/end);
    }
    for(const spark of burst.sparks) if(age<spark.lifeMs)
      put(spark.mesh,x+spark.dx,at,spark.dy,0,1-age/spark.lifeMs);
  }
  function hazards(s,t,r,lead=s) {
    for(const row of rows){
      if(row.end<s-7) continue;
      if(row.start>s+71) break;
      const depth=row.end-row.start, at=(row.start+row.end)/2;
      for(let j=0;j<3;j++){
        const kind=row.lanes[j];
        if(!kind) continue;
        const key=row.id+':'+j, motion=dynamic.get(key);
        const name=motion?.mesh??({wall:'Crate',low:'BiscuitBox',bar:'Clearance'})[kind];
        if(r.broken[key]!=null) {
          shatter(name,lanes[j],at,depth,t-r.broken[key]);
          continue;
        }
        if(row.end<s-.42 || (motion && lead<motion.fromS)) continue;
        let x=lanes[j],y=0,rx=0,rz=0;
        if(motion && lead<motion.lockS){
          const m=motion,u=ease((m.lockS-lead)/(m.lockS-m.fromS));
          x+=(m.fromX-x)*u;
          y=m.fromY*u;
          if(m.rotationAxis==='X') rx=m.fromDeg*u;
          else rz=m.fromDeg*u;
          y+=m.pivotY*(1-Math.cos((rx+rz)*radians));
          if(name==='Crate') y+=.625*Math.abs(Math.sin(rz*radians));
          put('target',lanes[j],at,.035,0,1,depth+1,0,0,1.12);
        }
        const offset=motion && rx ? motion.pivotY*Math.sin(rx*radians)*depth : 0;
        put(name+(row.start-s<.37?'-fade':''),x,at+offset,y,0,1,depth,rx,rz);
        put('mark',x,at,.016,0,1,depth+.8,0,0,1.83);
      }
    }
  }
  const target=new T.Vector3();
  let pullTarget;
  function update({s,t,x:ballX,y:ballY,rewards:r,lead},won,compact,reduced=false) {
    root.position.set(0,-H(s),s);
    for(const o of live) o.count=0;
    environment(s,t,r,compact,won,reduced);
    hazards(s,t,r,lead);
    pullTarget=null;
    for(const o of race?.seeds??pickups.seeds){
      if(o.s<s-.375) continue;
      if(o.s>s+40) break;
      const i=Number(o.id.slice(1))-1;
      if(!o.next && r.collected[i>>>5]&(1<<(i&31))) continue;
      const pull=r.item==='magnet'?ease(clamp(1-(o.s-s)/3)):0;
      const x=lanes[o.lane];
      const px=x+pull*(ballX-x), py=o.height+(ballY+.42-o.height)*pull;
      // An overhead seed passes very close to the lens on the way
      // down from a fork. Keep the next item readable behind it.
      const size=o.height>1 ? .48+.52*clamp((o.s-s-.55)/1.5) : 1;
      put('Seed',px,o.s,py,t*.15,size);
      if(pull && !pullTarget && o.s-s>.52)
        pullTarget=target.set(px,H(o.s)-H(s)+py,s-o.s);
    }
    for(const o of race?[]:pickups.items){
      const sprite=sprites.get(o.id);
      sprite.visible=o.s>=s-.375 && o.s<s+40 && !r.taken.includes(o.id);
      if(sprite.visible) sprite.position.set(lanes[o.lane],H(o.s)+.75+.05*Math.sin(t*.005),-o.s);
    }
    flush(live);
  }
  return {root,H,update,dynamic,install,get pullTarget(){return pullTarget;},dispose(){
    if(race) surface.dispose();
    root.removeFromParent();
    for(const obj of batches.values()) obj.dispose();
    for(const obj of sprites.values()) if(obj.isSprite){obj.material.map?.dispose();obj.material.dispose();}
    ghost.dispose(); mark.dispose(); hint.dispose();
    const materials=new Set();
    for(const o of scene.children){o.geometry.dispose();materials.add(o.material);}
    for(const m of materials){m.map?.dispose();m.normalMap?.dispose();m.dispose();}
  }};
}
