import {GLTFLoader} from '../addons/loaders/GLTFLoader.js';
import {actor} from './actor.mjs';

const catalog = {
  cast:['Hamster.glb','Mouse.glb'],
  scenery:[] // {file, position:[x,y,z], scale} in runner units, decorative only
};
const loader=new GLTFLoader();

// Retry only the failed file. A bad download must not discard the rest of
// the district, or start a second copy of the scene and its animations.
export async function loadAsset(path,disposed) {
  for(let attempt=0; ;attempt++){
    if(disposed()) throw Error('Scene disposed');
    try {
      // A slow but progressing GLB download may outlast the lobby wait.
      const response=await fetch(path,{cache:attempt?'reload':'default',
        signal:AbortSignal.timeout?.(90000)});
      if(!response.ok) throw Error(path+' '+response.status);
      if(path.endsWith('.json')) return await response.json();
      const bytes=await response.arrayBuffer();
      return await loader.parseAsync(bytes,path.slice(0,path.lastIndexOf('/')+1));
    } catch(error) {
      if(attempt || disposed()) throw error;
      await new Promise(resolve=>setTimeout(resolve,350));
    }
  }
}
function release(root){
  root.traverse(o=>{
    if(o.isMesh){
      o.geometry.dispose();
      for(const m of [o.material].flat()){
        m.map?.dispose();
        m.dispose();
      }
      o.skeleton?.dispose();
    }
  });
}
export async function installAssets(scene,ball,mice,disposed){
  let count=0;
  await Promise.all(catalog.cast.map(async (file,i)=>{
    let gltf;
    try{
      try {
        gltf=await loadAsset('/v3/assets/art-004/actors/'+file,disposed);
      } catch(error) {
        if(disposed()) return;
        console.warn('增强角色不可用，回退原版',file,error);
        gltf=await loadAsset('/v3/assets/characters/'+file,disposed);
      }
      if(disposed()) return release(gltf.scene);
      const next=actor(gltf,i);
      const old=mice[i];
      old.body.removeFromParent();
      old.body.traverse(m=>m.geometry?.dispose());
      mice[i]=next;
      ball.add(next.body);
      count++;
    }catch(e){
      if(gltf) release(gltf.scene);
      console.warn('角色资源未加载，保留基础模型',file,e);
    }
  }));
  for(const {file,position,scale} of catalog.scenery){
    const {scene:part}=await loader.loadAsync(new URL('../art/'+file,import.meta.url).href);
    if(disposed()) {release(part);continue;}
    part.position.fromArray(position);
    part.scale.setScalar(scale);
    scene.add(part);
  }
  return count;
}
