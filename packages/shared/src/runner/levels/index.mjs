// LEVEL-002 / GD-003. Times are in ms, lengths in U. The speed curve continues
// after the nominal finish, since hits delay the actual finish crossing.
// [start time, end time, starting distance, base speed, change in speed]
const stages = [
  [0, 15000, 0, 8, 0.8],
  [15000, 45000, 126, 8.8, 2],
  [45000, 80000, 420, 10.8, 2],
  [80000, 100000, 833, 12.8, 1.6],
];

function stage(t) {
  return stages[t < 15000 ? 0 : t < 45000 ? 1 : t < 80000 ? 2 : 3];
}

export function speedAt(t) {
  if (t >= 100000) return 14.4;
  const [a, b, , v, dv] = stage(t);
  const u = Math.max(t - a, 0) / (b - a);
  return v + dv * u * u * (3 - 2 * u);
}

export function distanceAt(t) {
  if (t >= 100000) return 1105 + 14.4 * (t - 100000) / 1000;
  const [a, b, s, v, dv] = stage(t);
  const u = Math.max(t - a, 0) / (b - a);
  // Integral of smoothstep = u³ − u⁴/2.
  return s + (b - a) / 1000 * (v * u + dv * u * u * u * (1 - u / 2));
}

// Each row of this table is five decision groups, not five obstacles.
// W = wall, L = low, B = bar. L/B/W forks end in a compulsory central
// gate. The second bar of group 27 is part of the same continuation.
const modules = [
  'WW-', 'LLL', 'LBW', 'WWL', 'WBW', // 01–05
  'WW-', 'BBB', 'LBW', 'WWL', 'LWW', // 06–10
  'WW-', 'LLL', 'LBW', 'WWL', 'WLW', // 11–15
  'WW-', 'BBB', 'LBW', 'WWL', 'BWW', // 16–20
  'WW-', 'LLL', 'LBW', 'WWL', 'LWW', // 21–25
  'WW-', 'BBB', 'LBW', 'WWL', 'WBW', // 26–30
  'WW-', 'BBB', 'LBW', 'WWL', 'LBW', // 31–35
  'WW-', 'LLL', 'LBW', 'WWL', 'LBW', // 36–40
];
const lanes = { W: 'wall', L: 'low', B: 'bar', '-': null };
const front = group => group === 1 ? 3900 : group === 2 ? 5200 : 8800 + (group - 3) * 2400;

function makeRows(patterns) {
  const rows = [];
  patterns.forEach((pattern, index) => {
    const group = index + 1;
    const t = front(group);
    const readAt = t - (group <= 7 ? 3500 : group <= 33 ? 3000 : 2500);

    function add(at, code, part) {
      // s measures displacement of the centre. Convert contact and full
      // clearance to physical faces with half the 0.75 U collider depth.
      const start = distanceAt(at) + 0.375;
      const end = distanceAt(at + 150) - 0.375;
      if (!(end > start)) throw new Error('Invalid obstacle depth at group ' + group);
      rows.push(Object.freeze({
        id: String(group).padStart(2, '0') + '-' + part,
        group, at, readAt, start, end,
        lanes: Object.freeze(Array.from(code, key => lanes[key])),
      }));
    }
    add(t, pattern, 1);
    if (pattern === 'LBW') add(t + 1100, 'W-W', 2);
    if (group === 27) add(t + 650, 'BBB', 2);
  });
  return Object.freeze(rows);
}

// FNV-1a over ASCII layout data. Use rounded microunits for the checksum
// only; simulation and rendering share the original unrounded faces.
function checksum(data) {
  const text = JSON.stringify(data);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function course(patterns, duration) {
  const rows = makeRows(patterns);
  const finish = distanceAt(duration);
  const signature = checksum(rows.map(({id, at, readAt, start, end, lanes}) =>
    [id, at, readAt, Math.round(start * 1e6), Math.round(end * 1e6), lanes]));
  return {rows, finish, signature, modules: Object.freeze(patterns)};
}

const routes = new Map([
  ['sample', course(modules.slice(0, 4), 12500)],
  ['drill', course([], 20000)],
  ['full', course(modules, 100000)],
]);

function route(mode) {
  const result = routes.get(mode);
  if (!result) throw new RangeError('Unknown runner mode');
  return result;
}

export function getRows(mode = 'full') {
  return route(mode).rows;
}

export function getFinish(mode = 'full') {
  return route(mode).finish;
}

export function getLayout(mode = 'full', gap = 2.70) {
  const {modules, finish, signature} = route(mode);
  const config = {
    mode, seed: 'LEVEL-002-' + mode, version: 'fixed-1', configVersion: 'GD-003-1.1',
    modules, finish, gap, maxGap: gap,
  };
  return {...config, digest: checksum([config, signature])};
}

// QA-002 T02: A/B/C/D = 甲/乙/丙/丁. These are input traces for testing
// only. They never teleport the ball or grant immunity at a merge.
// branchMask bit 0 selects the first fork, 1 = left jump, 0 = centre crouch.
export function getScript(name, {
  mode = 'full', round = 1, doubleMs = 100,
  rightLeadMs = name === 'B' || name === 'C' ? 220 : 500,
  jumpLeadMs = 300, branchMask = name === 'A' || name === 'C' ? 1023 : 0,
} = {}) {
  if (!['A', 'B', 'C', 'D'].includes(name)) throw new RangeError('Unknown T02 script');
  const inputs = [];
  const seq = { A: 0, B: 0 };
  let lane = 0;
  let fork = 0;
  route(mode).modules.forEach((pattern, index) => {
    const group = index + 1;
    const t = front(group);
    function press(role, action, offset) {
      inputs.push({at: t + offset, role, action, seq: ++seq[role], round});
    }
    function move(goal, offset = -500) {
      const action = goal > lane ? 'right' : 'left';
      for (let i = 0; i < Math.abs(goal - lane); i++) press('A', action, offset + i * doubleMs);
      lane = goal;
    }

    if (pattern === 'LBW') {
      const left = branchMask & (1 << fork++);
      move(left ? -1 : 0);
      press('B', left ? 'up' : 'down', -300);
      if (left) move(0, 700);
      return;
    }
    if (pattern.includes('W')) {
      const target = Array.from(pattern).findIndex(c => c !== 'W') - 1;
      move(target, pattern === 'WWL' ? -rightLeadMs : -500);
    }
    if (pattern.includes('L')) press('B', 'up', pattern === 'WWL' ? -jumpLeadMs : -300);
    if (pattern.includes('B')) press('B', 'down', -300);
    if (group === 27) press('B', 'down', 320);
  });
  return inputs.sort((a, b) => a.at - b.at);
}
