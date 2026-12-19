import {createState,step} from '../sim/index.mjs';
import {speedAt,distanceAt} from '../levels/index.mjs';
import {comboFactor} from '../sim/rewards.mjs';
import {rules as R,LAP,rows,seeds,items,forks,key,lapAt,local,laneAt,laneX,
  itemAt,unbox,catchUp,clamp,smooth} from './course.mjs';

const empty={rows:[],finish:Infinity};
const active=p=>p.t-p.loot.burstAt<R.boost;
const protectedNow=p=>p.t-p.loot.burstAt<R.boost+500 || p.t<p.invulnerableUntil;
export function racer(i) {
  const lane=i?1:-1;
  return {...createState('full',R.cartGap),i,x:lane*1.25,lastLane:lane,target:lane,
    cleanUntil:0,slowUntil:0,chiliUntil:0,catchRate:0,ack:0,
    seed:0,pad:0,fork:0,path:null,hitRow:false,spent:[],row:0,
    loot:{score:0,combo:0,seeds:0,energy:0,bursts:0,burstAt:-10000,item:null,expires:0,
      collected:Array(7).fill(0)}};
}
export function startRace({solo=false}={}) {
  return {t:0,players:solo?[racer(0)]:[racer(0),racer(1)],cart:-R.cartGap,claims:{},broken:{},
    domino:{},attacks:[],serial:0,events:[],result:null};
}
function emit(w,p,type,fields={}) {
  const id=++w.serial;
  w.events.push({id,at:w.t,i:p.i,type,...fields});
  return id;
}

// Reuse the approved steering, reversal and vertical integrator unmodified.
// It has no race pickups, track, cart or finish. Forward motion belongs to
// the shared world. This function also runs on the predicting client.
export function drive(p,ms,actions=[]) {
  const {s,gap,hp,hitAt,speed}=p;
  p.gap=8; p.hp=5; p.hitAt=-10000;
  const events=step(p,ms,actions,empty);
  Object.assign(p,{s,gap,hp,hitAt,speed});
  return events;
}
export function pace(p,behind) {
  const t=p.t;
  const soft=smooth((p.gap-R.leadSoft)/(R.leadLimit-R.leadSoft));
  const boost=active(p);
  p.catchRate=catchUp(behind);
  const bonus=Math.max(t<p.chiliUntil ? .12 : 0,t<p.cleanUntil ? .035 : 0);
  // Only velocity is regulated. Never clamp the two distances or move the
  // cart. A burst always grants its full 10%, even at the top of the band.
  const gain=boost ? .10 : (bonus+p.catchRate)*(1-soft)-soft*.08;
  const loss=.42*(1-smooth((t-p.hitAt)/R.recovery));
  const slow=t<p.slowUntil&&!boost ? .26 : 0;
  return speedAt(t)*(1+gain)*(1-Math.max(loss,slow));
}
function burst(w,p) {
  const r=p.loot;
  if(r.energy<100 || active(p)) return;
  r.energy=0; r.burstAt=w.t; r.bursts++;
  p.slowUntil=0;
  w.attacks=w.attacks.filter(a=>a.from!==p.i || a.type!=='ram');
  emit(w,p,'burst');
}
function block(w,p,obstacle) {
  if(protectedNow(p)) return true;
  if(p.loot.item!=='shield') return false;
  p.loot.item=null;
  p.invulnerableUntil=w.t+300;
  emit(w,p,'shield',{obstacle});
  return true;
}
function award(w,p,o,lap,type,d,repeat) {
  const result=type==='mystery'?unbox(o,lap,d,w.t):type;
  const id=emit(w,p,'item',{object:o.id,result,box:type==='mystery',repeat,point:{type,lane:o.lane}});
  if(result==='chili') p.chiliUntil=w.t+R.chili;
  else if(result==='shield'||result==='magnet'){
    p.loot.item=result;
    p.loot.expires=result==='magnet'?w.t+R.magnet:0;
  } else if(w.t>=R.startSafe && (result!=='ram'||!active(p))) {
    const other=w.players[1-p.i];
    const at=w.t+R.arm;
    w.attacks.push({id,type:result,from:p.i,lane:laneAt(other.x),at,
      until:at+(result==='ram'?R.ram:result==='banana'?4000:0),seen:null,s:null});
  }
}
function collect(w,p,d,lap,s) {
  const r=p.loot;
  if(r.expires && w.t>=r.expires) {r.item=null; r.expires=0;}
  const fork=forks[p.fork];
  if(fork && s>=fork.mergeS) {p.path=null;p.fork++;}
  else if(fork && !p.path && s>=fork.selectS-.375)
    p.path=p.x<-.625 || (p.x===-.625&&p.target<0)?'risk':'safe';
  while(p.pad<items.length) {
    const o=items[p.pad];
    if(o.s>s+.375) break;
    if(s>o.s+.375) {p.pad++; continue;}
    if(Math.abs(p.x-laneX(o.lane))>.375) break;
    const token=key(lap,o.id), claim=w.claims[token];
    const type=itemAt(o,lap,p.i,d,claim,w.t,w.players.length===1);
    if(type) {
      const slot=w.claims[token]??={at:w.t,mask:0,s:lap*LAP+o.s};
      slot.mask|=1<<p.i;
      award(w,p,o,lap,type,d,w.t-slot.at>R.share);
    }
    p.pad++;
  }
  while(p.seed<seeds.length) {
    const o=seeds[p.seed];
    if(o.s>s+.375) break;
    if(o.path!=='shared' && o.path!==p.path){p.seed++;continue;}
    const y=p.y+p.height/2;
    const x=o.pair?Math.abs(p.x)-1.25:p.x-laneX(o.lane);
    if(r.item==='magnet'||(Math.abs(x)<=.375 && y>=o.range[0] && y<=o.range[1])){
      const n=Number(o.id.slice(1))-1;
      r.collected[n>>>5]|=1<<(n&31);
      r.seeds++;
      const points=10*comboFactor(++r.combo);
      r.score+=points;
      if(!active(p)) r.energy++;
      emit(w,p,'seed',{object:o.id,combo:r.combo,points,point:{lane:o.pair?laneAt(p.x):o.lane,height:o.height}});
    } else if(s>=o.s+.375) r.combo=0;
    else break;
    p.seed++;
  }
  burst(w,p);
  if(w.t-r.burstAt===4000) emit(w,p,'warning');
}

// Resolve both contacts against the same pre-destruction face. The grace
// window for a second ball is independent from the pickup window.
function obstacles(w,p,lap,s) {
  while(p.row<rows.length) {
    const row=rows[p.row];
    if(s<row.start-.375) return;
    if(s>row.end+.375) {
      if(!p.hitRow){
        p.cleanUntil=w.t+R.clean;
        if(!active(p)) p.loot.energy+=2;
        burst(w,p);
      }
      p.row++;p.hitRow=false;p.spent=[];
      continue;
    }
    row.lanes.forEach((kind,j)=>{
      if(!kind || p.spent.includes(j) || Math.abs(p.x-laneX(j))>1) return;
      if((kind==='low'&&p.y>.55)||(kind==='bar'&&p.y+p.height<.5)) return;
      const obstacle=key(lap,row.id+':'+j), broken=w.broken[obstacle];
      if(broken!=null && w.t-broken>R.simultaneous) return;
      p.hitRow=true;p.spent.push(j);
      if(active(p)) {
        w.broken[obstacle]??=w.t;
        p.loot.score+=50;
        emit(w,p,'break',{obstacle,points:50});
      } else if(!block(w,p,obstacle)){
        p.hp--;p.hits++;p.hitAt=w.t;
        p.invulnerableUntil=w.t+R.damageGrace;
        emit(w,p,'hit',{obstacle,hp:p.hp});
      }
    });
    return;
  }
}

// Receipt is per target, per hazard. A late or missing warning can never
// turn into an unavoidable strike, including after reconnect.
export function warned(w,i,id) {
  const a=w.attacks.find(a=>a.id===id && a.from!==i);
  if(a && a.seen==null) a.seen=w.t;
}
function resolve(w,a) {
  const p=w.players[a.from], q=w.players[1-a.from];
  if(w.t<a.at) return true;
  if(w.t>a.until || a.seen==null || a.at-a.seen<R.notice) return false;
  const x=Math.abs(q.x-laneX(a.lane));
  if(a.type==='ram') {
    if(active(p)) return false;
    if(Math.abs(p.s-q.s)>.78 || Math.abs(p.x-q.x)>.75 ||
       p.y>q.y+q.height || q.y>p.y+p.height) return true;
  } else if(a.type==='banana'){
    // Wind up before dropping the trap. A change of lead cancels the drop.
    if(a.s==null) {
      if(p.s<=q.s) return false;
      a.s=p.s-.1;
    }
    if(q.s<a.s-.375) return true;
    if(q.s>a.s+.375 || x>.59 || q.y>.32) return false;
  } else if(x>.59 || q.height<=.5) return false;
  if(!block(w,q,'attack-'+a.id)){
    q.slowUntil=w.t+R.slow;
    emit(w,q,'slow',{source:a.type});
  }
  return false;
}
export function tick(w,commands=[[],[]]) {
  if(w.result) return;
  const [a,b]=w.players;
  const before=b?b.s-a.s:0;
  w.t+=R.tick;
  w.cart=distanceAt(w.t)-R.cartGap;
  for(const p of w.players){
    const lap=lapAt(p.s), old=local(p.s), d=p.i?-before:before;
    const input=commands[p.i]??[];
    for(const e of drive(p,R.tick,input)) if(e.type==='jump') emit(w,p,'jump');
    for(const e of input) p.ack=Math.max(p.ack,e.seq);
    const prev=p.speed;
    p.speed=pace(p,d);
    p.s+=(p.speed+prev)*R.tick/2000;
    p.gap=p.s-w.cart;
    if(lapAt(p.s)!==lap) {
      p.fork=p.pad=p.row=p.seed=0;
      p.spent=[];p.hitRow=false;p.path=null;p.loot.collected.fill(0);
    }
    if(old<660 && local(p.s)>=660) w.domino[lap]??=w.t;
  }
  const difference=b?b.s-a.s:0;
  for(const p of w.players) collect(w,p,p.i?-difference:difference,lapAt(p.s),local(p.s));
  for(const p of w.players) obstacles(w,p,lapAt(p.s),local(p.s));
  if(w.attacks.length) w.attacks=w.attacks.filter(a=>resolve(w,a));
  for(const p of w.players) {
    if(p.gap<=0 || p.hp<=0) p.reason=p.gap<=0?'caught':'broken';
  }
  if(!b){
    if(a.reason) w.result={reason:a.reason,at:w.t};
  } else if(a.reason||b.reason) w.result={winner:a.reason?(b.reason?null:1):0,at:w.t};
  if(w.t%500===0){
    const rear=b?Math.min(a.s,b.s):a.s;
    for(const [id,o] of Object.entries(w.claims)) if(o.s<rear-3) delete w.claims[id];
    for(const id in w.broken) if(+id.split('/')[0]<lapAt(rear)) delete w.broken[id];
    for(const id in w.domino) if(+id<lapAt(rear)) delete w.domino[id];
    w.events=w.events.filter(e=>e.at>w.t-1000);
  }
}
