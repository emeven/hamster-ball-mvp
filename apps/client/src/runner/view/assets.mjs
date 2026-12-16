// Only local, named art entries. Loaded geometry never feeds the shared simulation.
import * as T from 'three';
import {GLTFLoader} from '../addons/loaders/GLTFLoader.js';
import {mergeGeometries} from '../addons/utils/BufferGeometryUtils.js';

export const catalog = {
  cast:['Hamster.glb','Mouse.glb'],
  scenery:[] // {file, position:[x,y,z], scale}, in runner units, decorative only
};
const loader=new GLTFLoader();
const load=file=>loader.loadAsync(new URL('../art/'+file,import.meta.url).href);
function release(root){
  root.traverse(o=>{
    if(o.isMesh){
      o.geometry.dispose();
      for(const m of [o.material].flat()) m.dispose();
    }
  });
}

// Batch the static parts with vertex colors and retain separate foot pivots.
function character(root,i){
  const geometry=new Map();
  root.updateMatrixWorld(true);
  root.traverse(m=>{
    if(!m.isMesh) return;
    const g=m.geometry.clone().applyMatrix4(m.matrixWorld);
    const count=g.attributes.position.count;
    for(const key of ['position','normal']){
      const src=g.attributes[key];
      const attr=new T.BufferAttribute(new Float32Array(count*3),3);
      for(let k=0;k<count;k++) attr.setXYZ(k,src.getX(k),src.getY(k),src.getZ(k));
      g.setAttribute(key,attr);
    }
    const rgb=new Float32Array(3*count);
    const colors=g.attributes.color, tint=m.material.color;
    for(let k=0;k<count;k++){
      rgb[k*3]=tint.r*(colors?.getX(k)??1);
      rgb[k*3+1]=tint.g*(colors?.getY(k)??1);
      rgb[k*3+2]=tint.b*(colors?.getZ(k)??1);
    }
    for(const key of Object.keys(g.attributes)) if(!['position','normal'].includes(key)) g.deleteAttribute(key);
    g.setAttribute('color',new T.BufferAttribute(rgb,3));
    g.computeBoundingBox();
    const x=g.boundingBox.getCenter(new T.Vector3()).x;
    const group=/^(Feet|Toe_pad|Mitten)/.test(m.name) ? (m.name.startsWith('Mitten')?'hand':'foot')+(x<0?'L':'R') : 'body';
    if(!geometry.has(group)) geometry.set(group,[]);
    geometry.get(group).push(g);
  });
  const body=new T.Group(), model=new T.Group(), limbs=[];
  const material=new T.MeshStandardMaterial({vertexColors:true,roughness:.65});
  for(const [name,parts] of geometry){
    const g=mergeGeometries(parts);
    if(!g) throw Error('incompatible D2 meshes');
    const mesh=new T.Mesh(g,material);
    if(name!=='body'){
      g.computeBoundingBox();
      g.boundingBox.getCenter(mesh.position);
      g.translate(-mesh.position.x,-mesh.position.y,-mesh.position.z);
      limbs.push({mesh,origin:mesh.position.clone(),hand:name.startsWith('hand'),sign:name.endsWith('L')?1:-1});
    }
    model.add(mesh);
    parts.forEach(p=>p.dispose());
  }
  body.add(model);
  model.scale.setScalar(.204);
  model.position.y=-.29;
  model.rotation.y=Math.PI;
  return {body,animate(time,air,low,tilt,shock,look){
    const phase=time*21+i*Math.PI*.68;
    const stride=(1-air)*(1-low);
    const bob=Math.sin(phase)*stride;
    body.position.set((i?.195:-.186)-tilt*.02,-.02+Math.abs(bob)*.026+air*.05,0);
    body.rotation.set(-.08-.23*low+air*.12+shock*.24,(i?-1:1)*look*1.92-tilt*.16,-tilt*.15+.053*bob);
    for(const {mesh,origin,hand,sign} of limbs){
      const swing=bob*sign*(hand?-1:1);
      mesh.position.y=origin.y+(hand?air*.24:Math.max(0,swing)*.18);
      mesh.position.z=origin.z+.18*swing;
      mesh.rotation.x=.42*swing+air*.35;
    }
  }};
}

export async function installAssets(scene,ball,mice,disposed){
  let count=0;
  const cast=await Promise.allSettled(catalog.cast.map(load));
  cast.forEach((result,i)=>{
    if(result.status!=='fulfilled') return console.warn('角色资源未加载，保留基础模型',i);
    const root=result.value.scene;
    try {
      if(disposed()) return;
      const next=character(root,i);
      const old=mice[i];
      ball.remove(old.body);
      // Original figures share the mall material.
      old.body.traverse(m=>m.geometry?.dispose());
      mice[i]=next;
      count++;
      ball.add(next.body);
      next.animate(0,0,0,0,0,0);
    } finally { release(root); }
  });
  for(const {file,position,scale} of catalog.scenery){
    const {scene:part}=await load(file);
    if(disposed()) {release(part);continue;}
    part.position.fromArray(position);
    part.scale.setScalar(scale);
    scene.add(part);
  }
  return count;
}
