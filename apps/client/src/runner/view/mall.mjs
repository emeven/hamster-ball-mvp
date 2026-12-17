import * as T from 'three';
import {getRows,getFinish} from '@hamster/shared/src/runner/levels/index.mjs';

const url='/v3/assets/level-003/';
const environment=['Track_6','RoofRail_6','Bakery','Biscuit','Seedshop','Citrus','Arch','Tram',
  'ExitPortal','ShoppingCart'];
const names=[...environment,'Crate','Clearance','BiscuitBox'];

export async function loadMall(loader,disposed,plane,texture){
  const response=await fetch(url+'layout.json');
  if(!response.ok) throw Error('LEVEL-003 layout '+response.status);
  const data=await response.json();
  if(disposed()) return;
  const {scene}=await loader.loadAsync(url+'mall.glb');
  if(disposed()) return release(scene);
  try {
    return createMall(scene,data,plane,texture);
  } catch(error) {
    release(scene);
    throw error;
  }
}

function release(scene){
  const resources=new Set();
  scene.traverse(o=>{
    if(o.isMesh) for(const item of [o.geometry,o.material,o.material.map,o.material.normalMap])
      if(item) resources.add(item);
  });
  resources.forEach(item=>item.dispose());
}

// Only transforms for nearby tiles are resident. Move the common parent each
// frame so peer interpolation, pauses and corrections all use the same road s.
export function createMall(scene,{tiles,mounts,space,finishProps},plane,texture){
  const sources=new Map(names.map(name=>[name,scene.getObjectByName(name)]));
  const length=space.tileLength;
  const exit=finishProps.find(p=>p.mesh==='ExitPortal');
  const cart=finishProps.find(p=>p.mesh==='ShoppingCart' && p.afterWinOnly);
  if(['left','right','tram','arch'].some(key=>mounts[key]?.length!==4) ||
     ['wall','low','bar'].some(key=>!sources.has(space.obstacleMeshes[key])) ||
     !cart || !exit || length!==6 || tiles[0].s!==-3 ||
     tiles.at(-1).s<getFinish()+45 ||
     tiles.some((tile,i)=>tile.s!==i*length-3 ||
       ![tile.deck,tile.roof,tile.left,tile.right].every(k=>sources.has(k))) ||
     [...sources.values()].some(src=>!src?.isMesh || !src.material.normalMap || !src.material.map))
    throw Error('Incomplete LEVEL-003 library');

  const root=new T.Group();
  const wood=sources.get('Track_6').material;
  const fade=wood.clone();
  fade.transparent=true;
  fade.depthWrite=false;
  fade.opacity=.19;
  const contact=new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,opacity:.32});
  const scenery=[],hazards=[],solid={},ghost={};
  function batch(list,name,capacity,material=wood,geometry=sources.get(name).geometry){
    const mesh=new T.InstancedMesh(geometry,material,capacity);
    mesh.name=name;
    mesh.count=0;
    // The sliding window culls these batches. Their bounds change on each refill.
    mesh.frustumCulled=false;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    list.push(mesh);
    root.add(mesh);
    return mesh;
  }
  const env={};
  for(const name of environment) env[name]=batch(scenery,name,24);
  for(const [kind,name] of Object.entries(space.obstacleMeshes)){
    solid[kind]=batch(hazards,name,24);
    ghost[kind]=batch(hazards,name+'-fade',3,fade,sources.get(name).geometry);
  }
  const marks=batch(hazards,'contacts',24,contact,plane);
  const matrix=new T.Matrix4(),scale=new T.Vector3();
  function put(mesh,x,y,z,yaw=0,depth=1,width=1){
    matrix.makeRotationY(yaw*Math.PI/180);
    matrix.scale(scale.set(width,1,depth));
    matrix.setPosition(x,y,z);
    mesh.setMatrixAt(mesh.count++,matrix);
  }
  function mount(name,key,z){
    const [x,y,dz,angle]=mounts[key];
    put(env[name],x,y,z+dz,angle);
  }
  function flush(list){
    for(const mesh of list){
      mesh.visible=mesh.count>0;
      if(mesh.visible) mesh.instanceMatrix.needsUpdate=true;
    }
  }
  let segment,previousFinish,previousWin,previousCompact;
  let previousRows,first,last,fading;
  function update({s,mode},won,compact){
    const finish=getFinish(mode),index=Math.floor(s/length);
    root.position.z=s;
    if(index!==segment || finish!==previousFinish || previousWin!==won || previousCompact!==compact){
      segment=index;
      previousFinish=finish;
      previousWin=won;
      previousCompact=compact;
      for(const mesh of scenery) mesh.count=0;
      for(let i=Math.max(0,index-1);i<=Math.min(tiles.length-1,index+9);i++){
        const tile=tiles[i],z=-tile.s;
        put(env[tile.deck],0,0,z);
        put(env[tile.roof],0,0,z);
        if(i<=index+(compact?6:8)){
          mount(tile.left,'left',z);
          mount(tile.right,'right',z);
        }
        if(tile.arch && Math.abs(tile.s+3-finish)>2) mount('Arch','arch',z);
        if(tile.tram) mount('Tram','tram',z);
      }
      if(finish-s<=54) put(env.ExitPortal,0,0,-finish);
      if(won) put(env.ShoppingCart,0,0,-finish+exit.s-cart.s);
      flush(scenery);
    }

    // Never consume the full-only row snapshot from layout.json.
    const rows=getRows(mode);
    let a=0;
    while(a<rows.length && rows[a].end<s-.42) a++;
    let b=a;
    while(b<rows.length && rows[b].start-s<=48) b++;
    const near=a<b && rows[a].start-s<.37;
    if(rows===previousRows && first===a && last===b && fading===near) return;
    previousRows=rows; first=a; last=b; fading=near;
    for(const mesh of hazards) mesh.count=0;
    for(let r=a;r<b;r++){
      const row=rows[r],depth=row.end-row.start,z=-(row.start+row.end)/2;
      for(let lane=0;lane<3;lane++){
        const kind=row.lanes[lane];
        if(!kind) continue;
        const x=space.lanes[lane];
        put((r===a && near?ghost:solid)[kind],x,0,z,0,depth);
        put(marks,x,.016,z,0,depth+.8,1.83);
      }
    }
    flush(hazards);
  }
  function dispose(){
    root.removeFromParent();
    root.children.forEach(mesh=>mesh.dispose());
    fade.dispose();
    contact.dispose();
    release(scene);
  }
  return {root,update,dispose,library:scene};
}
