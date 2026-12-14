import assert from 'node:assert/strict';
import { DualInputController } from '../apps/client/src/input/inputController';
import { PerformancePanel } from '../apps/client/src/core/performancePanel';
import type { RoomTransport } from '../apps/client/src/net/roomTransport';

// Isolated process with only the DOM surfaces used by the input controller and panel.
const surface = new EventTarget() as Window;
const rows = Array.from({ length: 11 }, () => ({ textContent: '' }));
const panel = { hidden: false, querySelectorAll: () => rows };
Object.assign(globalThis, {
  window: surface, Element: class {}, HTMLInputElement: class {},
  document: { hidden: false, getElementById: () => panel }, location: { search: '?perf=1' },
});
function send(type: string, y = 100, code = 'Space'): number {
  const points = [{ clientX: 50, clientY: y }];
  const event = Object.assign(new Event(type, { cancelable: true }), {
    code, touches: type === 'touchend' ? [] : points, changedTouches: points,
  });
  surface.dispatchEvent(event);
  return event.timeStamp;
}

const ctl = new DualInputController(surface);
const monitor = new PerformancePanel();
ctl.setActiveRole('B');
const touchAt = send('touchstart');
assert.equal(ctl.verticalImpulseAt, touchAt);
assert.ok(ctl.consumeInputB().jumpPressed);
send('touchend', 10);
assert.deepEqual(ctl.consumeInputB(), { seq: 1, jumpPressed: false, jumpHeld: false, fastFallPressed: false });

send('touchstart');
send('touchmove', 117);
assert.equal(ctl.consumeInputB().fastFallPressed, false);
const swipeAt = send('touchmove', 129);
assert.equal(ctl.verticalImpulseAt, swipeAt);
assert.deepEqual(ctl.consumeInputB(), { seq: 3, jumpPressed: false, jumpHeld: false, fastFallPressed: true });
send('touchmove', 150);
send('touchend', 170);
assert.equal(ctl.consumeInputB().fastFallPressed, false);
assert.equal(ctl.verticalImpulseAt, null);
send('touchstart');
send('touchcancel');
assert.equal(ctl.verticalImpulseAt, null);

const keyAt = send('keydown');
assert.equal(ctl.verticalImpulseAt, keyAt);
assert.equal(ctl.consumeInputB().jumpPressed, true);
send('keyup');
assert.equal(ctl.consumeInputB().jumpHeld, false);
const transport = { session: { localRole: 'B' }, isSimActive: () => true } as RoomTransport;
monitor.update(17, keyAt + 17, transport, 100, keyAt);
for (let i = 0; i < 30; i++) monitor.update(17, keyAt + 34 + i * 17, transport, 100, null);
assert.equal(rows.at(-1)?.textContent, '17.0');
transport.session.localRole = 'A';
monitor.update(500, keyAt + 1200, transport, 100, null);
assert.equal(rows.at(-1)?.textContent, '—');
ctl.setActiveRole('A');
send('keydown');
assert.equal(ctl.verticalImpulseAt, null);
ctl.dispose(surface);
monitor.dispose();
console.log('PASS B touch start, swipe before release, no duplicate, cancel, keyboard and F3 metric');
