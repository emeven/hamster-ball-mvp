import * as T from 'three';
import {pickups} from '@hamster/shared/src/runner/sim/rewards.mjs';

const paths=['models/Seed','models/Magnet','models/Double','models/Shield','models/Mystery',
  'models/Bomb','fx/Burst','fx/Guard','fx/MagnetPull','fx/Pickup'];
const points=new Map([...pickups.seeds,...pickups.items].map(p=>[p.id,p]));
const clamp=x=>Math.min(1,Math.max(0,x));

export async function loadArt(read,disposed) {
  const files=new Map();
  let cursor=0;
  async function worker() {
    while(cursor<paths.length && !disposed()) {
      const path=paths[cursor++];
      try {
        const file=await read('/v3/assets/art-004/'+path+'.glb');
        file.scene.traverse(o=>{
          if(o.material?.transparent) {
            o.material.depthWrite=false;
            o.material.depthTest=true;
          }
        });
        files.set(path.split('/')[1].toLowerCase(),file);
      } catch(error) {
        if(!disposed()) console.warn('ART-004 单项资源回退',path,error);
      }
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  return createArt(files);
}

// Reuse geometry, materials and the GLB's local transforms. Each one-shot is
// sampled on the authoritative clock; frozen frames never advance a mixer.
export function createArt(files) {
  const root=new T.Group(), mixers=[], batches=[];
  root.name='ART-004';
  const model=type=>files.get(type)?.scene.clone();
  function effect(type) {
    const file=files.get(type);
    if(!file) return;
    const node=model(type), mixer=new T.AnimationMixer(node);
    mixers.push(mixer);
    // Sample the artist's transforms, submit all identical particles in
    // one draw. Keep the original nodes as hidden animation targets.
    const prefix=type==='pickup'?'Spark':type==='burst'?'Flare':null;
    let particles,batch;
    if(prefix) {
      const container=node.children[0];
      particles=container.children.filter(o=>o.name.startsWith(prefix));
      const part=particles[0];
      batch=new T.InstancedMesh(part.geometry,part.material,particles.length);
      batch.frustumCulled=false;
      batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
      container.add(batch);
      batches.push(batch);
      for(const particle of particles) particle.visible=false;
    }
    const actions=new Map(file.animations.map(c=>[c.name,mixer.clipAction(c)]));
    let active;
    node.name=type;
    root.add(node);
    node.visible=false;
    function sample(name,ms,loop=false) {
      const a=actions.get(name);
      if(!a) return;
      if(a!==active) {
        active?.stop();
        active=a;
        a.setLoop(T.LoopOnce,1);
        a.clampWhenFinished=true;
        a.play();
        a.paused=true;
      }
      const d=a.getClip().duration;
      a.time=loop?ms/1000%d:Math.min(d,ms/1000);
      mixer.update(0);
      if(batch) {
        for(let i=0;i<particles.length;i++) {
          particles[i].updateMatrix();
          batch.setMatrixAt(i,particles[i].matrix);
        }
        batch.instanceMatrix.needsUpdate=true;
      }
    }
    return {node,sample};
  }
  const guard=effect('guard'), burst=effect('burst'), magnet=effect('magnetpull');
  const pickup=effect('pickup'), box=effect('mystery'), results=new Map();
  const film=guard?.node.getObjectByName('Guard')?.material;
  const gold=new Set();
  burst?.node.traverse(o=>{
    if(!o.material) return;
    o.material.depthWrite=false;
    o.material.transparent=true;
    o.material.forceSinglePass=true;
    gold.add(o.material);
  });
  const origin=new T.Vector3(), axis=new T.Vector3(0,0,-1), delta=new T.Vector3();
  const forward=new T.Vector3(0,0,1);
  function shell(effect,ball,camera) {
    const {node}=effect;
    node.position.copy(ball.position);
    node.scale.copy(ball.scale).multiplyScalar(.5);
    delta.subVectors(camera.position,ball.position).normalize();
    node.quaternion.setFromUnitVectors(forward,delta);
  }
  function aura(ball,camera,r,fx,compact) {
    if(burst && (burst.node.visible=fx.burst)) {
      shell(burst,ball,camera);
      burst.sample('Burst',fx.age,true);
      const alpha=fx.age<4000?1:.55+.32*Math.cos(fx.age*.026);
      for(const m of gold) m.opacity=alpha;
    }
    const age=fx.t-fx.brokenAt;
    const breaking=age>=0 && age<240;
    if(guard && (guard.node.visible=breaking || r.item==='shield')) {
      shell(guard,ball,camera);
      if(film) film.visible=!compact && !fx.burst;
      if(breaking) guard.sample('Break',age);
      else guard.sample('Protect',fx.t,true);
    }
  }
  function pull(ball,target,fx) {
    if(!magnet || !(magnet.node.visible=!!target)) return;
    const {node}=magnet;
    delta.subVectors(target,ball.position);
    const length=delta.length();
    if(length<.52) {node.visible=false;return;}
    delta.normalize();
    node.position.copy(ball.position).addScaledVector(delta,.44);
    node.quaternion.setFromUnitVectors(axis,delta);
    node.scale.set(1,1,length-.44);
    magnet.sample('Pull',fx.t,true);
  }
  let opened,side;
  function open(ball,camera,e,t) {
    if(!box) return;
    const age=e?t-e.at:Infinity;
    const show=age>=0 && age<820 && (e?.box ?? (points.get(e?.object)?.type==='mystery'));
    box.node.visible=show;
    for(const result of results.values()) result.visible=false;
    if(!show) return;
    if(opened!==e) {
      opened=e;
      side=ball.position.x>0?-1:1;
      if(!results.has(e.result)) {
        const result=model(e.result);
        if(result) {
          result.name='result-'+e.result;
          result.visible=false;
          results.set(e.result,result);
          root.add(result);
        }
      }
    }
    // A separate closed box stays in the side margin after the track
    // instance is taken. Bound its projection on narrow phones.
    const halfHeight=1.46/camera.projectionMatrix.elements[5];
    const halfWidth=halfHeight*camera.aspect;
    const portrait=halfWidth<=halfHeight;
    const scale=Math.min(halfHeight*.34,halfWidth*.36)*(1-clamp((age-630)/190));
    camera.updateMatrixWorld();
    // The lid swings to the left. Keep its full arc above the ears on
    // portrait phones, or below them while the ball is airborne.
    const low=portrait ? .09+.32*clamp((ball.position.y-.5)/.45) : .41;
    origin.set(side*halfWidth*(portrait ? .79 : .71),-halfHeight*low,-1.46)
      .applyMatrix4(camera.matrixWorld);
    box.node.position.copy(origin);
    box.node.quaternion.copy(camera.quaternion);
    box.node.scale.setScalar(scale);
    box.sample('Open',age);
    const result=results.get(e.result);
    if(age<80 || !result) return;
    const u=clamp((age-80)/460);
    result.visible=true;
    result.position.set(0,scale*(.25+u*1.05+.53*4*u*(1-u)),.06)
      .applyQuaternion(camera.quaternion).add(origin);
    result.quaternion.copy(camera.quaternion);
    if(e.result==='magnet') result.rotateZ(-14*Math.PI/180);
    result.scale.setScalar(scale*.9*clamp(u*4));
  }
  function collect(ball,camera,r,fx) {
    const e=fx.pickup, point=e?.point??points.get(e?.object);
    if(!pickup || !(pickup.node.visible=!!point && fx.t-e.at<320)) return;
    const {node}=pickup;
    node.position.set(r.item==='magnet' && !point.type?ball.position.x:pickups.laneCenters[point.lane],
      Math.max(point.height??.75,ball.position.y+.31),.12);
    node.quaternion.copy(camera.quaternion);
    node.scale.setScalar(.7);
    pickup.sample('Collect',fx.t-e.at);
  }
  function update(ball,camera,r,fx,target,compact) {
    root.visible=!!(r && fx && fx.t!=null);
    if(!root.visible) return;
    aura(ball,camera,r,fx,compact);
    pull(ball,target,fx);
    open(ball,camera,fx.opened,fx.t);
    collect(ball,camera,r,fx);
  }
  function dispose() {
    root.removeFromParent();
    for(const m of mixers){m.stopAllAction();m.uncacheRoot(m.getRoot());}
    for(const batch of batches) batch.dispose();
    const resources=new Set();
    for(const {scene} of files.values()) scene.traverse(o=>{
      if(o.isMesh) {
        resources.add(o.geometry);
        resources.add(o.material);
        if(o.material.map) resources.add(o.material.map);
      }
    });
    for(const resource of resources) resource.dispose();
  }
  return {root,model,update,dispose,count:files.size,seed:files.get('seed')?.scene.getObjectByName('Seed')};
}
