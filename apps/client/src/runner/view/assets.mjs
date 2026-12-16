import {GLTFLoader} from '../addons/loaders/GLTFLoader.js';
import {actor} from './actor.mjs';

const catalog = {
  cast:['Hamster.glb','Mouse.glb'],
  scenery:[] // {file, position:[x,y,z], scale} in runner units, decorative only
};
export const loader=new GLTFLoader();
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
      gltf=await loader.loadAsync('/v3/assets/characters/'+file);
      if(disposed()) return release(gltf.scene);
      const next=actor(gltf,i);
      const old=mice[i];
      ball.remove(old.body);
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
