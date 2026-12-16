// Execute from repository root. Explicit expected values per QA-003 D1–D5.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const {Link,Network}=await import(pathToFileURL(resolve('apps/server/src/runner/weak-network.mjs')));

function fixture() {
  const seats=['A','B'].map(role=>({role,ws:{},link:new Link()}));
  const trace=[];
  const r={seats,tick:73,round:3,phase:'running',waitMs:200,layout:{digest:'test'},
    notify(){},log:{add:(type,m)=>trace.push({type,...m})},broadcast(){},snap:()=>({})};
  const net=new Network(r,()=>{});
  return {seats,r,net,trace};
}
for (const role of ['A','B']) {
  for(const d of [-1,0,1]){
    test(role+' pair and triple '+d,()=>{
      const {seats}=fixture(), l=seats.find(s=>s.role===role).link;
      assert.equal(l.action(0,3),false);
      assert.equal(l.action(2000+d,3),d<=0);
      const other=seats.find(s=>s.role!==role).link;
      assert.equal(other.action(2001,5),false);
      const x=new Link();
      assert.equal(x.action(0,1),false);
      assert.equal(x.action(700,null),false);
      assert.equal(x.action(1200,2),false);
      assert.equal(x.action(5000+d,1),d<=0);
    });
    test(role+' timeout '+d,()=>{
      const {net,seats}=fixture();
      for(const s of seats){s.link.first=s.role===role?0:1000;s.link.next=9999;}
      let trigger;
      net.pause=reason=>{trigger=reason};
      net.advance(2000+d);
      assert.equal(trigger,d>=0?'timeout':undefined);
    });
    test(role+' quality '+d,()=>{
      const l=new Link();
      l.samples=[0,450,800,1250,1700,2000].map(time=>({time,offset:0,rtt:200,up:100}));
      l.goodSince=0;
      assert.equal(l.stable(3000+d),d===0);
      assert.equal(l.quality(3000+d,200),d<=0);
      for(const [key,v,ok] of [['offset',30+d,d<=0],['up',175+d,d<=0],['up',d,d>=0],['rtt',300+d,d<=0]]){
        const sample=l.samples.at(-1),old=sample[key];
        sample[key]=v;assert.equal(l.quality(3000,200),ok,key);sample[key]=old;
      }
      l.samples.shift();assert.equal(l.stable(3000),false);
    });
  }
  test(role+' late tier, effective tick and no downgrade',()=>{
    for(const [late,ms] of [[1,250],[25,250],[26,300],[75,300],[76,350],[126,400],[500,400]]){
      const {net,r,seats,trace}=fixture(), s=seats.find(s=>s.role===role);
      net.action(s,100,late);
      assert.equal(r.waitMs,ms);assert.equal(trace[0].effectiveTick,74);
      assert.equal(trace[0].tick,73);assert.equal(trace[0].source,role);
      net.action(s,150,null);assert.equal(r.waitMs,ms);
    }
  });
  test(role+' ordered probes, duplicate and cross-seat isolation',()=>{
    for(const [rtt,want] of [[500,350],[600,400]]){
      const {net,r,seats}=fixture();
      const submit=(s,id)=>{
        const at=id*200;
        const m={role:s.role,generation:0,round:3,id,at,local:at+rtt/2,corrected:at+rtt/2};
        s.link.flights.set(id,at);
        net.reply(s,m,at+rtt);net.reply(s,m,at+rtt+1);
      };
      const first=seats.find(s=>s.role===role);
      submit(first,1);submit(seats.find(s=>s!==first),2);
      assert.equal(r.waitMs,200);assert.equal(first.link.samples.length,1);
      submit(first,3);assert.equal(r.waitMs,want);
    }
  });
}
test('plan invalidation, version, ACK deadline and single commit',()=>{
  for(const fault of ['layout','baseline','tick','generation','noAck','stalePlan','late','ok']){
    const {net,r,seats,trace}=fixture();
    r.phase='paused';net.baseline='digest';r.frozenAt=1200;
    const refresh=t=>{for(const {link:l} of seats){
      l.goodSince=0;l.last=t;l.next=99999;
      l.samples=Array.from({length:7},(_,i)=>({time:t-1500+i*250,rtt:100,offset:0,up:50}));
    }};
    for(const s of seats){
      const m={type:'baselineAck',round:3,generation:0,tick:73,layout:'test',role:s.role,baseline:'digest'};
      if(s.role==='B'&&['layout','baseline','tick','generation'].includes(fault))m[fault]='wrong';
      net.confirm(s,m,2999);
    }
    refresh(3000);net.advance(3000);
    if(['layout','baseline','tick','generation'].includes(fault)){assert.equal(net.plan,undefined);continue}
    assert.deepEqual(net.plan,{version:1,countAt:4000,resumeAt:7000});
    for(const s of seats){
      if(s.role==='B'&&fault==='noAck')continue;
      net.confirm(s,{type:'planAck',role:s.role,round:3,generation:0,tick:73,layout:'test',baseline:'digest',
        planVersion:fault==='stalePlan'?0:1,resumeAt:7000},fault==='late'?4001:4000);
    }
    refresh(4001);net.advance(4001);
    if(fault!=='ok'){assert.equal(net.plan,undefined);assert.equal(r.phase,'paused');continue}
    refresh(6999);net.advance(6999);assert.equal(r.phase,'paused');
    net.advance(7000);net.advance(7001);assert.equal(r.phase,'running');
    assert.equal(trace.filter(t=>t.type==='RESUME').length,1);assert.equal(r.start,5800);
  }
});
