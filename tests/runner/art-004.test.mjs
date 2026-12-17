import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {GLTFLoader} from '../../apps/client/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import {Texture,Group,Vector3,PerspectiveCamera,PlaneGeometry,Sprite} from '../../apps/client/node_modules/three/build/three.module.js';
import {createFeedback} from '../../apps/client/src/runner/feedback.mjs';
import {actor,reactions} from '../../apps/client/src/runner/view/actor.mjs';
import {loadArt} from '../../apps/client/src/runner/view/art.mjs';
import {createDistricts} from '../../apps/client/src/runner/view/districts.mjs';
import {createRun,step} from '../../packages/shared/src/runner/sim/index.mjs';
import {distanceAt} from '../../packages/shared/src/runner/levels/index.mjs';

const loader=new GLTFLoader();
loader.register(()=>({name:'geometry',loadTexture:async()=>new Texture()}));
const read=async path=>{
  const bytes=await readFile(new URL('../../apps/client/public'+path,import.meta.url));
  if(path.endsWith('.json')) return JSON.parse(bytes);
  return loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
};
const kit=()=>loadArt(read,()=>false);
const actors=async()=>Promise.all(['Hamster','Mouse'].map(async (name,i)=>{
  const model=await read('/v3/assets/art-004/actors/'+name+'.glb');
  assert.equal(model.animations.length,11);
  const a=actor(model,i);
  assert.equal(a.enhanced,true);
  return a;
}));

test('ART-004 event identity, priority, magnet coalescing, risk edges and recovery',()=>{
  const f=createFeedback(), p=createRun();
  const frame=(t,gap=2.7,paused=false)=>f.frame({...p,t,gap},paused);
  const send=(eventId,type,at,extra={})=>f.confirm({eventId,type,at,...extra});
  frame(100);
  send(1,'seed',150,{combo:10,object:'s10'});
  assert.deepEqual(frame(145).sounds,[]);
  const first=frame(150);
  assert.equal(first.reaction.name,'Excited');
  assert.deepEqual(first.sounds,['combo-x2']);
  send(2,'seed',190,{combo:11,object:'s11'});
  assert.equal(frame(190).pickup,first.pickup);
  send(3,'seed',250,{combo:12,object:'s12'});
  assert.equal(frame(250).pickup.object,'s12');
  assert.equal(frame(260,1).reaction.name,'LookBack');
  assert.equal(frame(270,.3).reaction.name,'Panic');
  send(4,'item',300,{object:'p28',result:'bomb'});
  send(5,'shield',300,{obstacle:'p28'});
  const block=frame(300,.3);
  assert.deepEqual(block.sounds,['item','block']);
  assert.equal(block.brokenAt,300);
  assert.notEqual(block.reaction.name,'Impact');
  f.pause();
  send(5,'shield',300,{obstacle:'p28'});
  assert.equal(frame(300,.3,true).opened,block.opened);
  assert.deepEqual(frame(330,.3).sounds,[]);
  assert.equal(frame(1300,.3).reaction,null);
  assert.equal(frame(1300,.3).opened,null);
  send(6,'team',1350,{group:28,points:100});
  assert.equal(frame(1350).reaction.name,'Celebrate');
  send(7,'item',1400,{object:'p38',result:'bomb'});
  send(8,'hit',1400,{obstacle:'p38'});
  const hit=frame(1400);
  assert.equal(hit.reaction.name,'Impact');
  assert.deepEqual(hit.sounds,['item','hit']);
  f.reset();
  assert.equal(frame(0).opened,null);
  assert.equal(frame(0).reaction,null);
});

test('ART-004 reactions yield to active inputs and never restart on landing',async()=>{
  const pair=await actors(), p=createRun();
  for(const a of pair){
    for(const name of reactions) {
      for(const [pose,clip] of [['jump','Jump'],['drop','FastFall'],['crouch','Crouch'],['recover','Crouch']]){
        const cue={name,at:0,until:560};
        const fx={t:130,reaction:cue};
        assert.equal(a.sample({...p,t:130},fx),name);
        assert.equal(a.sample({...p,t:200,pose,dropAt:150,landAt:300,jumpAt:110,crouchAt:150},fx),clip);
        assert.equal(a.sample({...p,t:360},fx),'Run');
      }
    }
    assert.equal(a.sample(p,{victory:300}),'Victory');
    a.dispose();
  }
});

test('ART-004 actual skin + morph positions fit the sphere and stay on each side',async t=>{
  const pair=await actors(), p=createRun(), v=new Vector3();
  let max=0, clearance=1;
  for(const [i,a] of pair.entries()){
    const mesh=a.body.getObjectByProperty('isSkinnedMesh',true);
    assert.equal(mesh.skeleton.bones.length,14);
    assert.deepEqual(Object.keys(mesh.morphTargetDictionary),['Startle','Blink','Delight']);
    const peaks=[0,0,0];
    for(const [name,duration] of Object.entries({Panic:840,Excited:680,Impact:560,LookBack:940,Celebrate:1320,Victory:1320})){
      const reaction={name,at:0,until:duration};
      for(let ms=0;ms<duration;ms+=40) {
        a.sample({...p,t:ms},name==='Victory'?{victory:ms}:{t:ms,reaction});
        a.body.updateMatrixWorld(true);
        mesh.skeleton.update();
        mesh.morphTargetInfluences.forEach((n,j)=>peaks[j]=Math.max(n,peaks[j]));
        for(let j=0;j<mesh.geometry.attributes.position.count;j++){
          mesh.getVertexPosition(j,v).applyMatrix4(mesh.matrixWorld);
          max=Math.max(max,v.length());
          clearance=Math.min(clearance,i?v.x:-v.x);
        }
      }
    }
    assert.ok(peaks.every(n=>n>0),String(peaks));
    a.dispose();
  }
  t.diagnostic(JSON.stringify({max,clearance}));
  assert.ok(max<.5 && clearance>0);
});

test('ART-004 real clips, result-only bomb, one opener, frozen lid, guard, expiry',async()=>{
  const art=await kit(), f=createFeedback(), p=createRun(), ball=new Group();
  const camera=new PerspectiveCamera(60,390/844,.04,62);
  ball.position.set(0,.5,0);
  camera.position.set(0,1.61,2.18);
  camera.rotation.x=-.293;
  const get=name=>art.root.getObjectByName(name);
  function at(t,target=null) {
    p.t=t;
    art.update(ball,camera,p.rewards,f.frame(p),target,true);
  }
  assert.equal(art.count,10);
  assert.equal(get('Pickup').getObjectByProperty('isInstancedMesh',true).count,7);
  assert.equal(get('Aura').getObjectByProperty('isInstancedMesh',true).count,6);
  at(0);
  assert.equal(get('result-bomb'),undefined);
  assert.ok(!get('mystery').visible);
  f.confirm({eventId:1,at:500,type:'item',object:'p28',result:'bomb'});
  at(500);
  assert.ok(get('mystery').visible && !get('result-bomb').visible);
  const lid=get('Lid'), closed=lid.position.clone();
  at(620);
  assert.ok(get('result-bomb').visible && !lid.position.equals(closed));
  const open=lid.position.clone();
  at(620);
  assert.ok(lid.position.equals(open));
  at(1000);
  const last=lid.position.clone();
  at(1100);
  assert.ok(lid.position.equals(last));
  at(1320);
  assert.ok(!get('mystery').visible && !get('result-bomb').visible);
  p.rewards.item='shield';
  p.rewards.burstAt=1400;
  at(1400);
  assert.ok(get('burst').visible && get('guard').visible);
  assert.equal(get('Guard').material.visible,false);
  assert.ok(get('Rim').visible);
  at(6400);
  assert.ok(!get('burst').visible && get('guard').visible);
  p.rewards.item='magnet';
  at(6500,new Vector3(1,1,-2));
  assert.ok(get('magnetpull').visible && !get('guard').visible);
  p.rewards.item=null;
  f.confirm({eventId:2,at:7100,type:'shield',obstacle:'04-1:1'});
  at(7100);
  assert.ok(get('guard').visible && !get('magnetpull').visible);
  at(7340);
  assert.ok(!get('guard').visible);
  art.dispose();
});

test('ART-004 single seed batch, native models and rolling R3 window',async t=>{
  const art=await kit();
  const [mall,scene,data,parts]=await Promise.all(['3/mall.glb','4/districts.glb','4/districts.json','4/burst.json']
    .map(path=>read('/assets/level-00'+path)));
  const level=createDistricts(mall.scene,scene.scene,data,parts,new PlaneGeometry(),new Texture(),()=>new Sprite());
  level.install(art);
  const seeds=level.root.getObjectByName('Seed'), state=createRun();
  assert.equal(seeds.material,art.seed.material);
  assert.equal(seeds.geometry.index.count/3,648);
  assert.ok(seeds.isInstancedMesh);
  assert.equal(level.root.getObjectByName('p8').scale.x,1);
  assert.equal(level.root.getObjectByName('p8').rotation.z,-14*Math.PI/180);
  assert.equal(level.root.getObjectByName('p28').getObjectByName('Lid').name,'Lid');
  assert.equal(level.root.getObjectByName('Bomb'),undefined);
  assert.equal(level.root.getObjectByName('p13').children[0].material,level.root.getObjectByName('p33').children[0].material);
  let peak=0;
  for(let frame=0;frame<=6000;frame++) {
    state.t=frame*1000/60;
    state.s=distanceAt(state.t);
    level.update(state,false,true);
    peak=Math.max(peak,seeds.count);
  }
  state.s=185.4;
  state.rewards.item='magnet';
  level.update(state,false,true);
  assert.ok(level.pullTarget);
  state.rewards.item=null;
  level.update(state,false,true);
  assert.equal(level.pullTarget,null);
  t.diagnostic('peak live seeds '+peak);
  assert.ok(peak>0 && peak<=64);
  level.dispose();
  art.dispose();
});

test('ART-004 live chase thresholds survive recoil without looping each frame',()=>{
  const p=createRun(), f=createFeedback(), seen=[];
  let last;
  while(p.status==='running') {
    for(const e of step(p,1000/60)) f.confirm(e);
    const {reaction}=f.frame(p);
    if(reaction && last!==reaction) seen.push(reaction.name);
    last=reaction;
  }
  assert.deepEqual(seen.filter(k=>k!=='Impact'),['LookBack','Panic']);
  assert.equal(seen.filter(k=>k==='Impact').length,p.hits);
});
