import {
  GAME_CONSTANTS, createInitialBallState, stepBallSimulation,
  type BallSnapshot, type BiomeDirector, type PlayerAInput, type PlayerBInput,
  type PlayerRole, type SharedBallState,
} from '@hamster/shared';

const DT = GAME_CONSTANTS.FIXED_DT;
const MAX_LEAD = 0.25;
const HISTORY = 60;
const IDLE_A: PlayerAInput = { seq: 0, laneDelta: 0, dashPressed: false };
const IDLE_B: PlayerBInput = { seq: 0, jumpPressed: false, jumpHeld: false, fastFallPressed: false };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
interface Command {
  frame: number;
  seq: number;
  a?: PlayerAInput;
  b?: PlayerBInput;
}

/**
 * No DOM or sockets. The snapshot is immutable, simulation runs at 60Hz,
 * and the renderer reads a separate pose on the display clock.
 */
export class OnlineMotion {
  readonly view: SharedBallState;
  private readonly predicted: SharedBallState;
  private snapshots: BallSnapshot[] = [];
  private pending: Command[] = [];
  private frame = 0;
  private sequence = 0;
  private held = false;
  private ackOffset?: number;
  private correction = 0;
  private lastArrival = 0;
  private sampleTimes: number[] = [];
  private jitter = 0;
  private error = 0;
  private partnerTick = 0;

  constructor(private director: BiomeDirector) {
    this.view = createInitialBallState(director.getBiomeAtDistance(0).physicsModifiers.baseRunSpeed);
    this.predicted = { ...this.view };
  }

  private advance(a: PlayerAInput, b: PlayerBInput): void {
    const z = this.predicted.z;
    stepBallSimulation(this.predicted, a, b, {
      dt: DT, targetRunSpeed: this.director.getTargetRunSpeed(z),
      physics: this.director.getBiomeAtDistance(z).physicsModifiers,
      activeChunks: [], // Never repeat collisions, scores or entity side effects during replay.
    });
  }

  step(role: PlayerRole, a: PlayerAInput, b: PlayerBInput): Command | undefined {
    this.frame++;
    let cmd: Command | undefined;
    if (role === 'A' && (a.laneDelta || a.dashPressed)) {
      cmd = { frame: this.frame, seq: ++this.sequence, a: { ...a, seq: this.sequence } };
    } else if (role === 'B' && (b.jumpPressed || b.fastFallPressed || b.jumpHeld !== this.held)) {
      // Release edges need their own sequence even when neither button was pressed.
      this.held = b.jumpHeld;
      cmd = { frame: this.frame, seq: ++this.sequence, b: { ...b, seq: this.sequence } };
    }
    if (cmd) {
      this.pending.push(cmd);
      if (this.pending.length > HISTORY) this.pending.shift();
    }
    this.advance(cmd?.a ?? IDLE_A, cmd?.b ?? { ...IDLE_B, jumpHeld: this.held });
    return cmd;
  }

  /** Consume one decoded schema copy, never the live mutable Colyseus object. */
  receive(s: BallSnapshot, role: PlayerRole, now: number, reset = false): void {
    const prev = this.snapshots.at(-1);
    if (!reset && prev && s.serverTick <= prev.serverTick) return;
    const gap = now - this.lastArrival;
    if (reset || (prev && gap > 1500)) {
      this.snapshots.length = this.sampleTimes.length = 0;
      this.jitter = this.correction = 0;
      this.ackOffset = undefined;
      this.partnerTick = s.serverTick;
      Object.assign(this.view, s);
    } else if (prev) {
      const variation = Math.abs(gap - (s.serverTick - prev.serverTick) * DT * 1000);
      this.jitter += (variation - this.jitter) / 8;
    }
    this.lastArrival = now;
    this.sampleTimes.push(now);
    while (this.sampleTimes[0] <= now - 1000) this.sampleTimes.shift();
    this.snapshots.push(s);
    if (this.snapshots.length > 16) this.snapshots.shift();

    const horizontal = role === 'A';
    const ack = horizontal ? s.lastAckSeqA : s.lastAckSeqB;
    const tick = horizontal ? s.ackTickA : s.ackTickB;
    const axis = horizontal ? 'x' : 'y';
    const before = this.predicted[axis];
    // Map the server's execution tick to our original input frame. When a packet
    // is acknowledged mid-jump this retains elapsed flight time, including holds.
    while (this.pending.length && this.pending[0].seq <= ack) {
      const sent = this.pending.shift()!;
      if (sent.seq === ack) this.ackOffset = sent.frame - tick;
    }
    while (this.pending.length && this.pending[0].frame <= this.frame - HISTORY) {
      this.pending.shift();
    }

    Object.assign(this.predicted, s);
    const firstPending = this.pending[0]?.frame ?? this.frame + 1;
    const acknowledgedFrame = this.ackOffset === undefined
      ? this.frame : s.serverTick + this.ackOffset;
    const start = Math.max(this.frame - HISTORY + 1,
      Math.min(firstPending, Math.max(this.frame - 23, acknowledgedFrame + 1)));
    let held = s.jumpHeld;
    let index = 0;
    for (let f = start; f <= this.frame; f++) {
      const cmd = this.pending[index]?.frame === f ? this.pending[index++] : undefined;
      if (cmd?.b) held = cmd.b.jumpHeld;
      this.advance(cmd?.a ?? IDLE_A, cmd?.b ?? { ...IDLE_B, jumpHeld: held });
    }
    this.error = Math.abs(before - this.predicted[axis]);
    this.correction = reset || gap > 1500 ? 0 : this.correction + before - this.predicted[axis];
    // Keep HUD and game outcomes strictly authoritative, independent of replay ticks.
    const { x, y, z, targetLane } = this.view;
    Object.assign(this.view, s, { x, y, z, targetLane });
  }

  render(role: PlayerRole, now: number, dt: number): void {
    const s = this.snapshots.at(-1);
    if (!s) return;
    const v = this.view;
    const p = this.predicted;
    const age = Math.max(0, (now - this.lastArrival) / 1000);
    const elapsed = Math.min(dt, Math.max(0, MAX_LEAD - age + dt));
    const desired = s.z + s.speed * Math.min(age, MAX_LEAD);
    const base = s.speed * elapsed;
    // Normal correction is speed-limited. Following a stall allow faster recovery
    // without snapping, reversing, or advancing forever on stale packets.
    const error = desired - v.z - base;
    const limit = base * (Math.abs(error) > 1 ? 0.5 : 0.1);
    v.z += base + clamp(error * (1 - Math.exp(-dt / 0.15)), -limit, limit);

    const delayTicks = clamp(4 + this.jitter * 0.12, 4, 6);
    const target = Math.min(s.serverTick, s.serverTick + age / DT - delayTicks);
    const next = this.partnerTick + dt / DT;
    this.partnerTick = clamp(next + clamp(target - next, -dt * 10, dt * 10),
      Math.max(this.snapshots[0].serverTick, target - 6), s.serverTick);
    const hi = this.snapshots.findIndex(sample => sample.serverTick >= this.partnerTick);
    const end = this.snapshots[hi] ?? s;
    const start = this.snapshots[hi - 1] ?? end;
    const t = clamp((this.partnerTick - start.serverTick) / Math.max(1, end.serverTick - start.serverTick), 0, 1);
    const sample = (key: 'x' | 'y' | 'vx' | 'vy') => start[key] + (end[key] - start[key]) * t;

    this.correction *= Math.exp(-dt * 20);
    if (Math.abs(this.correction) < 0.001) this.correction = 0;
    if (role === 'A') {
      v.x = clamp(p.x + this.correction, -GAME_CONSTANTS.LANE_WIDTH, GAME_CONSTANTS.LANE_WIDTH);
      v.vx = p.vx;
      v.targetLane = p.targetLane;
      v.y = sample('y');
      v.vy = sample('vy');
      v.action = p.action === 'DASH' ? 'DASH' : end.action;
      v.grounded = end.grounded;
    } else {
      v.y = Math.max(0, p.y + this.correction);
      v.vy = p.vy;
      v.grounded = p.grounded;
      v.action = p.action;
      v.x = sample('x');
      v.vx = sample('vx');
      v.targetLane = end.targetLane;
    }
  }

  metrics(now: number) {
    const last = this.snapshots.at(-1);
    return {
      snapshotHz: this.sampleTimes.filter(time => time > now - 1000).length,
      snapshotAgeMs: last ? Math.max(0, now - this.lastArrival) : null,
      jitterMs: this.jitter,
      predictionError: this.error,
      pendingInputs: this.pending.length,
      serverTickMs: last?.tickMs ?? null,
      serverTick: last?.serverTick ?? 0,
    };
  }
}
