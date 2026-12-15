import * as T from 'three';
import {distanceAt} from '@hamster/shared/src/runner/levels/index.mjs';

// Near-to-far lane map. The player reaches the bottom row first.
// Reveals the authored sequence even when another crate completely masks it.
export function preview(camera) {
  const page=document.createElement('canvas');
  page.width=288;
  page.height=256;
  const ctx=page.getContext('2d'), map=new T.CanvasTexture(page);
  map.colorSpace=T.SRGBColorSpace;
  const sign=new T.Sprite(new T.SpriteMaterial({map,depthTest:false,depthWrite:false,fog:false}));
  sign.renderOrder=5;
  sign.center.set(0,1);
  camera.add(sign);
  let last='';
  function update(rows,s,width,height){
    const next=rows.filter(row=>row.end>s-.375 && s>=distanceAt(row.readAt)).slice(0,3);
    sign.visible=next.length>0;
    if(!sign.visible)return;
    const frame=2*Math.tan(camera.fov*Math.PI/360);
    const scale=Math.min(108,width*.235,height*.2)/height*frame;
    sign.scale.set(scale,scale*256/288,1);
    sign.position.set(-.47*camera.aspect*frame,frame*(.5-Math.max(.112,63/height)),-1);
    const id=next.map(r=>r.id).join();
    if(last===id)return;
    last=id;
    ctx.clearRect(0,0,288,256);
    const fill=(x,y,w,h,r,color)=>{
      ctx.fillStyle=color;
      ctx.beginPath();
      ctx.roundRect(x,y,w,h,r);
      ctx.fill();
    };
    fill(0,0,288,next.length*76+18,26,'#103441e8');
    next.reverse().forEach(({lanes},i)=>{
      lanes.forEach((k,j)=>{
        const x=56+j*88,y=47+i*76;
        ctx.globalAlpha=i===next.length-1?1:.82;
        fill(x-39,y-33,78,66,13,({wall:'#98412f',low:'#fa6828',bar:'#0589a0'})[k]||'#3b6367');
        ctx.strokeStyle='#fff3dc';
        ctx.lineWidth=10;
        ctx.lineJoin=ctx.lineCap='round';
        ctx.beginPath();
        if(k==='wall'){
          ctx.moveTo(x-13,y-13);ctx.lineTo(x+13,y+13);
          ctx.moveTo(x+13,y-13);ctx.lineTo(x-13,y+13);
        } else if(k){
          const dir=k==='bar'?1:-1;
          ctx.moveTo(x-19,y-dir*10);ctx.lineTo(x,y+dir*10);ctx.lineTo(x+19,y-dir*10);
        } else {
          ctx.arc(x,y,6,0,Math.PI*2);
        }
        ctx.stroke();
      });
    });
    ctx.globalAlpha=1;
    map.needsUpdate=true;
  }
  return {update,dispose(){map.dispose();sign.material.dispose();}};
}
