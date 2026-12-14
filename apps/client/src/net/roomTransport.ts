import { Client, type Room } from '@colyseus/sdk';
import {
  BiomeDirector,
  ChunkGenerator,
  type BallSnapshot,
  createInitialBallState,
  stepBallSimulation,
  type ActiveChunk,
  type BiomeConfig,
  type PlayerAInput,
  type PlayerBInput,
  type PlayerRole,
  type RoomPhase,
  type SharedBallState,
  type SimEvent,
} from '@hamster/shared';
import { OnlineMotion } from './onlineMotion';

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
  renderFrame?(now: number, dt: number, remainder?: number): void;
  metrics?(now: number): ReturnType<OnlineMotion['metrics']> & { rttMs: number | null };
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
 * 3. 按 serverTick 对账并重放未确认的操作，按角色处理队友动作与本地反馈
 */
export class ColyseusRoomTransport implements RoomTransport {
  readonly session: RoomSessionInfo;
  get state(): SharedBallState { return this.motion.view; }
  private motion: OnlineMotion;
  private pingAt = -Infinity;
  private rttMs: number | null = null;
  private lobbyKey = '';
  activeChunks: ActiveChunk[] = [];

  private readonly room: Room<any>;
  private readonly director = new BiomeDirector({ biomeSequence: ['mini_cheese_town'] });
  private generator: ChunkGenerator;
  private callbacks: OnlineTransportCallbacks;

  private phase: RoomPhase = 'LOBBY';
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
    this.motion = new OnlineMotion(this.director);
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

    const cmd = this.motion.step(this.session.localRole === 'B' ? 'B' : 'A', inputA, inputB, events);
    if (cmd?.a) this.room.send('input_a', cmd.a);
    if (cmd?.b) this.room.send('input_b', cmd.b);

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

    this.ensureAheadChunks();
    return events;
  }

  renderFrame(now: number, dt: number, remainder = 0): void {
    if (!this.isSimActive()) return;
    this.motion.render(this.session.localRole === 'B' ? 'B' : 'A', now, dt, remainder);
    if (now - this.pingAt >= 1000) {
      this.pingAt = performance.now();
      this.room.send('net_ping', this.pingAt);
    }
  }

  metrics(now: number) {
    return { ...this.motion.metrics(now), rttMs: this.rttMs };
  }

  restart(newSeed = this.session.mapSeed): void {
    this.resetMapWithSeed(newSeed);
  }

  disconnect(): void {
    void this.room.leave().catch(() => {});
  }

  private bindRoomEvents(): void {
    this.room.onMessage('net_pong', (stamp: number) => {
      if (stamp === this.pingAt) this.rttMs = Math.max(0, performance.now() - stamp);
    });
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
        this.motion.receiveEvent(this.session.localRole === 'B' ? 'B' : 'A', ev, this.pendingServerEvents);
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

      const resumed = this.phase === 'PAUSED' && nextPhase === 'RUNNING';
      this.phase = nextPhase;
      if (state.ball && (nextPhase === 'RUNNING' || nextPhase === 'FINISHED' || nextPhase === 'PAUSED')) {
        this.motion.receive(
          state.ball.toJSON() as BallSnapshot,
          this.session.localRole === 'B' ? 'B' : 'A', performance.now(),
          nextPhase !== 'RUNNING' || resumed || document.hidden);
      }
      if (nextPhase !== 'RUNNING' || resumed || this.lobbyKey !== 'RUNNING') {
        this.emitLobbySnapshot();
      }
    });

    this.room.onLeave((code) => {
      this.phase = 'LOBBY';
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

    const key = effectivePhase === 'RUNNING' ? 'RUNNING' :
      JSON.stringify([effectivePhase, Math.ceil(state.countdownSec), state.pausedReason,
        state.mapSeed, this.session.localRole, players]);
    if (key === this.lobbyKey) return;
    this.lobbyKey = key;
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
    this.motion = new OnlineMotion(this.director);
    this.pendingServerEvents = [];
    this.pingAt = -Infinity;
    this.rttMs = null;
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
