import * as T from 'three';
import {LAP,laneX,windowRows,windowSeeds,clamp,smooth} from '/v3/shared/race/course.mjs';
import {itemBadge} from '/v3/view/rewards.mjs';

function medal(type){
  const colors={chili:'#e13326',banana:'#f99816',lightning:'#6053ce',ram:'#13738a'};
  if(!colors[type]) return itemBadge(type);
  const c=document.createElement('canvas');c.width=c.height=128;
  const b=c.getContext('2d');
  b.beginPath();b.arc(64,64,56,0,Math.PI*2);
  b.fillStyle=colors[type];b.fill();
  b.lineWidth=8;b.strokeStyle='#fff3b5';b.stroke();
  const path={
    lightning:'M60 21L33 71H59L48 108L98 51H71L87 21Z',
    banana:'M89 30Q76 85 26 71Q47 114 95 77Q104 64 98 31Z',
    chili:'M81 38C62 29 63 67 27 94Q64 103 95 56Q100 38 81 38',
    ram:'M30 30L65 64L30 98L30 76L42 64L30 52ZM63 30L99 64L63 98L63 76L76 64L63 52Z'
  };
  b.fillStyle=type==='banana'?'#ffef52':'#fff7d3';
  b.fill(new Path2D(path[type]));
  if(type==='chili'){
    b.strokeStyle='#86ff94';b.lineCap='round';
    b.stroke(new Path2D('M75 35L95 48M85 40L97 26'));
  }
  const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;
  const sprite=new T.Sprite(new T.SpriteMaterial({map,depthWrite:false}));
  sprite.scale.setScalar(.67);
  return sprite;
}

// A single draw for the same pickup positions while the district GLB is in flight.
function baseSeeds(scene) {
  const batch=new T.InstancedMesh(new T.SphereGeometry(1,10,8),
    new T.MeshLambertMaterial({color:0xffae16,emissive:0x733400}),64);
  batch.frustumCulled=false;
  batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(batch);
  const matrix=new T.Matrix4();
  return ({s,x,y,rewards:r},visible)=>{
    batch.visible=visible;
    if(!visible) return;
    batch.count=0;
    for(const o of windowSeeds){
      const d=o.s-s;
      if(d<-.375) continue;
      if(d>40) break;
      const i=Number(o.id.slice(1))-1;
      if(!o.next && (r.collected[i>>>5] & (1<<(i&31)))) continue;
      const pull=r.item==='magnet'?smooth(1-d/3):0;
      const px=laneX(o.lane), h=o.height;
      const size=h>1 ? .48+.52*clamp((d-.55)/1.5) : 1;
      matrix.makeScale(.075*size,.14*size,.06*size);
      matrix.setPosition(px+pull*(x-px),h+pull*(y+.42-h),-d);
      batch.setMatrixAt(batch.count++,matrix);
    }
    batch.instanceMatrix.needsUpdate=true;
  };
}

function setup(scene,shell,ball,mice) {
  const rival=new T.Group();
  const shadow=new T.Mesh(new T.CircleGeometry(.52,24).rotateX(-Math.PI/2),
    new T.MeshBasicMaterial({color:0x4b221a,transparent:true,opacity:.23,depthWrite:false}));
  scene.add(rival,shadow);
  rival.add(shell);
  const pads=new Map();
  const drawSeeds=baseSeeds(scene);
  let installed=false;
  const point=new T.Vector3();
  function render(p,camera,districts,art) {
    const {other:q,t,s,intro}=p;
    drawSeeds(p,!districts && !intro);
    const H=districts?.H??(()=>0),floor=H(s);
    rival.visible=shadow.visible=false;
    if(q){
      const d=q.s-s;
      const same=Math.abs(q.x-p.x)<.77 && Math.abs(d)<.83;
      rival.visible=shadow.visible=intro || (d>-.56 && d<58 && !same);
      rival.position.set(q.x,H(q.s)-floor+q.y+.5*q.height/.85,-d);
      rival.scale.y=q.height/.85;
      shadow.position.set(q.x,H(q.s)-floor+.025,-d);
      shell.material.uniforms.roll.value=q.s*2;
      shell.material.uniforms.power.value=t-q.loot.burstAt<5000?1:q.loot.item==='shield'?-1:0;
      shell.material.uniforms.damage.value=(5-q.hp)/4;
      shell.material.uniforms.impact.value=clamp(1-(t-q.hitAt)/260);
    }
    for(let i=0;i<2;i++){
      const m=mice[i],parent=i===p.i?ball:rival;
      if(m.body.parent!==parent) parent.add(m.body);
      m.body.position.x=0;
      if(m.sample) {
        m.body.rotation.y=intro?0:Math.PI;
        m.body.scale.setScalar(.183);
        if(i!==p.i && rival.visible) m.sample(q);
      }
    }
    if(intro){
      camera.position.set(0,1.06,Math.max(2.25,2.43/camera.aspect));
      camera.rotation.set(-.59/camera.position.z,0,0);
      camera.fov=52;
      camera.updateProjectionMatrix();
    }
    if(art && !installed){
      // Drop temporary badges once so visible pads can acquire their models.
      for(const group of pads.values()) for(const obj of group) {
        obj.removeFromParent();
        obj.material.map.dispose();
        obj.material.dispose();
      }
      pads.clear();
      installed=true;
    }
    for(const group of pads.values()) for(const obj of group) obj.visible=false;
    function place(type,lane,at,y){
      if(!pads.has(type)) pads.set(type,[]);
      const group=pads.get(type);
      let obj=group.find(o=>!o.visible);
      if(!obj) {
        obj=art?.model(type)??medal(type);
        if(type==='magnet') obj.rotation.z=-.245;
        scene.add(obj);group.push(obj);
      }
      obj.position.set(laneX(lane),H(at)-floor+y,s-at);
      obj.visible=!intro;
    }
    for(const o of p.pads) place(o.type,o.lane,o.s,.75+.05*Math.sin(t*.005));
    for(const o of p.hazards) if(o.s!=null && o.s>s-.4 && o.s<s+44) place('banana',o.lane,o.s,.29);
    // Keep status available even when a side-by-side ball is outside the camera.
    point.copy(rival.position).project(camera);
    p.onScreen=rival.visible && Math.abs(point.x)<.97 && Math.abs(point.y)<.97;
  }
  return {render};
}
export const race={lap:LAP,rows:windowRows,seeds:windowSeeds,setup};
