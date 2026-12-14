import { Room, type Client } from '@colyseus/core';
import {
  BiomeDirector,
  ChunkGenerator,
  GAME_CONSTANTS,
  createInitialBallState,
  stepBallSimulation,
  type ActiveChunk,
  type PlayerAInput,
  type PlayerBInput,
  type PlayerRole,
  type SharedBallState,
} from '@hamster/shared';
import { HamsterRoomState, PlayerSeatSchema } from './HamsterState';

export interface HamsterCreateOptions {
  roomCode?: string;
  biomeSequence?: string[];
}

export interface HamsterJoinOptions {
  nickname?: string;
}

const LOBBY_CHANNEL = '$hamster_room_codes';
const RECONNECT_GRACE_SEC = 15;
const COUNTDOWN_DURATION_SEC = 3.0;

/**
 * 双人共控仓鼠球权威游戏房间：
 * - 最大 2 人（A 领航鼠控水平轴，B 弹跳鼠控垂直轴）
 * - 服务端 60Hz 固定步长运行 @hamster/shared 的确定性仿真核，30Hz 二进制增量广播
 * - 支持大厅一键互换 A/B、3 秒同步倒计时、15 秒断线暂停重连与原房“再来一局”
 */
export class HamsterRoom extends Room<{ state: HamsterRoomState }> {
  maxClients = 2;
  patchRate = Math.round(1000 / 30); // 30Hz 增量状态补丁

  private director!: BiomeDirector;
  private generator!: ChunkGenerator;
  private simState!: SharedBallState;
  private activeChunks: ActiveChunk[] = [];
  private simAccumulator = 0;
  private countdownRemaining = 0;
  private phaseBeforePause: 'COUNTDOWN' | 'RUNNING' = 'RUNNING';
  private msgRateBuckets = new Map<string, { windowStartMs: number; count: number }>();

  private allowMessage(sessionId: string): boolean {
    const now = Date.now();
    let bucket = this.msgRateBuckets.get(sessionId);
    if (!bucket || now - bucket.windowStartMs >= 1000) {
      bucket = { windowStartMs: now, count: 1 };
      this.msgRateBuckets.set(sessionId, bucket);
      return true;
    }
    bucket.count += 1;
    return bucket.count <= 120;
  }

  // Preserve edge order when several WebSocket messages arrive in one tick.
  private inputsA: PlayerAInput[] = [];
  private inputsB: PlayerBInput[] = [];

  private accepts(seq: unknown, queue: { seq: number }[], ack: number): seq is number {
    return typeof seq === 'number' && Number.isInteger(seq) && seq <= 0xffffffff &&
      seq > (queue.at(-1)?.seq ?? ack) && queue.length < 24;
  }

  async onCreate(options: HamsterCreateOptions): Promise<void> {
    if (options.roomCode) {
      this.roomId = options.roomCode;
      await this.presence.sadd(LOBBY_CHANNEL, this.roomId);
    }

    // 私密房号模式：不进入随机公开匹配，只能通过指定房号进入
    await this.setPrivate(true);

    this.director = new BiomeDirector({
      biomeSequence: options.biomeSequence ?? ['mini_cheese_town'],
    });

    const state = new HamsterRoomState();
    state.roomCode = this.roomId;
    state.phase = 'LOBBY';
    state.biomeId = this.director.getBiomeAtDistance(0).id;
    this.setState(state);

    this.resetSimulation(this.generateSeed());
    this.registerMessageHandlers();

    this.setSimulationInterval((deltaMs) => this.onSimulationTick(deltaMs), 1000 / 60);
  }

  onJoin(client: Client, options: HamsterJoinOptions): void {
    const role = this.pickAvailableRole();
    const seat = new PlayerSeatSchema();
    seat.sessionId = client.sessionId;
    seat.nickname = (options.nickname ?? '').trim().slice(0, 14) || `仓鼠 ${role}`;
    seat.role = role;
    seat.ready = false;
    seat.connected = true;

    this.state.players.set(client.sessionId, seat);
    console.log(
      `[HamsterRoom:${this.roomId}] join ${client.sessionId} role=${role} total=${this.state.players.size}`
    );

    // 告知客户端其分配到的角色与房间号
    client.send('seat_assigned', {
      sessionId: client.sessionId,
      roomCode: this.state.roomCode,
      role,
    });
  }

  async onLeave(client: Client, code?: number): Promise<void> {
    const consented = code === 4000;
    const seat = this.state.players.get(client.sessionId);
    if (!seat) return;

    seat.connected = false;

    const inMatch =
      this.state.phase === 'RUNNING' || this.state.phase === 'COUNTDOWN';

    if (inMatch && !consented) {
      this.phaseBeforePause =
        this.state.phase === 'COUNTDOWN' ? 'COUNTDOWN' : 'RUNNING';
      this.state.phase = 'PAUSED';
      this.state.pausedReason = `搭档 ${seat.nickname} 断线，等待重连（${RECONNECT_GRACE_SEC}s）`;

      try {
        await this.allowReconnection(client, RECONNECT_GRACE_SEC);
        seat.connected = true;
        this.state.pausedReason = '';
        this.state.phase = this.phaseBeforePause;
        return;
      } catch {
        // 超时未重连：体面结算当前里程，保留留存玩家在大厅重开
        this.state.players.delete(client.sessionId);
        this.msgRateBuckets.delete(client.sessionId);
        this.state.pausedReason = '';
        this.state.phase = 'FINISHED';
        this.simState.alive = false;
        this.state.ball.syncFromShared(this.simState);
        await this.unlock();
        return;
      }
    }

    this.state.players.delete(client.sessionId);
    this.msgRateBuckets.delete(client.sessionId);

    // 若在大厅或结算阶段有玩家离开，解锁房间并取消另一方准备状态
    if (this.state.phase !== 'RUNNING') {
      await this.unlock();
      for (const other of this.state.players.values()) {
        other.ready = false;
      }
      if (this.state.phase === 'PAUSED' || this.state.phase === 'COUNTDOWN') {
        this.state.phase = 'LOBBY';
        this.countdownRemaining = 0;
        this.state.countdownSec = 0;
        this.state.pausedReason = '';
      }
    }
    console.log(
      `[HamsterRoom:${this.roomId}] leave ${client.sessionId} code=${code ?? 'none'} phase=${this.state.phase} remaining=${this.state.players.size}`
    );
  }

  async onDispose(): Promise<void> {
    if (this.roomId) {
      await this.presence.srem(LOBBY_CHANNEL, this.roomId);
    }
  }

  private registerMessageHandlers(): void {
    // 1. 准备 / 取消准备
    this.onMessage('toggle_ready', (client) => {
      if (this.state.phase !== 'LOBBY' && this.state.phase !== 'FINISHED') return;
      const seat = this.state.players.get(client.sessionId);
      if (!seat) return;

      seat.ready = !seat.ready;
      console.log(
        `[HamsterRoom:${this.roomId}] toggle_ready ${client.sessionId} role=${seat.role} ready=${seat.ready} phase=${this.state.phase}`
      );
      this.tryStartCountdown();
    });

    // 2. 互换 A / B 仓鼠职责
    this.onMessage('swap_roles', (client) => {
      if (this.state.phase !== 'LOBBY' && this.state.phase !== 'FINISHED') return;
      const seats = Array.from(this.state.players.values());
      if (seats.length === 2) {
        const firstWasA = seats[0].role === 'A';
        seats[0].role = firstWasA ? 'B' : 'A';
        seats[1].role = firstWasA ? 'A' : 'B';
      } else {
        for (const seat of seats) {
          seat.role = seat.role === 'A' ? 'B' : 'A';
        }
      }
      for (const seat of seats) {
        seat.ready = false;
      }
      console.log(
        `[HamsterRoom:${this.roomId}] swap_roles by ${client.sessionId} roles=${JSON.stringify(this.getRoleMap())}`
      );
      this.broadcast('roles_swapped', this.getRoleMap());
    });

    // 3. 原房再来一局
    this.onMessage('request_restart', (client) => {
      if (this.state.phase !== 'FINISHED') return;
      const seat = this.state.players.get(client.sessionId);
      if (!seat) return;
      seat.ready = true;
      this.tryStartCountdown();
    });

    this.onMessage('net_ping', (client, stamp: unknown) => {
      if (typeof stamp === 'number' && Number.isFinite(stamp) && this.allowMessage(client.sessionId)) {
        client.send('net_pong', stamp);
      }
    });

    // 4. 玩家 A 水平输入（严格校验角色权限）
    this.onMessage('input_a', (client, payload: unknown) => {
      if (this.state.phase !== 'RUNNING' && this.state.phase !== 'COUNTDOWN') return;
      if (!this.allowMessage(client.sessionId)) return;
      if (!payload || typeof payload !== 'object') return;
      const p = payload as Partial<PlayerAInput>;
      const seat = this.state.players.get(client.sessionId);
      if (!seat || seat.role !== 'A') return;

      if (!this.accepts(p.seq, this.inputsA, this.simState.lastAckSeqA)) return;
      this.inputsA.push({
        seq: p.seq,
        laneDelta: p.laneDelta === -1 || p.laneDelta === 1 ? p.laneDelta : 0,
        dashPressed: p.dashPressed === true,
      });
    });

    // 5. 玩家 B 垂直输入（严格校验角色权限）
    this.onMessage('input_b', (client, payload: unknown) => {
      if (this.state.phase !== 'RUNNING' && this.state.phase !== 'COUNTDOWN') return;
      if (!this.allowMessage(client.sessionId)) return;
      if (!payload || typeof payload !== 'object') return;
      const p = payload as Partial<PlayerBInput>;
      const seat = this.state.players.get(client.sessionId);
      if (!seat || seat.role !== 'B') return;

      if (!this.accepts(p.seq, this.inputsB, this.simState.lastAckSeqB)) return;
      this.inputsB.push({
        seq: p.seq,
        jumpPressed: p.jumpPressed === true,
        jumpHeld: p.jumpHeld === true,
        fastFallPressed: p.fastFallPressed === true,
      });
    });
  }

  private tryStartCountdown(): void {
    const seats = Array.from(this.state.players.values());
    if (seats.length !== 2) return;
    if (!seats.every((s) => s.connected && s.ready)) return;
    // 防御性确保双人角色始终一 A 一 B，避免异常情况下角色重叠
    if (seats[0].role === seats[1].role) {
      seats[0].role = 'A';
      seats[1].role = 'B';
    }

    const newSeed = this.generateSeed();
    this.resetSimulation(newSeed);
    this.state.phase = 'COUNTDOWN';
    this.countdownRemaining = COUNTDOWN_DURATION_SEC;
    this.state.countdownSec = COUNTDOWN_DURATION_SEC;
    this.state.pausedReason = '';
    void this.lock();

    console.log(
      `[HamsterRoom:${this.roomId}] start_countdown seed=${newSeed} roles=${JSON.stringify(this.getRoleMap())}`
    );
    this.broadcast('match_countdown', {
      mapSeed: newSeed,
      countdownSec: COUNTDOWN_DURATION_SEC,
      roles: this.getRoleMap(),
    });
  }

  private onSimulationTick(deltaMs: number): void {
    const dt = Math.min(0.05, deltaMs / 1000);

    if (this.state.phase === 'LOBBY' || this.state.phase === 'FINISHED') {
      const seats = Array.from(this.state.players.values());
      if (seats.length === 2 && seats.every((s) => s.connected && s.ready)) {
        this.tryStartCountdown();
      }
      return;
    }

    if (this.state.phase === 'COUNTDOWN') {
      this.countdownRemaining = Math.max(0, this.countdownRemaining - dt);
      this.state.countdownSec = Number(this.countdownRemaining.toFixed(2));
      if (this.countdownRemaining <= 0) {
        this.state.phase = 'RUNNING';
        this.simAccumulator = 0;
        console.log(`[HamsterRoom:${this.roomId}] match_started seed=${this.state.mapSeed}`);
        this.broadcast('match_started', { mapSeed: this.state.mapSeed });
      }
      return;
    }

    if (this.state.phase !== 'RUNNING') return;

    this.simAccumulator += dt;
    const fixedDt = GAME_CONSTANTS.FIXED_DT;

    while (this.simAccumulator >= fixedDt) {
      const started = performance.now();
      const ball = this.state.ball;
      ball.serverTick++;
      // Do not overwrite a lane change still in the physics input buffer.
      const nextA = this.simState.laneBufferDelta && this.inputsA[0]?.laneDelta
        ? undefined : this.inputsA.shift();
      const nextB = this.inputsB.shift();
      if (nextA) ball.ackTickA = ball.serverTick;
      if (nextB) {
        ball.ackTickB = ball.serverTick;
        ball.jumpHeld = nextB.jumpHeld;
      }
      const inputA: PlayerAInput = nextA ?? { seq: 0, laneDelta: 0, dashPressed: false };
      const inputB = nextB ?? {
        seq: 0, jumpPressed: false, jumpHeld: ball.jumpHeld, fastFallPressed: false,
      };

      const biome = this.director.getBiomeAtDistance(this.simState.z);
      this.state.biomeId = biome.id;

      const events = stepBallSimulation(this.simState, inputA, inputB, {
        dt: fixedDt,
        targetRunSpeed: this.director.getTargetRunSpeed(this.simState.z),
        physics: biome.physicsModifiers,
        activeChunks: this.activeChunks,
      });

      this.ensureAheadChunks();
      this.simAccumulator -= fixedDt;
      // Sample the cost of simulation + chunk generation, excluding socket I/O.
      ball.tickMs = Math.round((performance.now() - started) * 1000) / 1000;

      if (events.length > 0) {
        this.broadcast('sim_events', events);
        if (events.some((ev) => ev.type === 'GAME_OVER')) {
          this.state.phase = 'FINISHED';
          for (const seat of this.state.players.values()) {
            seat.ready = false;
          }
          void this.unlock();
          break;
        }
      }
    }

    this.state.ball.syncFromShared(this.simState);
  }

  private resetSimulation(mapSeed: number): void {
    this.state.mapSeed = mapSeed;
    this.generator = new ChunkGenerator(mapSeed, this.director);
    this.activeChunks = [];
    this.simState = createInitialBallState(
      this.director.getBiomeAtDistance(0).physicsModifiers.baseRunSpeed
    );
    this.inputsA.length = this.inputsB.length = 0;
    const ball = this.state.ball;
    ball.serverTick = ball.ackTickA = ball.ackTickB = ball.tickMs = 0;
    ball.jumpHeld = false;
    this.ensureAheadChunks();
    this.state.ball.syncFromShared(this.simState);
  }

  private ensureAheadChunks(): void {
    while (
      this.activeChunks.length === 0 ||
      this.activeChunks[this.activeChunks.length - 1].endZ < this.simState.z + 200
    ) {
      this.activeChunks.push(this.generator.generateNextChunk());
    }
    while (this.activeChunks.length > 0 && this.activeChunks[0].endZ < this.simState.z - 45) {
      this.activeChunks.shift();
    }
  }

  private pickAvailableRole(): PlayerRole {
    let hasA = false;
    for (const seat of this.state.players.values()) {
      if (seat.role === 'A') hasA = true;
    }
    return hasA ? 'B' : 'A';
  }

  private getRoleMap(): Record<string, PlayerRole> {
    const out: Record<string, PlayerRole> = {};
    for (const [id, seat] of this.state.players.entries()) {
      out[id] = seat.role;
    }
    return out;
  }

  private generateSeed(): number {
    return ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1337;
  }
}
