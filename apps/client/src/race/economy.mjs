// Low GPU tier. Project the original meshes baked by tools/race/bake.py
// with the same chase camera and the live race coordinates.
import {speedAt,getLayout} from '/v3/shared/levels/index.mjs';
import {previewBox} from '/v3/reward-hud.mjs';
import {LAP,clamp,smooth,laneX,windowRows,windowSeeds} from '/v3/shared/race/course.mjs';
import {lightView} from '/v3/view/light.mjs';

const atlas=new Image(),items=new Image();
atlas.src=new URL('./sprint.webp',import.meta.url);
items.src='/v3/art/art-004.webp';
const icons={magnet:1,shield:3,mystery:4};
const badges={chili:['#c32c26','辣'],banana:['#d57a12','蕉'],lightning:['#6950b7','电'],
  ram:['#13738a','撞'],magnet:['#c32c26','磁'],shield:['#177fbe','盾'],mystery:['#7240a8','?']};
let tiles,zones,moving;
fetch('/v3/assets/level-004/districts.json').then(r=>r.json()).then(d=>{
  if(d.digest!==getLayout().digest) return;
  tiles=d.tiles;zones=d.zones;
  moving=new Map(d.dynamic.map(o=>[o.row+':'+o.lane,o]));
}).catch(()=>{}); // The starter mesh and the collision rows don't require this download.
function H(s){
  if(!tiles) return 0;
  const at=(s+LAP)%LAP;
  const [center,a,b]=tiles[Math.floor(at/6)+1];
  return a+(b-a)*clamp((at-center+3)/6);
}
const pairs=[[0,11],[2,3],[4,5],[6,7]];
const cream='#fff4c6';
const arrows={wall:'×',low:'↑',bar:'↓'};
const colors={wall:'#95492f',low:'#eb5e26',bar:'#087e72'};
export function economy(canvas,invalidate=()=>{}){
  if(!atlas.complete) atlas.addEventListener('load',invalidate,{once:true});
  const c=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  let w=0,h=0,sky,starter;
  function sprite(n,x,y,size){
    c.drawImage(atlas,(n%6)*192,Math.floor(n/6)*192,192,192,x-size/2,y-size/2,size,size);
  }
  function oval(x,y,rx,ry,fill,line,width){
    c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);
    if(fill){c.fillStyle=fill;c.fill();}
    if(line){c.strokeStyle=line;c.lineWidth=width;c.stroke();}
  }
  function mark(label,x,y,size){
    c.fillStyle=cream;
    c.font='900 '+Math.round(size)+'px sans-serif';
    c.textAlign='center';c.textBaseline='middle';
    c.fillText(label,x,y);
  }
  function icon(type,x,y,size){
    const i=icons[type];
    if(i && items.naturalWidth){
      c.drawImage(items,i*192,0,192,192,x-size/2,y-size/2,size,size);
    }else{
      const [color,label]=badges[type]??badges.mystery;
      oval(x,y,size*.43,size*.43,color,cream,size*.04);
      mark(label,x,y,size*.46);
    }
  }
  function strip(a,b,left,right,color){
    c.fillStyle=color;c.beginPath();
    c.moveTo(a.x+left*a.k,a.y);c.lineTo(a.x+right*a.k,a.y);
    c.lineTo(b.x+right*b.k,b.y+1);c.lineTo(b.x+left*b.k,b.y+1);
    c.closePath();c.fill();
  }
  function render(p,dt,panel,won,fx){
    if(!atlas.naturalWidth){
      starter??=lightView(canvas);
      return starter.render(p,dt,panel,won,fx);
    }
    const width=canvas.clientWidth,height=canvas.clientHeight;
    if(!(width && height)) return;
    if(w!==width || h!==height){
      w=width;h=height;
      const scale=Math.min(1,Math.sqrt(290000/(w*h)));
      canvas.width=w*scale;canvas.height=h*scale;
      c.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
      sky=c.createLinearGradient(0,0,0,h*.62);
      sky.addColorStop(0,'#88cddd');sky.addColorStop(.52,'#ffedc6');sky.addColorStop(1,'#996444');
    }
    c.fillStyle=sky;c.fillRect(0,0,w,h);
    const {s,t,rewards:r,other:q,intro}=p;
    const aspect=w/h,u=(speedAt(t)-8)/6.4;
    const cameraX=intro?0:p.x*Math.max(.35,1-Math.max(0,aspect-.56)*.69);
    const cameraY=(intro?1.06:1.61+.15*p.y)+H(s);
    const distance=intro?Math.max(2.25,2.43/aspect):Math.max(1.8+.48*clamp((.54-aspect)*4),.98/aspect);
    const tilt=intro?.59/distance:.293-.047*u,cos=Math.cos(tilt),sin=Math.sin(tilt);
    const focal=h*.5/Math.tan((intro?52:60+12*u)*Math.PI/360);
    function point(at,x=0,y=0){
      const z=distance+at-s,dy=H(at)+y-cameraY;
      const k=focal/Math.max(.25,z*cos-dy*sin);
      return {x:w/2+(x-cameraX)*k,y:h/2-(dy*cos+z*sin)*k,k};
    }
    const start=Math.floor(s/3)*3;
    for(let at=start+42;at>=start-3;at-=3){
      const a=point(at+3),b=point(Math.max(at,s-1.5));
      if(a.y>h) break;
      const odd=at%6!==0;
      strip(a,b,-12,12,odd?'#bb8255':'#bd8556');
      strip(a,b,-2.04,2.04,odd?'#efbb80':'#f6c68c');
      for(const side of [-1,1]){
        const x=side*.625;
        strip(a,b,x-.02,x+.02,cream);
        strip(a,b,side*1.91,side*2.06,odd?'#ef8842':'#20887d');
      }
      if(!odd || at<s-2) continue;
      const local=(at+LAP)%LAP;
      const zone=Math.max(0,zones?.findIndex(z=>local>=z.from && local<z.to)??0);
      for(const side of [-1,1]){
        const shop=point(at,side*4.54);
        const size=shop.k*4.9;
        if(shop.x+size/2<0 || shop.x-size/2>w) continue;
        oval(shop.x,shop.y,size*.47,size*.05,'#65351d55');
        sprite(pairs[zone][(Math.floor(local/6)+(side===1?1:0))%2],shop.x,shop.y-size*.46,size);
      }
    }
    const objects=[],preview=[];
    for(const row of windowRows){
      if(row.end<s-.375) continue;
      if(row.start>s+72) break;
      if(preview.length<3 && row.start-s-.375<=15.84*(row.at-row.readAt)/1000) preview.push(row);
      for(let j=0;j<3;j++){
        const kind=row.lanes[j],key=row.id+':'+j;
        if(!kind || r.broken[key]!=null)continue;
        const m=moving?.get(key);
        if(m && p.lead<m.fromS)continue;
        const fade=m?smooth((m.lockS-p.lead)/(m.lockS-m.fromS)):0;
        const x=laneX(j),at=row.start;
        const n=m?.mesh==='Handcart'?16:m?.mesh==='Oranges'?15:kind==='low'?13:kind==='bar'?14:12;
        objects.push({at,x:fade?x+(m.fromX-x)*fade:x,y:fade?m.fromY*fade:0,n,kind});
      }
    }
    if(!intro)for(const o of windowSeeds){
      if(o.s<s-.375)continue;
      if(o.s>s+36)break;
      const i=Number(o.id.slice(1))-1;
      if(!o.next && (r.collected[i>>>5] & (1<<(i&31)))) continue;
      const pull=r.item==='magnet'?smooth(1-(o.s-s)/3):0,x=laneX(o.lane);
      objects.push({at:o.s,x:x+(p.x-x)*pull,y:o.height+(p.y+.42-o.height)*pull,n:17});
    }
    for(const o of p.pads) objects.push({at:o.s,x:laneX(o.lane),y:.75,type:o.type});
    for(const a of p.hazards) if(a.s!=null && a.s>s-.4 && a.s<s+42)
      objects.push({at:a.s,x:laneX(a.lane),y:.29,type:'banana'});
    function ball(b){
      const g=point(b.s,b.x),low=clamp((.85-b.height)/.51);
      const {x,y,k}=point(b.s,b.x,b.y+.5*(1-.6*low));
      const radius=k*.5;
      const bright=t-b.loot.burstAt<5000;
      oval(g.x,g.y,k*.49,k*.105,'#58280e60');
      oval(x,y,radius,radius*(1-.6*low),bright?'#ffd44466':'#92e9ff50',
        bright?'#ffe051':b.loot.item==='shield'?'#18dedd':'#ecffff',Math.max(1,k*.017));
      const idx=intro?5:b.y>.02?4:Math.floor(t/83)%4;
      c.save();c.translate(x,y);c.scale(1,1-.6*low);
      sprite(18+6*b.i+idx,0,k*.07,k*.69);
      oval(-k*.22,-k*.32,k*.082,k*.028,'#ffffffcf');
      if(t-b.hitAt<260)oval(0,0,radius,radius,'#f7563333','#ffa282',k*.035);
      c.restore();
    }
    p.onScreen=false;
    if(q){
      const d=q.s-s,peer=point(q.s,q.x,q.y+.5);
      p.onScreen=intro || (d>-.56 && d<42 && (Math.abs(q.x-p.x)>=.77||Math.abs(d)>=.83)
        && peer.x>0 && peer.x<w && peer.y>0 && peer.y<h);
      if(p.onScreen) objects.push({at:q.s,player:q});
    }
    objects.push({at:p.s,player:p});
    objects.sort((a,b)=>b.at-a.at);
    for(const o of objects){
      if(o.player){ball(o.player);continue;}
      const {x,y,k}=point(o.at,o.x,o.y);
      if(o.type){icon(o.type,x,y,.72*k);continue;}
      if(o.n===17){sprite(17,x,y,k*.3);continue;}
      const high=o.kind==='low'?.55:2.1,base=o.kind==='bar'?.5:0;
      const size=k*(o.kind==='low'?1.25:high-base+.06);
      if(o.at-s<.37)c.globalAlpha=.18;
      sprite(o.n,x,y-k*(high+base)/2,size);
      c.globalAlpha=1;
    }
    if(intro) return;
    if(fx?.opened?.box && fx.t-fx.opened.at<820){
      icon(fx.opened.result,p.x>0?w*.16:w*.84,h*.63,Math.min(w*.2,h*.15));
    }
    preview.reverse().forEach((row,i)=>row.lanes.forEach((kind,j)=>{
      if(r.broken[row.id+':'+j]!=null) kind=null;
      const x=previewBox.left+26*j,y=previewBox.top+24*i;
      c.fillStyle=colors[kind]??'#204047cc';c.fillRect(x,y,25,23);
      mark(arrows[kind]??'·',x+12,y+12,17);
    }));
  }
  return {render};
}
