import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { startHamsterServer } from '../apps/server/src/index';
import { ColyseusRoomTransport } from '../apps/client/src/net/roomTransport';

// Exercise both production transport instances, including the SDK decoder.
// Only the page visibility flag is needed outside a browser.
Object.defineProperty(globalThis, 'document', { value: { hidden: false }, configurable: true });
const server = await startHamsterServer(0);
const base = 'http://127.0.0.1:' + server.port;
const clients: ColyseusRoomTransport[] = [];
try {
  for (const role of ['A', 'B']) {
    if (role === 'B') await sleep(200);
    clients.push(await ColyseusRoomTransport.connectByRoomCode(base, 'REAL2', role));
  }
  const [a, b] = clients;
  a.toggleReady();
  b.toggleReady();
  for (let i = 0; i < 100 && !clients.every(c => c.isSimActive()); i++) await sleep(50);
  assert.ok(clients.every(c => c.isSimActive()));
  assert.equal(a.session.localRole, 'A');
  assert.equal(b.session.localRole, 'B');
  let maxRight = 0;
  let jump = 0;
  const bEffects: [number, string][] = [];
  for (let frame = 0; frame < 115; frame++) {
    const now = performance.now();
    for (const c of clients) {
      const events = c.step({ seq: 0, laneDelta: frame === 8 ? 1 : frame === 14 ? -1 : frame === 55 ? -1 : 0,
        dashPressed: false }, { seq: 0, jumpPressed: frame === 8, jumpHeld: frame >= 8 && frame < 17,
        fastFallPressed: frame === 25 }, 1 / 60);
      c.renderFrame(now, 1 / 60);
      if (c === b) {
        for (const { type } of events) {
          if (['JUMP_START', 'FAST_FALL_START', 'GROUND_POUND_IMPACT'].includes(type)) {
            bEffects.push([frame, type]);
          }
          if (type === 'GROUND_POUND_IMPACT') assert.equal(b.state.y, 0);
        }
        if (frame === 8) assert.ok(b.state.y > 0 && b.state.intentBActive);
        if (frame === 25) assert.ok(b.state.vy < 0);
      }
    }
    maxRight = Math.max(maxRight, a.state.x);
    jump = Math.max(jump, b.state.y);
    if (frame === 48) for (const c of clients) assert.ok(Math.abs(c.state.x) < 0.05);
    await sleep(1000 / 60);
  }
  assert.ok(maxRight > 1.6 && jump > 0.5);
  assert.deepEqual(bEffects.slice(0, 2), [[8, 'JUMP_START'], [25, 'FAST_FALL_START']]);
  assert.equal(bEffects[2]?.[1], 'GROUND_POUND_IMPACT');
  assert.equal(bEffects.length, 3, 'server echo played an effect twice');
  for (const c of clients) {
    const m = c.metrics(performance.now());
    assert.ok(Math.abs(c.state.x + 2.6) < 0.05 && c.state.z > 20);
    assert.ok(m.rttMs !== null && m.snapshotHz > 0 && m.serverTick > 0);
    assert.equal(m.pendingInputs, 0);
    console.log('PASS', c.session.localRole, c.state.x, c.state.z, m);
  }
  assert.ok(Math.abs(a.state.z - b.state.z) < 1.5);
} finally {
  for (const c of clients) c.disconnect();
  await sleep(100);
  await server.close();
}
