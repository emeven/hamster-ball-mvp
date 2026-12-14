import assert from 'node:assert/strict';
import {
  BiomeDirector, GAME_CONSTANTS, createInitialBallState, stepBallSimulation,
  type BallSnapshot, type PlayerAInput, type PlayerBInput, type SimEvent,
} from '@hamster/shared';
import { OnlineMotion } from '../../client/src/net/onlineMotion';

const dt = GAME_CONSTANTS.FIXED_DT;
const director = new BiomeDirector({ biomeSequence: ['mini_cheese_town'] });
const ctx = { dt, targetRunSpeed: 18, physics: director.getBiomeAtDistance(0).physicsModifiers, activeChunks: [] };
const idleA: PlayerAInput = { seq: 0, laneDelta: 0, dashPressed: false };
const idleB: PlayerBInput = { seq: 0, jumpPressed: false, jumpHeld: false, fastFallPressed: false };
function initial(): BallSnapshot {
  return { ...createInitialBallState(18), serverTick: 0, ackTickA: 0, ackTickB: 0,
    tickMs: 0.01, jumpHeld: false };
}

// Deterministic two-way delay. Assert the poses consumed by ball and camera,
// not just the authoritative schema received by the two WebSockets.
function play(rtt: number, variation: number, outage: number) {
  const server = initial();
  const clientA = new OnlineMotion(director);
  const clientB = new OnlineMotion(director);
  const commands: { tick: number; a?: PlayerAInput; b?: PlayerBInput }[] = [];
  const snapshots: { tick: number; ball: BallSnapshot }[] = [];
  const delay = (tick: number) => Math.round((rtt + variation * Math.sin(tick * 0.6)) / (2000 * dt));
  let maxStep = 0;
  let maxStableDeviation = 0;
  let highest = 0;
  let maxRight = 0;
  let heldSequence = 0;
  let lastZ = 0;
  for (let i = 1; i <= 270; i++) {
    const now = i * dt * 1000;
    const a = clientA.step('A', {
      ...idleA, laneDelta: i === 30 || i === 110 || i === 118 ? 1 :
        i === 36 || i === 90 || i === 150 ? -1 : 0,
    }, idleB);
    const b = clientB.step('B', idleA, {
      ...idleB, jumpPressed: i === 30, jumpHeld: i >= 30 && i < 38, fastFallPressed: i === 48,
    });
    if (i === 30) heldSequence = b!.seq;
    if (i === 38) assert.ok(b!.seq > heldSequence, 'release must have its own sequence');
    if (a || b) commands.push({ tick: i + delay(i), a: a?.a, b: b?.b });
    const packet = commands[0]?.tick <= i ? commands.shift() : undefined;
    server.serverTick = i;
    if (packet?.a) server.ackTickA = i;
    if (packet?.b) {
      server.ackTickB = i;
      server.jumpHeld = packet.b.jumpHeld;
    }
    stepBallSimulation(server, packet?.a ?? idleA, packet?.b ?? { ...idleB, jumpHeld: server.jumpHeld }, ctx);
    if (i % 2 === 0 && !(i >= 30 && i < 30 + outage)) {
      snapshots.push({ tick: i + delay(i), ball: { ...server } });
    }
    while (snapshots.length && snapshots[0].tick <= i) {
      const s = snapshots.shift()!.ball;
      clientA.receive(s, 'A', now);
      clientB.receive(s, 'B', now);
      clientA.receive({ ...s, x: 99, z: 2000 }, 'A', now); // duplicate tick
    }
    clientA.render('A', now, dt);
    clientB.render('B', now, dt);
    if (i === 30) {
      assert.ok(clientA.view.x > 0.3, 'local lane response delayed');
      assert.ok(clientB.view.y > 0, 'local jump response delayed');
    }
    highest = Math.max(highest, clientA.view.y);
    if (i < 36) maxRight = Math.max(maxRight, clientA.view.x);
    if (i === 85) assert.ok(Math.abs(clientA.view.x) < 0.05, 'stuck between lanes after reversal');
    const dz = clientA.view.z - lastZ;
    lastZ = clientA.view.z;
    assert.ok(dz >= 0 && dz <= 0.451, 'reverse or teleport: ' + dz);
    maxStep = Math.max(maxStep, dz);
    if (i > 60) maxStableDeviation = Math.max(maxStableDeviation, Math.abs(dz - 0.3) / 0.3);
    if (i === 59 && outage === 30) assert.equal(dz, 0, 'extrapolation must stop');
  }
  if (!variation && !outage) assert.ok(maxStableDeviation < 0.03);
  if (!outage) assert.ok(maxStep <= 0.331, 'jitter triggered camera catch-up');
  if (!outage) assert.ok(highest > 0.5, 'partner jump did not render');
  assert.ok(maxRight > 1.7, 'old snapshots pull the ball back');
  for (const c of [clientA, clientB]) {
    assert.equal(c.metrics(4500).pendingInputs, 0);
    assert.equal(c.view.targetLane, 0);
    assert.ok(Math.abs(c.view.x) < 0.05 && c.view.y < 0.05);
    assert.ok(Math.abs(c.view.z - server.z) < 4);
    assert.equal(c.view.lastAckSeqA, 6);
    assert.equal(c.view.lastAckSeqB, 3);
    assert.ok(c.view.score <= server.score);
  }
  console.log('PASS', { rtt, variation, outage, maxStep: maxStep.toFixed(3) });
}
for (const [rtt, jitter] of [[20, 0], [80, 20], [150, 40], [200, 0], [250, 80]]) play(rtt, jitter, 0);
play(200, 0, 14);
play(200, 0, 30);

// A delayed snapshot of the ascent used to undo a landing on B when RTT exceeded 400 ms.
function testDelayedB(oneWayTicks: number) {
  const b = new OnlineMotion(director);
  const server = initial();
  const expected = initial();
  const commands = new Map<number, PlayerBInput>();
  const packets: { at: number; snapshot: BallSnapshot; events: SimEvent[] }[] = [];
  const played: string[] = [];
  for (let i = 1; i <= 245; i++) {
    const now = i * dt * 1000;
    const cycle = (i - 5) % 67;
    const input = { ...idleB, jumpPressed: cycle === 0 && i < 200,
      jumpHeld: i < 200 && cycle >= 0 && cycle < 9, fastFallPressed: i < 200 && cycle === 28 };
    const feedback: SimEvent[] = [];
    const cmd = b.step('B', idleA, input, feedback);
    if (cmd?.b) commands.set(i + oneWayTicks, cmd.b);
    const due = commands.get(i);
    if (due) {
      server.ackTickB = i;
      server.jumpHeld = due.jumpHeld;
    }
    server.serverTick = i;
    const events = stepBallSimulation(server, idleA, due ?? { ...idleB, jumpHeld: server.jumpHeld }, ctx);
    // Ordered socket with intermittent downlink jitter and batched deliveries.
    if (events.length || i % 2 === 0) {
      packets.push({ at: i + oneWayTicks + (i % 11 < 4 ? 5 : 0), snapshot: { ...server }, events });
    }
    while (packets.length && packets[0].at <= i) {
      const packet = packets.shift()!;
      for (const e of packet.events) b.receiveEvent('B', e, feedback);
      b.receive(packet.snapshot, 'B', now);
    }
    b.render('B', now, dt);
    const expectedEvents = stepBallSimulation(expected, idleA, input, ctx);
    assert.deepEqual(feedback, expectedEvents, 'delayed or repeated B feedback on frame ' + i);
    played.push(...feedback.map(e => e.type));
    assert.equal(b.view.grounded, expected.grounded, 'ground state on frame ' + i);
    assert.ok(Math.abs(b.view.y - expected.y) < 0.001, 'vertical rewind on frame ' + i);
    assert.equal(b.view.intentBActive, expected.intentBActive, 'intent on frame ' + i);
  }
  assert.equal(played.filter(t => t === 'JUMP_START').length, 3);
  assert.equal(played.filter(t => t === 'GROUND_POUND_IMPACT').length, 3);
  assert.equal(b.metrics(4100).pendingInputs, 0);
  console.log('PASS B jump, release, impact, ordered jitter, RTT ms', Math.round(oneWayTicks * dt * 2000));
}
for (const ticks of [4, 12, 15, 20]) testDelayedB(ticks);

const b = new OnlineMotion(director);
const feedback: SimEvent[] = [];
b.receive(initial(), 'B', 0);
b.receiveEvent('B', { type: 'LANE_CHANGED', value: 1 }, feedback);
b.step('B', idleA, { ...idleB, jumpPressed: true }, feedback);
b.render('B', 8, dt / 2, -dt / 2);
const halfStep = b.view.y;
assert.ok(halfStep > 0 && b.view.x > 0, 'B should respond on the first 120 Hz display frame');
b.render('B', 16, dt / 2, 0);
assert.ok(b.view.y > halfStep, 'repeated pose between simulation ticks');
for (let i = 1; i <= 30; i++) {
  const x = b.view.x;
  b.render('B', 16 + i * dt * 1000, dt);
  if (x < GAME_CONSTANTS.LANE_WIDTH) assert.ok(b.view.x > x, 'stalled lane during snapshot gap');
}
assert.equal(b.view.x, GAME_CONSTANTS.LANE_WIDTH);
b.receive({ ...initial(), serverTick: 32, targetLane: 0 }, 'B', 540);
b.render('B', 540, dt);
assert.ok(b.view.x < GAME_CONSTANTS.LANE_WIDTH, 'authoritative reversal ignored');
b.receiveEvent('B', { type: 'SHIELD_HIT' }, feedback);
b.receiveEvent('B', { type: 'SPRING_LAUNCH' }, feedback);
assert.deepEqual(feedback.map(e => e.type), ['LANE_CHANGED', 'JUMP_START', 'SHIELD_HIT', 'SPRING_LAUNCH']);
console.log('PASS B 120 Hz, continuous remote lane, server-only effects');
