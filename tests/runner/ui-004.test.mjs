import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createFeedback} from '../../apps/client/src/runner/feedback.mjs';

const frame=(t=2000,burstAt=-10000,gap=1)=>({t,rewards:{burstAt},gap,maxGap:2.7});
test('UI-004 manifest covers the shipped assets and synchronous loops',async()=>{
  const root=new URL('../../apps/client/public/assets/ui-004/',import.meta.url);
  const {assets}=JSON.parse(await readFile(new URL('manifest.json',root)));
  assert.equal(Object.keys(assets).length,34);
  for(const [k,v] of Object.entries(assets)){
    const data=await readFile(new URL(v.path,root));
    assert.equal(createHash('sha256').update(data).digest('hex'),v.sha256,k);
    if(k.startsWith('sneak-')) {
      assert.equal(v.samples,576000);
      assert.equal(v.sampleRate,24000);
    }
  }
  assert.deepEqual(Object.keys(assets).filter(k=>assets[k].loop).sort(),
    ['burst-wind','cart-roll','sneak-bass','sneak-clarinet','sneak-strings']);
});

test('UI-004 ordinary seeds coalesce, only milestones replace the note',()=>{
  const fx=createFeedback();
  for(let combo=1;combo<=51;combo++){
    fx.confirm({id:combo,at:2000,type:'seed',combo});
    if([1,9,30].includes(combo)) continue;
    const milestone=combo<=40 && combo%10===0;
    const sound=combo===31?'combo-x4':milestone?'combo-x'+(1+combo/10):'seed-'+(1+(combo-1)%5);
    assert.deepEqual(fx.frame(frame()).sounds,[sound]);
  }
  assert.equal(fx.frame(frame()).dense,true);
  assert.equal(fx.frame(frame(3000)).dense,false);
});

test('UI-004 actual double points combine across frames, independent of Combo',()=>{
  const fx=createFeedback();
  fx.confirm({eventId:3,at:2000,type:'near',obstacle:'05-1:1',points:100});
  assert.equal(fx.frame(frame()).bonus.until,3150);
  fx.confirm({eventId:4,at:2000,type:'team',group:5,points:200});
  fx.confirm({eventId:4,at:2000,type:'team',group:5,points:200});
  const {bonus}=fx.frame(frame(2020));
  assert.equal(bonus.kind,'both');
  assert.equal(bonus.points,300);
  assert.equal(bonus.until,3550);
  assert.equal(fx.frame(frame(3550)).bonus,null);
});

test('UI-004 collisions are exclusive and pause drops old cues, including burst-on',()=>{
  const fx=createFeedback();
  for(const [i,type] of ['shield','hit','break','burst'].entries()) {
    fx.confirm({eventId:i+1,at:2000,type,obstacle:i<2?'05-1:0':'05-1:2',points:100});
  }
  assert.deepEqual(fx.frame(frame(2000,2000)).sounds,['block','smash','burst-on']);
  fx.confirm({eventId:5,at:2000,type:'seed',combo:1});
  fx.pause();
  fx.confirm({eventId:4,type:'burst',at:2000});
  fx.confirm({eventId:6,type:'hit',obstacle:'05-1:0',at:2000});
  fx.confirm({eventId:7,type:'seed',at:100,combo:20});
  const restored=fx.frame(frame(2100,2000));
  assert.equal(restored.burst,true);
  assert.equal(restored.effect,null);
  assert.deepEqual(restored.sounds,[]);
  fx.confirm({eventId:8,type:'warning',at:6000});
  assert.deepEqual(fx.frame(frame(6000,2000)).sounds,['burst-warn']);
  assert.deepEqual(fx.frame(frame(7000,2000)).sounds,['burst-off']);
  assert.deepEqual(fx.frame(frame(7500,2000)).sounds,[]);
  fx.reset();
  fx.confirm({eventId:1,type:'hit',obstacle:'05-1:0',at:2000});
  assert.deepEqual(fx.frame(frame()).sounds,['hit']);
});

test('UI-004 cart follows the round limit, drill stays silent',()=>{
  for(const maxGap of [2.7,2.16]){
    for(const ratio of [1,.51,.5,.2,0]){
      const fx=createFeedback(), s={maxGap,gap:ratio*maxGap,t:0};
      assert.equal(fx.frame(s).ratio,ratio);
      assert.equal(fx.frame({...s,mode:'drill'}).ratio,1);
    }
  }
});
