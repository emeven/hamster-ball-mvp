import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {GLTFLoader} from '../../apps/client/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import {Texture,PlaneGeometry,Sprite,Matrix4} from '../../apps/client/node_modules/three/build/three.module.js';
import {getRows,getLayout,distanceAt} from '../../packages/shared/src/runner/levels/index.mjs';
import {createRun} from '../../packages/shared/src/runner/sim/index.mjs';
import {createDistricts} from '../../apps/client/src/runner/view/districts.mjs';

const bytes=path=>readFile(new URL('../../apps/client/public/assets/level-00'+path,import.meta.url));
const data=JSON.parse(await bytes('4/districts.json'));
const burst=JSON.parse(await bytes('4/burst.json'));
const loader=new GLTFLoader();
loader.register(()=>({name:'geometry',loadTexture:async()=>new Texture()}));
async function library(path) {
  const b=await bytes(path);
  return (await loader.parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'')).scene;
}
const mall=await library('3/mall.glb'), scene=await library('4/districts.glb');
const build=()=>createDistricts(mall,scene,data,burst,new PlaneGeometry(),new Texture(),()=>new Sprite());

test('R3 15 s, all tile seams and locked dynamic collision proxies',()=>{
  const {H,root,update}=build(), state=createRun();
  const matrix=new Matrix4();
  assert.equal(data.digest,getLayout().digest);
  assert.equal(scene.children.length,63);
  assert.equal(data.dynamic.length,14);
  assert.equal(data.motions.length,59);
  for(const [s,a,b] of data.tiles) {
    assert.ok(Math.abs(H(s-3)-a)<1e-6 && Math.abs(H(s+3)-b)<1e-6);
    assert.ok(Math.abs(H(s)-(a+b)/2)<1e-6);
  }
  for(let t=0;t<=15000;t+=50) {
    update({...state,t,s:distanceAt(t)},false,true);
    assert.equal(root.position.z,distanceAt(t));
    assert.ok(root.getObjectByName('Track_6').visible);
    assert.ok(!root.getObjectByName('RoofRail_6'));
  }
  for(const m of data.dynamic){
    const row=getRows().find(row=>row.id===m.row);
    assert.equal(row.lanes[m.lane],m.mesh==='Oranges'?'low':'wall');
    assert.ok(row.start-m.lockS>39.6);
    const at=(row.start+row.end)/2;
    for(const s of [m.lockS-3,m.lockS,row.start-.5]){
      update({...state,s},false,true);
      const obj=root.getObjectByName(m.mesh);
      assert.ok(obj.visible,[m.row,m.mesh,s,at,row.start-s].join());
      if(s<m.lockS) continue;
      assert.ok(Array.from({length:obj.count},(_,i)=>{
        obj.getMatrixAt(i,matrix);
        const e=matrix.elements;
        return Math.abs(e[14]+at)<.0001 && Math.abs(e[12]-(m.lane-1)*1.25)<.0001 &&
          Math.abs(e[13]-H(at))<.0001 && Math.abs(e[10]-(row.end-row.start))<.0001;
      }).some(Boolean));
    }
    const key=m.row+':'+m.lane;
    state.rewards.broken[key]=0;
    for(const t of [70,180,360]){
      update({...state,s:at,t},false,true);
      assert.equal(root.getObjectByName(m.mesh+'Bit0').visible,t<360);
    }
  }
});

test('R3 instanced window across all districts, rewind and finish',t=>{
  const {root,update,dispose}=build(), state=createRun();
  for(const compact of [true,false]){
    const times=[];
    let triangles=0,draws=0,instances=0;
    for(let frame=0;frame<=6000;frame++){
      const at=frame*1000/60, s=distanceAt(at);
      state.rewards.dominoAt=s>=660?66000:null;
      const start=performance.now();
      update({...state,t:at,s},false,compact);
      times.push(performance.now()-start);
      let count=0,tris=0,calls=0;
      for(const obj of root.children) if(obj.visible && obj.isInstancedMesh){
        assert.ok(obj.count<=obj.instanceMatrix.count);
        count+=obj.count;
        calls++;
        tris+=obj.count*obj.geometry.index.count/3;
      }
      draws=Math.max(draws,calls);
      triangles=Math.max(triangles,tris);
      instances=Math.max(instances,count);
    }
    assert.ok(instances<220);
    assert.ok(draws<48);
    t.diagnostic(JSON.stringify({compact,triangles,draws,instances,cpuP95:times.sort((a,b)=>a-b)[5700]}));
  }
  const cart=root.getObjectByName('ShoppingCart');
  assert.equal(cart.visible,false);
  update({...state,t:100000,s:1105},true,true);
  assert.ok(cart.visible && root.getObjectByName('EarArch').visible);
  update(state,false,true);
  assert.equal(cart.visible,false);
  dispose();
});
