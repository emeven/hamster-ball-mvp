import {test} from 'node:test';
import assert from 'node:assert/strict';
import {snapshotDecoder,snapshotEncoder} from '../../packages/shared/src/runner/protocol/index.mjs';
import {baselineId} from '../../packages/shared/src/runner/weak-network.mjs';
import {createRun,step} from '../../packages/shared/src/runner/sim/index.mjs';
import {getScript} from '../../packages/shared/src/runner/levels/index.mjs';

test('TECH-007 ordered socket references reproduce every full tick and pause proof',t=>{
  const state=createRun(), script=getScript('A');
  const encode=snapshotEncoder(), decode=snapshotDecoder();
  let oldBytes=0,newBytes=0,i=0;
  const snap={type:'snap',round:1,generation:0,phase:'running',planVersion:0,budgetVersion:0,state};
  for(let tick=1;tick<=900;tick++){
    const begin=i,end=tick*1000/60;
    while(script[i]?.at<=end) i++;
    step(state,end-state.t,script.slice(begin,i));
    if(tick%2) continue;
    Object.assign(snap,{tick,now:end,eventId:state.eventId});
    const full=JSON.stringify(snap), wire=JSON.stringify(encode(snap));
    oldBytes+=full.length;newBytes+=wire.length;
    const received=decode(JSON.parse(wire));
    assert.deepEqual(received.state,JSON.parse(full).state);
  }
  assert.ok(newBytes<oldBytes*.8);
  Object.assign(snap,{phase:'paused',generation:1,cues:[{eventId:state.eventId}]});
  const frozen=encode(snap);
  assert.ok(frozen.state.rewards && frozen.cues.length);
  const repeated=JSON.parse(JSON.stringify(encode(snap)));
  assert.ok(!repeated.state && !repeated.cues);
  assert.equal(snapshotDecoder()(repeated),null);
  const restore=snapshotDecoder();
  restore(JSON.parse(JSON.stringify(frozen)));
  assert.equal(baselineId(restore(repeated),'layout'),baselineId(snap,'layout'));
  assert.equal(restore({...repeated,round:2}),null);
  assert.equal(restore({...repeated,generation:2}),null);
  assert.equal(restore({...repeated,repeatKey:0}),null);
  assert.ok(encode({...snap,now:snap.now+1000}).state);
  assert.ok(snapshotEncoder()(snap).state);
  assert.ok(encode({...snap,phase:'running'}).state.rewards);
  assert.ok(encode({...snap,round:2}).state.rewards);
  t.diagnostic(JSON.stringify({oldBytes,newBytes,saved:1-newBytes/oldBytes}));
});
