// Independent checkpoints from QA-002. Exercise the same boundaries at 60 Hz,
// including actions between ticks. Coordinates in U, times in ms.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, step } from '../../packages/shared/src/runner/sim/index.mjs';
import { getRows, getFinish, getScript, distanceAt } from '../../packages/shared/src/runner/levels/index.mjs';

function near(value, expected, eps = 1e-6) {
  assert.ok(Math.abs(value - expected) < eps, `${value} vs ${expected} ±${eps}`);
}

function actions(...pairs) {
  return pairs.map(([at, action], i) => ({
    at, action, role: ['left','right'].includes(action) ? 'A' : 'B', round: 1, seq: i + 1,
  }));
}

function run(until, inputs, mode = 'drill', gap = 2.70, track) {
  const state = createState(mode, gap);
  const events = [];
  let i = 0;
  for (let n = 1; n <= Math.ceil(until * 0.06) && state.status === 'running'; n++) {
    const end = Math.min(until, n * 1000 / 60);
    const first = i;
    while (i < inputs.length && inputs[i].at <= end) i++;
    events.push(...step(state, end - state.t, inputs.slice(first, i), track));
  }
  return { ...state, events };
}

test('T01 mirrored reversals before, at and beyond the middle, including sub-tick offsets', () => {
  for (const sign of [-1, 1]) {
    const out = sign === 1 ? 'right' : 'left';
    const back = sign === 1 ? 'left' : 'right';
    for (const start of [200, 207]) {
      for (const [reverse, end, lane] of [[90,180,-1],[149,298,-1],[150,150,0],[151,152,0],[180,210,0]]) {
        const inputs = actions([0,back],[start,out],[start+60,out],[start+reverse,back]);
        const expected = lane * sign * 1.25;
        const arrived = run(start+end, inputs);
        near(arrived.x, expected);
        near(arrived.vx, 0);
        near(run(start+end+200, inputs).x, expected);
      }
      for (const [delay, end] of [[100,300],[150,300],[180,330],[250,400]]) {
        const inputs = actions([0,back],[start,out],[start+delay,out]);
        near(run(start+end-1, inputs).x, sign * 1.25 * 149 / 150);
        near(run(start+end, inputs).x, sign * 1.25);
      }
    }
  }
});

test('T02 40 groups, 51 positive thickness rows, unchanged 03→04 entrance', () => {
  const rows = getRows('full');
  assert.equal(rows.length, 51);
  assert.equal(new Set(rows.map(r => r.group)).size, 40);
  assert.equal(new Set(rows.map(r => r.id)).size, 51);
  assert.equal(getFinish('full'), 1105);
  assert.deepEqual(getRows('sample'), rows.slice(0, 5));
  assert.deepEqual(rows.slice(0,5).map(r => r.at), [3900,5200,8800,9900,11200]);
  const widths = rows.map(r => r.end-r.start);
  near(Math.min(...widths), 0.470816, 1e-5);
  near(Math.max(...widths), 1.407406, 1e-5);
});

for (const name of 'ACBD') {
  test('T02 fixed route '+name+' and 180 ms double-switch comparison', () => {
    const inputs = getScript(name);
    const horizontal = inputs.filter(i => i.role === 'A');
    assert.equal(horizontal.length, 'AC'.includes(name) ? 58 : 38);
    assert.equal(inputs.length - horizontal.length, 33);
    for (const delay of [100,180]) {
      const trial = inputs.map(i => {
        const prev = horizontal[horizontal.indexOf(i)-1];
        return prev && i.at-prev.at === 100 ? {...i,at:prev.at+delay} : i;
      }).sort((a,b) => a.at - b.at);
      const end = run(101000, trial, 'full');
      assert.equal(end.status, 'won');
      assert.equal(end.hp, 5);
      near(end.gap, 2.70);
      near(end.t, 100000, 0.01);
      near(end.s, 1105);
    }
  });
}

test('T02 04 middle wall edge, paired input necessity and 150 ms clearance', () => {
  const source = getScript('B');
  for (const delta of [-80,0,70,99,100]) {
    const inputs = source.map(i => i.at === 10980 ? {...i,at:i.at+delta} : i);
    assert.equal(run(12000, inputs, 'sample').hp, delta < 100 ? 5 : 4);
  }
  for (const omit of [10980,10900]) {
    assert.equal(run(12000, source.filter(i => i.at !== omit), 'sample').hp, 4);
  }
});

test('T03 jump buffer 120 ms inclusive, landing after fast drop, simultaneous up/down', () => {
  const jump = [0,'up'], drop = [375,'down'];
  for (const before of [121,120,119,80,0]) {
    const s = run(530, actions(jump,drop,[525-before,'up']));
    assert.equal(s.pose, before > 120 ? 'crouch' : 'jump');
    if (before <= 120) near(s.jumpAt, 525);
  }
  assert.equal(run(530, actions(jump,[374,'up'],drop)).pose,'crouch');
  assert.equal(run(10, actions([0,'down'],jump)).pose,'jump');
});

test('T04/T05 immediate crouch, renewal window, recovery, jump interrupt', () => {
  const down = [0,'down'];
  for (const at of [1,680,730,780]) {
    near(run(at,actions(down)).height, at <= 680 ? .34 : at === 730 ? .595 : .85);
  }
  for (const at of [559,560,620,680,681]) {
    const pair = [down,[at,'down']];
    near(run(800,actions(...pair)).height, at >= 560 && at <= 680 ? .34 : .85);
    if (at < 560 || at > 680) continue;
    near(run(1381,actions(...pair,[1279,'down'],[1280,'down'],[1379,'down'])).height, .85);
    near(run(1381,actions(...pair,[1380,'down'])).height, .34);
  }
  for (const at of [1,640,800,1320]) {
    const s = run(at+1,actions(down,[620,'down'],[at,'up']).sort((a,b)=>a.at-b.at));
    near(s.height,.85);
    assert.equal(s.pose,'jump');
  }
});

test('T05c/d second bar requires renewal, 25/26 hits shift 27 exit by 174.8 ms', () => {
  const script = getScript('A');
  assert.equal(run(67600, script.filter(i=>i.at!==66720), 'full').hp,4);
  const first = script.filter(i=>i.at < 61100);
  // Stay right at 25, move to middle for 26.
  const second = getRows('full').filter(r=>r.group===27)[1];
  for (const offset of [0,175.7]) {
    const inputs = first.concat(actions([63500,'left'],[66100+offset,'down'],[66720+offset,'down']));
    const s = run(67374.8,inputs,'full');
    assert.equal(s.hp,3);
    near(s.s-.375,second.end,.005);
    near(s.height,.34);
  }
});

function wall(at) {
  const start = distanceAt(at) + .375;
  return {id:String(at),group:1,at,start,end:start+.2,lanes:[null,'wall',null]};
}

test('T06/T07 contact persists, one hit, controls available, and T11d protection boundary', () => {
  for (const interval of [999,1000,1001]) {
    const contact = run(100+interval, [], 'drill', 2.70, {rows:[wall(100)],finish:100});
    const s = run(1500, actions([1200,'up'],[1200,'right']), 'drill', 2.70,
      {rows:[wall(100),{...wall(1010),start:contact.s+.375}],finish:100});
    assert.equal(s.hp,interval<1000?4:3);
    assert.equal(s.events.filter(e=>e.type==='hit').length,5-s.hp);
    near(s.x,1.25);
    assert.ok(s.y>0);
  }
});

test('T11c caught on third or second impact at 33–35 depending on trial gap', () => {
  const inputs = getScript('A').filter(i=>i.at<80300).concat(actions([81400,'left'],[82800,'right']));
  // Hit 33 on the right, move to the middle gate, then hit the low obstacle at 34.
  for (const gap of [2.70,2.16]) {
    const s = run(88000,inputs,'full',gap);
    assert.equal(s.reason,'caught');
    assert.equal(s.hp,gap===2.70?2:3);
  }
});

test('T11e within one tick finish wins exact tie only, fatal impact at −1/0/+1 ms', () => {
  for (const offset of [-1,0,1]) {
    const state = createState('drill');
    state.hp = 1;
    step(state, 1000/60, [], {rows:[wall(10+offset)],finish:distanceAt(10)});
    assert.equal(state.status, offset<0?'lost':'won');
  }
});

// Constant 14.4 U/s beyond the last ramp. Integrate 30% × (1−3u²+2u³)
// analytically so the expected pursuit/finish tie does not use the solver.
function loss(ms) {
  const u = Math.min(ms,600)/600;
  return 14.4 * 0.3 * 0.6 * (u - u**3 + u**4 / 2);
}

test('T11b full high-speed loss, T11e pursuit and finish in one tick', () => {
  const finish = .144 - loss(10);
  for (const delay of [-1,0,1]) {
    const state = createState('drill');
    state.t = state.hitAt = 100000;
    state.gap = loss(10+delay);
    step(state, 1000/60, [], {rows:[],finish});
    assert.equal(state.reason,delay<0?'caught':'finish');
    near(state.t,100010 + Math.min(0,delay));
  }
  const state = createState('drill');
  for (let hit = 1; hit <= 2; hit++) {
    state.t = state.hitAt = 100000 + 1100*hit;
    step(state, 600, [], {rows:[],finish:100});
    near(state.gap,2.70 - 1.296*hit);
  }
});
