// Optional fixed-layout reachability probe. Use --trace for JSONL evidence.
// This is specific to LEVEL-002's right-lane entries, not a validator for
// arbitrary incoming speeds, user inputs, network conditions or new layouts.
import assert from 'node:assert/strict';
import {getLayout, getRows, getScript} from './index.mjs';
import {createState, step} from '../sim/index.mjs';

const trace = process.argv.includes('--trace');
const forks = getRows().filter(row => row.lanes.join() === 'low,bar,wall');
assert.equal(forks.length, 10);
const finishTick = 6000;
let wins = 0;
let branches = 0;
const emit = record => { if (trace) console.log(JSON.stringify(record)); };

function advance(state, inputs, lastTick) {
  let next = 0;
  for (let tick = Math.round(state.t * .06) + 1; tick <= lastTick; tick++) {
    const until = tick * 1000 / 60;
    const first = next;
    while (next < inputs.length && inputs[next].at <= until) next++;
    step(state, until - state.t, inputs.slice(first, next));
    if (state.hits || state.status === 'lost') {
      throw new Error('Unsafe path: ' + JSON.stringify({state, inputs}));
    }
  }
  assert.equal(next, inputs.length);
}

// A common prefix is simulated once. Each child inherits a complete snapshot
// exactly one tick before A's first edge. Never reset anything at the merge.
function visit(order, prefix, depth, mask, parent) {
  const {at, group} = forks[depth];
  const mergeTick = Math.round((at + 1250) * .06);
  const next = forks[depth + 1];
  const endTick = next ? Math.round((next.at - 500) * .06) - 1 : finishTick;
  assert.equal(prefix.pose, 'run');
  assert.equal(prefix.x, 1.25);
  for (const left of [false, true]) {
    const branchMask = mask | (Number(left) << depth);
    const id = order + '/' + depth + '/' + branchMask;
    const inputs = getScript(order, {branchMask}).filter(
      input => input.at > prefix.t && input.at <= endTick * 1000 / 60);
    const state = structuredClone(prefix);
    const beforeGate = inputs.filter(input => input.at <= mergeTick * 1000 / 60);
    try {
      advance(state, beforeGate, mergeTick);
      assert.equal(state.pose, 'run');
      assert.equal(state.x, 0);
      assert.equal(state.vx, 0);
      const merge = trace ? structuredClone(state) : undefined;
      advance(state, inputs.slice(beforeGate.length), endTick);
      emit({id, parent, group, left, inputs, entry: prefix, merge, exit: state});
      branches++;
      if (!next) {
        assert.equal(state.status, 'won');
        assert.equal(state.s, 1105);
        assert.equal(state.gap, 2.70);
        assert.equal(state.hp, 5);
        wins++;
      }
    } catch (error) {
      console.error(JSON.stringify({id, parent, group, left, inputs, entry: prefix, state}));
      throw error;
    }
    if (next) visit(order, state, depth + 1, branchMask, id);
  }
}

const layout = getLayout();
for (const order of ['A', 'C']) {
  const state = createState();
  const startTick = Math.round((forks[0].at - 500) * .06) - 1;
  const inputs = getScript(order).filter(input => input.at <= startTick * 1000 / 60);
  advance(state, inputs, startTick);
  emit({id: order, layout, inputs, exit: state});
  visit(order, state, 0, 0, order);
}
assert.equal(wins, 2048);
console.log(JSON.stringify({layout, branches, wins}));
