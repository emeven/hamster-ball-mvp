import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {GLTFLoader} from '../../apps/client/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import {Texture,PlaneGeometry,Matrix4} from '../../apps/client/node_modules/three/build/three.module.js';
import {getRows,getFinish,getLayout,distanceAt} from '../../packages/shared/src/runner/levels/index.mjs';
import {createMall} from '../../apps/client/src/runner/view/mall.mjs';

const asset=file=>readFile(new URL('../../apps/client/public/assets/level-003/'+file,import.meta.url));
const data=JSON.parse(await asset('layout.json'));
const loader=new GLTFLoader();
// Use real GLB geometry. Browser coverage checks embedded texture decoding.
loader.register(()=>({name:'cpu-test',loadTexture:async()=>new Texture()}));
const bytes=await asset('mall.glb');
const {scene}=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
const close=(a,b)=>assert.ok(Math.abs(a-b)<.0001,a+' vs '+b);

test('A3-E library, 15s preview and full snapshot match the shared route',()=>{
  assert.deepEqual(data.layout,getLayout());
  assert.deepEqual(data.rows,getRows());
  assert.equal(data.preview.endU,distanceAt(15000));
  assert.deepEqual(data.preview.rows,getRows().filter(r=>r.start<126).map(r=>r.id));
  assert.equal(scene.children.length,13);
  assert.equal(new Set(scene.children.map(m=>m.material)).size,1);
  for(const [name,bottom,top] of [['Crate',0,2.1],['BiscuitBox',0,.55],['Clearance',.5,2.142]]){
    const mesh=scene.getObjectByName(name);
    assert.ok(mesh.geometry.attributes.color);
    const {min,max}=mesh.geometry.boundingBox;
    close(min.y,bottom); close(max.y,top);
    close(min.x,-.625); close(max.x,.625);
    close(min.z,-.5); close(max.z,.5);
  }
});

test('sliding window, active lanes, fade boundaries, rewind and confirmed win',t=>{
  const plane=new PlaneGeometry(),texture=new Texture();
  const mall=createMall(scene,{...data,rows:[]},plane,texture);
  const {root,update}=mall;
  const mesh=name=>root.getObjectByName(name);
  const m=new Matrix4();
  const stats=[];
  for(const compact of [true,false]){
    let calls=0,triangles=0;
    for(let frame=0;frame<=6000;frame++){
      const s=distanceAt(frame*1000/60);
      update({s,mode:'full'},false,compact);
      assert.equal(root.position.z,s);
      assert.equal(mesh('ShoppingCart').count,0);
      assert.ok(mesh('Track_6').count<=11);
      let draws=0,tris=0;
      for(const batch of root.children){
        assert.ok(batch.count<=batch.instanceMatrix.count);
        if(!batch.visible) continue;
        draws++;
        tris+=batch.geometry.index.count/3*batch.count;
      }
      calls=Math.max(calls,draws);
      triangles=Math.max(triangles,tris);
    }
    stats.push({compact,calls,triangles});
  }
  t.diagnostic(JSON.stringify(stats));
  for(const mode of ['full','sample','drill']){
    const finish=getFinish(mode);
    for(const row of getRows(mode)){
      for(const offset of [.371,.369,-.1,.5]){
        const s=row.start-offset;
        update({mode,s},false,true);
        for(let i=0;i<3;i++){
          const kind=row.lanes[i];
          if(!kind) continue;
          const batch=mesh(data.space.obstacleMeshes[kind]+(offset<.37?'-fade':''));
          let found=false;
          for(let j=0;j<batch.count;j++){
            batch.getMatrixAt(j,m);
            const z=m.elements[14];
            if(Math.abs(z+(row.start+row.end)/2)>.0001 || m.elements[12]!==1.25*(i-1)) continue;
            close(m.elements[10],row.end-row.start);
            found=true;
          }
          assert.ok(found,mode+' '+row.id+' lane '+i);
        }
      }
    }
    update({mode,s:finish},false,true);
    assert.equal(mesh('ShoppingCart').count,0);
    update({mode,s:finish},true,true);
    assert.equal(mesh('ShoppingCart').count,1);
    mesh('ExitPortal').getMatrixAt(0,m);
    close(m.elements[14],-finish);
    update({mode,s:0},false,true);
    assert.equal(mesh('ShoppingCart').count,0);
    if(mode==='drill') assert.equal(mesh('contacts').count,0);
  }
  mall.dispose(); plane.dispose(); texture.dispose();
});
