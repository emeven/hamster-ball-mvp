import { Client, type Room } from '@colyseus/sdk';
import {
  BiomeDirector,
  ChunkGenerator,
  GAME_CONSTANTS,
  createInitialBallState,
  stepBallSimulation,
  type ActiveChunk,
  type BiomeConfig,
  type LaneIndex,
  type PlayerAInput,
  type PlayerBInput,
  type PlayerRole,
  type RoomPhase,
  type SharedBallState,
  type SimEvent,
} from '@hamster/shared';

export interface RoomPlayerView {
  sessionId: string;
  nickname: string;
  role: PlayerRole;
  ready: boolean;
  connected: boolean;
  isSelf: boolean;
}

export interface RoomLobbySnapshot {
  roomCode: string;
  phase: RoomPhase;
  countdownSec: number;
  pausedReason: string;
  mapSeed: number;
  players: RoomPlayerView[];
  localRole: PlayerRole | 'BOTH';
}

export interface RoomSessionInfo {
  mode: 'LOCAL' | 'ONLINE';
  roomCode: string;
  mapSeed: number;
  localRole: PlayerRole | 'BOTH';
}

export interface RoomTransport {
  readonly session: RoomSessionInfo;
  readonly state: SharedBallState;
  readonly activeChunks: ReadonlyArray<ActiveChunk>;
  isSimActive(): boolean;
  getCurrentBiome(): BiomeConfig;
  step(inputA: PlayerAInput, inputB: PlayerBInput, dt: number): SimEvent[];
  restart(newSeed?: number): void;
  disconnect(): void;
}

export function normalizeRoomCode(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6);
}

export function generateReadableRoomCode(length = 4): string {
  const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

/**
 * 本地同屏双人适配器：直接驱动 @hamster/shared 确定性步进核，无需后端即可测试核心手感。
 */
export class LocalCoopTransport implements RoomTransport {
  readonly session: RoomSessionInfo;
  state: SharedBallState;
  activeChunks: ActiveChunk[] = [];

  private director: BiomeDirector;
  private generator: ChunkGenerator;

  constructor(roomCode = 'LOCAL', mapSeed = Date.now() & 0xfffffff) {
    this.session = {
      mode: 'LOCAL',
      roomCode,
      mapSeed,
      localRole: 'BOTH',
    };
    this.director = new BiomeDirector({ biomeSequence: ['mini_cheese_town'] });
    this.generator = new ChunkGenerator(mapSeed, this.director);
    this.state = createInitialBallState(
      this.director.getBiomeAtDistance(0).physicsModifiers.baseRunSpeed
    );
    this.ensureAheadChunks();
  }

  isSimActive(): boolean {
    return this.state.alive;
  }

  getCurrentBiome(): BiomeConfig {
    return this.director.getBiomeAtDistance(this.state.z);
  }

  step(inputA: PlayerAInput, inputB: PlayerBInput, dt: number): SimEvent[] {
    const biome = this.getCurrentBiome();
    const events = stepBallSimulation(this.state, inputA, inputB, {
      dt,
      targetRunSpeed: this.director.getTargetRunSpeed(this.state.z),
      physics: biome.physicsModifiers,
      activeChunks: this.activeChunks,
    });
    this.ensureAheadChunks();
    return events;
  }

  restart(newSeed = Date.now() & 0xfffffff): void {
    this.session.mapSeed = newSeed;
    this.generator = new ChunkGenerator(newSeed, this.director);
    this.activeChunks = [];
    this.state = createInitialBallState(
      this.director.getBiomeAtDistance(0).physicsModifiers.baseRunSpeed
    );
    this.ensureAheadChunks();
  }

  disconnect(): void {
    // 本地模式无网络连接
  }

  private ensureAheadChunks(): void {
    while (
      this.activeChunks.length === 0 ||
      this.activeChunks[this.activeChunks.length - 1].endZ < this.state.z + 200
    ) {
      this.activeChunks.push(this.generator.generateNextChunk());
    }
    while (this.activeChunks.length > 0 && this.activeChunks[0].endZ < this.state.z - 45) {
      this.activeChunks.shift();
    }
  }
}

export interface OnlineTransportCallbacks {
  onLobbyChange?: (snapshot: RoomLobbySnapshot) => void;
  onRoleChange?: (role: PlayerRole) => void;
  onRolesSwapped?: (newRole: PlayerRole) => void;
  onDisconnected?: (reason: string) => void;
}

/**
 * 真实 Colyseus 联机适配器：
 * 1. 通过 POST /api/room/enter 提交相同房间号获取原子席位票据
 * 2. 使用 @colyseus/sdk 建立 WebSocket 实时增量同步
 * 3. 本端对自己负责的轴做零延迟本地预测，对队友轴做 50ms 阻尼插值，超 0.35m 平滑纠偏
 */
export class ColyseusRoomTransport implements RoomTransport {
  readonly session: RoomSessionInfo;
  readonly state: SharedBallState;
  activeChunks: ActiveChunk[] = [];

  private readonly room: Room<any>;
  private readonly director = new BiomeDirector({ biomeSequence: ['mini_cheese_town'] });
  private generator: ChunkGenerator;
  private callbacks: OnlineTransportCallbacks;

  private phase: RoomPhase = 'LOBBY';
  private lastJumpHeldSent = false;
  private pendingServerEvents: SimEvent[] = [];

  private constructor(
    room: Room<any>,
    roomCode: string,
    initialRole: PlayerRole,
    initialSeed: number,
    callbacks: OnlineTransportCallbacks
  ) {
    this.room = room;
    this.callbacks = callbacks;
    this.session = {
      mode: 'ONLINE',
      roomCode,
      mapSeed: initialSeed,
      localRole: initialRole,
    };
    this.generator = new ChunkGenerator(initialSeed, this.director);
    this.state = createInitialBallState(
      this.director.getBiomeAtDistance(0).physicsModifiers.baseRunSpeed
    );
    this.ensureAheadChunks();
    this.bindRoomEvents();
    if (this.room.state?.players?.size > 0) {
      this.emitLobbySnapshot();
    }
  }

  static async connectByRoomCode(
    apiBaseUrl: string,
    roomCode: string,
    nickname: string,
    callbacks: OnlineTransportCallbacks = {}
  ): Promise<ColyseusRoomTransport> {
    const cleanCode = normalizeRoomCode(roomCode);
    const res = await fetch(`${apiBaseUrl}/api/room/enter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomCode: cleanCode, nickname }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.message ?? `入房失败 (${res.status})`);
    }

    const wsUrl = apiBaseUrl.replace(/^http/, 'ws');
    const client = new Client(wsUrl);
    const room = await client.consumeSeatReservation<any>(data.reservation);

    const initialSeed = Number(room.state?.mapSeed ?? 1337) || 1337;
    const selfSeat = room.state?.players?.get?.(room.sessionId);
    const initialRole: PlayerRole = selfSeat?.role === 'B' ? 'B' : 'A';

    return new ColyseusRoomTransport(room, cleanCode, initialRole, initialSeed, callbacks);
  }

  toggleReady(): void {
    this.room.send('toggle_ready');
  }

  swapRoles(): void {
    this.room.send('swap_roles');
  }

  requestRestart(): void {
    this.room.send('request_restart');
  }

  isSimActive(): boolean {
    return this.phase === 'RUNNING';
  }

  getCurrentBiome(): BiomeConfig {
    return this.director.getBiomeAtDistance(this.state.z);
  }

  step(inputA: PlayerAInput, inputB: PlayerBInput, dt: number): SimEvent[] {
    const events: SimEvent[] = [];
    if (this.pendingServerEvents.length > 0) {
      events.push(...this.pendingServerEvents);
      this.pendingServerEvents = [];
    }

    if (this.phase !== 'RUNNING') {
      return events;
    }

    const role = this.session.localRole;
    const biome = this.getCurrentBiome();

    // 1. 仅上报自己职责轴的输入包
    if (role === 'A' && (inputA.laneDelta !== 0 || inputA.dashPressed)) {
      this.room.send('input_a', inputA);
    } else if (role === 'B') {
      const heldChanged = inputB.jumpHeld !== this.lastJumpHeldSent;
      if (inputB.jumpPressed || inputB.fastFallPressed || heldChanged) {
        this.lastJumpHeldSent = inputB.jumpHeld;
        this.room.send('input_b', inputB);
      }
    }

    // 2. 分轴本地零延迟预测
    // 联机模式下碰撞与道具消耗严格以服务端权威为准，本端仅做自由运动预测与滚筒视觉推进
    for (const chunk of this.activeChunks) {
      for (const obs of chunk.obstacles) {
        if (!obs.consumed && obs.kind === 'ROLLING_HAZARD' && obs.approachSpeed > 0) {
          if (obs.baseZ - this.state.z < 60 && obs.currentZ > this.state.z - 15) {
            obs.currentZ -= obs.approachSpeed * dt;
          }
        }
      }
    }

    stepBallSimulation(
      this.state,
      role === 'A' ? inputA : { seq: 0, laneDelta: 0, dashPressed: false },
      role === 'B'
        ? inputB
        : { seq: 0, jumpPressed: false, jumpHeld: false, fastFallPressed: false },
      {
        dt,
        targetRunSpeed: this.director.getTargetRunSpeed(this.state.z),
        physics: biome.physicsModifiers,
        activeChunks: [],
      }
    );

    // 3. 与服务端 30Hz 增量状态快照平滑对账
    const srvBall = this.room.state?.ball;
    if (srvBall) {
      const partnerAlpha = 1 - Math.exp(-20 * dt); // ~50ms 队友轴插值
      const reconcileAlpha = 1 - Math.exp(-12 * dt);

      if (role === 'A') {
        if (Math.abs(this.state.x - srvBall.x) > 0.35) {
          this.state.x += (srvBall.x - this.state.x) * reconcileAlpha;
        }
        this.state.y += (srvBall.y - this.state.y) * partnerAlpha;
        this.state.vy = srvBall.vy;
        this.state.grounded = srvBall.grounded;
      } else {
        this.state.x += (srvBall.x - this.state.x) * partnerAlpha;
        this.state.vx = srvBall.vx;
        this.state.targetLane = srvBall.targetLane as LaneIndex;
        if (Math.abs(this.state.y - srvBall.y) > 0.35) {
          this.state.y += (srvBall.y - this.state.y) * reconcileAlpha;
        }
      }

      this.state.z += (srvBall.z - this.state.z) * reconcileAlpha;
      if (Math.abs(this.state.z - srvBall.z) > 2.5) {
        this.state.z = srvBall.z;
      }
      this.state.speed = srvBall.speed;
      this.state.action = srvBall.action;
      this.state.shield = srvBall.shield;
      this.state.nuts = srvBall.nuts;
      this.state.synergy = srvBall.synergy;
      this.state.score = srvBall.score;
      this.state.comboCount = srvBall.comboCount;
      this.state.alive = srvBall.alive;
      this.state.invincibleTimer = srvBall.invincibleTimer;
      this.state.goldenTimer = srvBall.goldenTimer;
      this.state.intentADirection = srvBall.intentADirection as -1 | 0 | 1;
      this.state.intentATimer = srvBall.intentATimer;
      this.state.intentBActive = srvBall.intentBActive;
    }

    this.ensureAheadChunks();
    return events;
  }

  restart(newSeed = this.session.mapSeed): void {
    this.resetMapWithSeed(newSeed);
  }

  disconnect(): void {
    void this.room.leave().catch(() => {});
  }

  private bindRoomEvents(): void {
    this.room.onMessage('seat_assigned', (msg: { role: PlayerRole }) => {
      if (msg?.role === 'A' || msg?.role === 'B') {
        this.session.localRole = msg.role;
        this.callbacks.onRoleChange?.(msg.role);
        this.emitLobbySnapshot();
      }
    });

    this.room.onMessage(
      'match_countdown',
      (msg: { mapSeed?: number; roles?: Record<string, PlayerRole> }) => {
        this.phase = 'COUNTDOWN';
        if (typeof msg?.mapSeed === 'number' && msg.mapSeed > 0) {
          this.resetMapWithSeed(msg.mapSeed);
        }
        const myRole = msg?.roles?.[this.room.sessionId];
        if ((myRole === 'A' || myRole === 'B') && myRole !== this.session.localRole) {
          this.session.localRole = myRole;
          this.callbacks.onRoleChange?.(myRole);
        }
        this.emitLobbySnapshot();
      }
    );

    this.room.onMessage('roles_swapped', (roles?: Record<string, PlayerRole>) => {
      const myRole = roles?.[this.room.sessionId];
      if (myRole === 'A' || myRole === 'B') {
        if (myRole !== this.session.localRole) {
          this.session.localRole = myRole;
          this.callbacks.onRoleChange?.(myRole);
        }
        this.callbacks.onRolesSwapped?.(myRole);
      }
      this.emitLobbySnapshot(roles);
    });

    this.room.onMessage('match_started', () => {
      this.phase = 'RUNNING';
      this.emitLobbySnapshot();
    });

    this.room.onMessage('sim_events', (events: SimEvent[]) => {
      if (!Array.isArray(events)) return;
      for (const ev of events) {
        this.pendingServerEvents.push(ev);
        if (ev.targetId) {
          this.markEntityConsumed(ev.targetId);
        }
      }
    });

    this.room.onStateChange((state: any) => {
      const nextPhase = (state.phase as RoomPhase) ?? 'LOBBY';
      const nextSeed = Number(state.mapSeed ?? this.session.mapSeed);
      if (nextSeed > 0 && nextSeed !== this.session.mapSeed) {
        this.resetMapWithSeed(nextSeed);
      }

      const selfSeat = state.players?.get?.(this.room.sessionId);
      if (selfSeat && (selfSeat.role === 'A' || selfSeat.role === 'B')) {
        if (selfSeat.role !== this.session.localRole) {
          this.session.localRole = selfSeat.role;
          this.callbacks.onRoleChange?.(selfSeat.role);
        }
      }

      this.phase = nextPhase;
      if (state.ball && (nextPhase === 'FINISHED' || nextPhase === 'PAUSED' || document.hidden)) {
        this.state.z = state.ball.z;
        this.state.x = state.ball.x;
        this.state.y = state.ball.y;
        this.state.speed = state.ball.speed;
        this.state.shield = state.ball.shield;
        this.state.nuts = state.ball.nuts;
        this.state.synergy = state.ball.synergy;
        this.state.score = state.ball.score;
        this.state.alive = state.ball.alive;
      }
      this.emitLobbySnapshot();
    });

    this.room.onLeave((code) => {
      this.callbacks.onDisconnected?.(`连接已断开 (code=${code})`);
    });
  }

  private emitLobbySnapshot(overrideRoles?: Record<string, PlayerRole>): void {
    const state = this.room.state;
    if (!state) return;

    const players: RoomPlayerView[] = [];
    state.players?.forEach?.((seat: any, key: string) => {
      const roleFromOverride = overrideRoles?.[key];
      const resolvedRole: PlayerRole =
        roleFromOverride === 'A' || roleFromOverride === 'B'
          ? roleFromOverride
          : seat.role === 'B'
            ? 'B'
            : 'A';
      players.push({
        sessionId: key,
        nickname: seat.nickname,
        role: resolvedRole,
        ready: overrideRoles ? false : Boolean(seat.ready),
        connected: Boolean(seat.connected),
        isSelf: key === this.room.sessionId,
      });
    });

    const effectivePhase: RoomPhase =
      this.phase === 'RUNNING'
        ? 'RUNNING'
        : ((state.phase as RoomPhase) ?? this.phase ?? 'LOBBY');

    this.callbacks.onLobbyChange?.({
      roomCode: state.roomCode || this.session.roomCode,
      phase: effectivePhase,
      countdownSec: Number(state.countdownSec ?? 0),
      pausedReason: String(state.pausedReason ?? ''),
      mapSeed: Number(state.mapSeed ?? this.session.mapSeed),
      players,
      localRole: this.session.localRole,
    });
  }

  private resetMapWithSeed(seed: number): void {
    this.session.mapSeed = seed;
    this.generator = new ChunkGenerator(seed, this.director);
    this.activeChunks = [];
    const fresh = createInitialBallState(
      this.director.getBiomeAtDistance(0).physicsModifiers.baseRunSpeed
    );
    Object.assign(this.state, fresh);
    this.ensureAheadChunks();
  }

  private markEntityConsumed(targetId: string): void {
    for (const chunk of this.activeChunks) {
      for (const obs of chunk.obstacles) {
        if (obs.id === targetId) obs.consumed = true;
      }
      for (const col of chunk.collectibles) {
        if (col.id === targetId) col.collected = true;
      }
    }
  }

  private ensureAheadChunks(): void {
    while (
      this.activeChunks.length === 0 ||
      this.activeChunks[this.activeChunks.length - 1].endZ < this.state.z + 200
    ) {
      this.activeChunks.push(this.generator.generateNextChunk());
    }
    while (this.activeChunks.length > 0 && this.activeChunks[0].endZ < this.state.z - 45) {
      this.activeChunks.shift();
    }
  }
}

export const SYNC_TUNING = {
  SERVER_SIM_HZ: 1 / GAME_CONSTANTS.FIXED_DT,
  SERVER_PATCH_HZ: 30,
  RECONCILE_THRESHOLD_METERS: 0.35,
} as const;
