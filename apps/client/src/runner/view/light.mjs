import {previewBox} from '../reward-hud.mjs';
import {pickups} from '@hamster/shared/src/runner/sim/rewards.mjs';
import {getRows,distanceAt} from '@hamster/shared/src/runner/levels/index.mjs';

// 2D perspective view for software-only GPUs. No independent gameplay clock.
export function lightView(canvas) {
  const c = canvas.getContext('2d',{alpha:false});
  const mint='#087f76', cream='#fff5d8', red='#ed5b34';
  // Offline projections of the same six GLBs for devices without WebGL.
  const sheet=new Image();
  sheet.src=new URL('../art/art-004.webp',import.meta.url).href;
  const cell={seed:0,magnet:1,double:2,shield:3,mystery:4,bomb:5,open:6};
  const boxes=new Set(pickups.items.filter(o=>o.type==='mystery').map(o=>o.id));
  function item(type,x,y,size) {
    if(cell[type]==null || !sheet.naturalWidth) return false;
    c.drawImage(sheet,cell[type]*192,0,192,192,x-size/2,y-size/2,size,size);
    return true;
  }
  function box(x,y,w,h,color,r=0) {
    c.fillStyle=color;
    if (!r) return c.fillRect(x,y,w,h);
    c.beginPath(); c.roundRect(x,y,w,h,r); c.fill();
  }
  function oval(x,y,rx,ry,color,stroke) {
    c.beginPath(); c.ellipse(x,y,rx,ry,0,0,Math.PI*2);
    c.fillStyle=color; c.fill();
    if(stroke){c.strokeStyle=stroke;c.lineWidth=2;c.stroke()}
  }
  function mouse(x,color,t) {
    c.save();
    c.translate(x,5+Math.sin(t)*2);
    for (const side of [-1,1]) {
      oval(8*side,16+side*Math.cos(t)*4,5,4,'#ea8971');
      oval(side*12,-17,7,7,color);
      oval(side*12,-17,4,4,'#f6a88b');
    }
    oval(0,6,15,14,color);
    oval(0,11,4,4,cream);
    if(x<0) {
      box(-16,-3,32,7,mint,3);
      box(-20,0,8,14,mint,3);
    }
    oval(0,-8,17,14,color);
    c.restore();
  }
  let ballX,ballY;
  return {projection:()=>({ballX,ballY,camera:null,fov:null}),render(state,dt,panel,won,fx){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w || !h) return;
    if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h}
    const {x,y,t,s,mode,gap,maxGap,hp}=state;
    const mid=w/2, road=Math.min(w*.23,h*.32), top=h*.18;
    const scale=d=>road/(1+Math.max(-1,d)*.18);
    const floor=d=>top+h*.68*scale(d)/road;
    box(0,0,w,h,'#b8e7ee');
    box(0,top,w,h,'#ffc88b');
    for(let i=14;i>=0;i--){
      const d=i*2-s%2,a=scale(d),b=floor(d);
      for(const side of [-1,1]){
        const u=mid+a*(side===1?1.9:-3.7);
        box(u,b-3*a,1.8*a,3*a,i%2?'#ffd698':'#f7ac67');
        box(u+.16*a,b-1.72*a,1.5*a,1.72*a,'#40767a');
        for(let j=0;j<6;j++)
          box(u+j*.3*a,b-2*a,.31*a,.52*a,j%2?cream:i%3?mint:red,3);
        box(mid+side*a*1.92-a*.1,b-a*.08,a*.2,a*.23,i%2?cream:mint);
        box(mid+side*a*.625-a*.019,b,.038*a,a*.29,cream);
      }
    }
    const ratio=fx?.ratio ?? gap/maxGap;
    if(ratio<=.5) oval(mid,h,road*2,h*(.04+.22*(1-ratio)),'#502d3977');
    const r=state.rewards;
    const rows=(state.race?.rows??getRows(mode)).filter(row=>(r ? row.start-.375-s<=15.84*(row.at-row.readAt)/1000 :
      s>=distanceAt(row.readAt)) && row.end>=s-.375).map(row=>({...row,lanes:row.lanes.map(
        (k,i)=>r?.broken[row.id+':'+i]!=null?null:k)}));
    for(const row of [...rows].reverse()){
      const d=row.start-s, a=scale(d), b=floor(d);
      for(const [i,k] of row.lanes.entries()){
        if(!k) continue;
        const left=mid+1.25*a*(i-1)-a*.52;
        const up=k==='bar'?1.22:k==='wall'?1.7:.55;
        const high=k==='bar'?.72:up;
        box(left,b-a*up,1.04*a,a*high,k==='bar'?mint:k==='wall'?'#95492f':red,a*.07);
        c.fillStyle=cream;c.font='bold '+Math.max(12,a*.46)+'px sans-serif';
        c.textAlign='center';c.textBaseline='middle';
        c.fillText(k==='bar'?'↓':k==='wall'?'×':'↑',left+a*.52,b-a*(up-high*.5));
      }
    }
    if(r) for(const list of [state.race?.seeds??pickups.seeds,state.pads??pickups.items]) for(const o of list){
      const d=o.s-s;
      if(d>36) break;
      if(d<-.375 || r.taken.includes(o.id)) continue;
      const n=Number(o.id.slice(1))-1;
      if(!o.type && !o.next && r.collected[n>>>5]&(1<<(n&31))) continue;
      const a=scale(d),pull=!o.type && r.item==='magnet'?Math.max(0,Math.min(1,1-d/3)):0;
      const cx=mid+a*(1.25*(o.lane-1)*(1-pull)+x*pull);
      const cy=floor(d)-a*((o.height??.75)*(1-pull)+(y+.42)*pull);
      if(item(o.type??'seed',cx,cy,a*(o.type ? .88 : .29))) continue;
      if(!o.type) oval(cx,cy,.071*a,.12*a,'#ffbc15',cream);
      else {
        oval(cx,cy,a*.31,a*.31,mint,cream);
        c.fillStyle=cream;c.textAlign='center';c.textBaseline='middle';
        c.font='bold '+Math.max(10,a*.3)+'px sans-serif';
        c.fillText(({magnet:'磁',shield:'盾',double:'×2',mystery:'?',ram:'撞',lightning:'电',banana:'蕉',chili:'辣'})[o.type],cx,cy);
      }
    }
    if(state.other) {
      const peer=state.other,d=peer.s-s;
      if(d>=-.1 && d<36 && (d>.7 || Math.abs(x-peer.x)>.75)) {
        const a=scale(d),cx=mid+peer.x*a,cy=floor(d)-a*(peer.y+peer.height/.85*.5);
        c.save();
        c.translate(cx,cy);
        c.scale(a/100,a*peer.height/85);
        oval(0,0,49,49,'#ffcf7766',peer.loot.item==='shield'?mint:cream);
        mouse(0,state.i? '#ec9c38':cream,t*.024);
        c.restore();
      }
      for(const hazard of state.hazards) {
        if(hazard.s==null || hazard.s<s || hazard.s-s>36) continue;
        const a=scale(hazard.s-s), cx=mid+a*(hazard.lane-1)*1.25;
        oval(cx,floor(hazard.s-s)-a*.08,.35*a,.1*a,'#ffcd37',red);
      }
    }
    const sidePanel=panel && panel.right<w*.66;
    const X=panel?(sidePanel?mid+panel.right/2:mid):mid+x*road;
    const Y=panel?(sidePanel?h*.65:panel.top*.61):floor(0);
    const size=panel?(sidePanel?h*.38:Math.max(40,panel.top-72)):road;
    const squash=state.height/.85;
    oval(X,Y,size*.54,size*.10,'#8a371941');
    c.save();
    ballX=X; ballY=Y-size*(squash/2+y);
    c.translate(ballX,ballY);
    c.scale(size/100,size*squash/100);
    oval(0,0,49,49,'#90e4f475',cream);
    if(state.i!==1) mouse(state.race?0:-18,'#ec9c38',t*.024);
    if(state.i!==0) mouse(state.race?0:18,cream,t*.024+2);
    oval(-17,-32,10,4,'#ffffffde');
    if(hp<5) {
      c.strokeStyle=cream;c.lineWidth=1.5;
      c.beginPath();c.moveTo(42,-24);c.lineTo(32,-18);c.lineTo(40,-14);c.lineTo(40-(5-hp)*6,-5);c.stroke();
    }
    c.restore();
    if(fx && !panel) {
      const ring=(radius,color)=>{
        c.beginPath();
        c.ellipse(ballX,ballY,size*radius,size*radius*squash,0,0,2*Math.PI);
        c.strokeStyle=color;c.lineWidth=3;c.stroke();
      };
      if(fx.burst) ring(.56,fx.age<4000?'#ffd551':'#fff4ce');
      if(r?.item==='shield') ring(.52,'#53ffea');
      else if(fx.t-fx.brokenAt<240) ring(.52+(fx.t-fx.brokenAt)/1000,'#a0fffd');
      if(fx.opened && (fx.opened.box??boxes.has(fx.opened.object))) {
        const age=fx.t-fx.opened.at, unit=Math.min(w*.13,h*.12);
        const bx=x>0?w*.16:w*.84,by=h*.65;
        item(age<80?'mystery':'open',bx,by,unit*(age<80?1:2));
        if(age>=80) item(fx.opened.result,bx+unit*.45,by-unit*Math.min(1.3,age/230),unit);
      }
    }
    if(state.intro)return;
    rows.slice(0,3).forEach((row,i)=>{
      row.lanes.forEach((k,l)=>{
        const px=(r?previewBox.left:10)+l*27,py=(r?previewBox.top:86)+(Math.min(3,rows.length)-1-i)*25;
        box(px,py,26,24,k==='bar'?mint:k==='low'?red:k?'#98412f':'#173b44cc',4);
        c.fillStyle=cream;c.textAlign='center';c.textBaseline='middle';
        c.font='bold 18px sans-serif';
        c.fillText(k==='bar'?'↓':k==='low'?'↑':k?'×':'·',px+13,py+12);
      });
    });
  }};
}
