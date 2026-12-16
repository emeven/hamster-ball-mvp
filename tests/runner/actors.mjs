// CPU skinning in unsquashed ball-local space. Ball and both actors inherit
// the same transform, so the sphere test also covers the compressed ellipsoid.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {GLTFLoader} from '../../apps/client/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import {Texture,Vector3} from '../../apps/client/node_modules/three/build/three.module.js';
import {actor,clips,motion} from '../../apps/client/src/runner/view/actor.mjs';
import {createState,step} from '../../packages/shared/src/runner/sim/index.mjs';

const loader=new GLTFLoader();
// Offline geometry only. Browser tests load the real embedded textures.
loader.register(()=>({name:'cpu-test',loadTexture:async()=>new Texture()}));
const pair=await Promise.all(['Hamster','Mouse'].map(async (name,i)=>{
  const bin=await readFile(new URL('../../apps/client/public/v3/assets/characters/'+name+'.glb',import.meta.url));
  const gltf=await loader.parseAsync(bin.buffer.slice(bin.byteOffset,bin.byteOffset+bin.byteLength),'');
  const a=actor(gltf,i);
  let mesh;
  a.body.traverse(m=>{if(m.isSkinnedMesh){assert.ok(!mesh);mesh=m;}});
  assert.equal(mesh.skeleton.bones.length,14);
  return {...a,mesh};
}));
const v=new Vector3(), results={};
function inspect(s){
  const name=motion(s)[0];
  const r=results[name]??={frames:0,maxRadius:0,midplane:1,aboveBottom:1};
  r.frames++;
  pair.forEach(({body,sample,mesh},i)=>{
    assert.equal(sample(s),name);
    body.updateMatrixWorld(true);
    mesh.skeleton.update();
    for(let k=0;k<mesh.geometry.attributes.position.count;k++){
      mesh.getVertexPosition(k,v).applyMatrix4(mesh.matrixWorld);
      r.maxRadius=Math.max(r.maxRadius,v.length());
      r.midplane=Math.min(r.midplane,i?v.x:-v.x);
      r.aboveBottom=Math.min(r.aboveBottom,v.y+.5);
    }
  });
}
const s=createState('drill');
for(let i=0;i<75;i++)inspect({...s,countdownMs:3000-i*40});
const keys=new Map([[600,'up'],[1500,'up'],[1820,'down'],[2500,'down'],[3000,'up'],[4000,'down'],[4620,'down']]);
for(let t=0;t<6400;t+=20){
  if(t===5500)s.hitAt=t;
  step(s,20,keys.has(t)?[{at:t,action:keys.get(t),role:'B'}]:[],{rows:[],finish:1000});
  inspect(s);
}
console.table(results);
for(const name of clips){
  assert.ok(results[name]?.frames>0,name);
  assert.ok(results[name].maxRadius<.5,'shell '+name);
  assert.ok(results[name].midplane>0,'crossing '+name);
}
pair.forEach(a=>a.dispose());
