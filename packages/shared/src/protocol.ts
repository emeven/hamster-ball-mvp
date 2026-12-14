export type PlayerRole = 'A' | 'B';
export type LaneIndex = -1 | 0 | 1;

export type RoomPhase = 'LOBBY' | 'COUNTDOWN' | 'RUNNING' | 'PAUSED' | 'FINISHED';

export type BallActionState =
  | 'ROLL'
  | 'DASH'
  | 'JUMP'
  | 'FAST_FALL'
  | 'GOLDEN';

export const GAME_CONSTANTS = {
  FIXED_DT: 1 / 60,
  LANE_WIDTH: 2.6,
  BALL_VISUAL_RADIUS: 0.65,
  /** 宽容碰撞半径（约为视觉半径的 82%），吸收联机延迟造成的视觉误差 */
  BALL_HITBOX_RADIUS: 0.53,
  /** 坚果/能量球拾取判定半径，略大于球体提升爽感 */
  COLLECTIBLE_PICKUP_RADIUS: 0.92,
  /** 变道与跳跃输入缓冲窗口（秒） */
  INPUT_BUFFER_SEC: 0.13,
  /** 离地土狼时间窗口（秒） */
  COYOTE_TIME_SEC: 0.11,
  /** 下砸落地后接变道触发折射连携的时间窗口（秒） */
  REFRACT_WINDOW_SEC: 0.16,
  /** 双人同步触发黄金疾风球的按键窗口（秒） */
  SYNERGY_SYNC_WINDOW_SEC: 0.5,
  /** 初始及最大球壳层数 */
  MAX_SHIELD: 3,
  /** 每收集多少颗坚果修复 1 层球壳 */
  NUTS_PER_SHIELD_REPAIR: 25,
  /** 受击无敌时间（秒） */
  HIT_INVINCIBLE_SEC: 1.5,
  /** 黄金疾风球持续时间（秒） */
  GOLDEN_DURATION_SEC: 5.0,
  /** 低姿冲刺持续与冷却时间（秒） */
  DASH_DURATION_SEC: 0.55,
  DASH_COOLDOWN_SEC: 1.05,
  /** 可变弹跳物理参数 */
  JUMP_INITIAL_VY: 12.6,
  JUMP_HOLD_MAX_SEC: 0.22,
  JUMP_HOLD_GRAVITY_SCALE: 0.45,
  BASE_GRAVITY: 34.0,
  FAST_FALL_VY: -28.0,
  SPRING_BOOST_VY: 19.5,
} as const;

export interface PlayerAInput {
  seq: number;
  /** 离散脉冲：-1 向左变道，+1 向右变道，0 无变道 */
  laneDelta: -1 | 0 | 1;
  /** 低姿冲刺 / 合体触发键脉冲 */
  dashPressed: boolean;
}

export interface PlayerBInput {
  seq: number;
  /** 起跳按键按下脉冲（边沿触发） */
  jumpPressed: boolean;
  /** 跳跃键是否处于持续按住状态（控制可变高度弹跳） */
  jumpHeld: boolean;
  /** 空中下砸脉冲 */
  fastFallPressed: boolean;
}

export type SimEventType =
  | 'LANE_CHANGED'
  | 'DASH_START'
  | 'JUMP_START'
  | 'FAST_FALL_START'
  | 'GROUND_POUND_IMPACT'
  | 'REFRACT_COMBO'
  | 'GOLDEN_ACTIVATED'
  | 'NUT_COLLECTED'
  | 'SYNERGY_ORB_COLLECTED'
  | 'SHIELD_HIT'
  | 'SHIELD_REPAIRED'
  | 'OBSTACLE_SMASHED'
  | 'SPRING_LAUNCH'
  | 'GAME_OVER';

export interface SimEvent {
  type: SimEventType;
  targetId?: string;
  value?: number;
}

export interface SharedBallState {
  /** 前进里程（米，递增） */
  z: number;
  /** 当前前进速度（m/s） */
  speed: number;
  /** 目标轨道 -1 | 0 | 1 */
  targetLane: LaneIndex;
  /** 当前平滑横坐标（米） */
  x: number;
  /** 横向瞬时速度（用于驱动外球侧倾动画） */
  vx: number;
  /** 离地高度（米，0 表示球底贴地） */
  y: number;
  /** 垂直速度（m/s） */
  vy: number;
  grounded: boolean;
  action: BallActionState;
  shield: number;
  nuts: number;
  nutsTowardRepair: number;
  synergy: number;
  score: number;
  comboCount: number;
  alive: boolean;

  // 内部计时器与手感宽容状态（同样保持确定性）
  invincibleTimer: number;
  goldenTimer: number;
  dashTimer: number;
  dashCooldown: number;
  jumpHoldTimer: number;
  coyoteTimer: number;
  jumpBufferTimer: number;
  laneBufferDelta: -1 | 0 | 1;
  laneBufferTimer: number;
  refractWindowTimer: number;
  refractBoostTimer: number;
  syncReadyTimerA: number;
  syncReadyTimerB: number;

  // 意图可视状态（用于无语音地面光环提示）
  intentADirection: -1 | 0 | 1;
  intentATimer: number;
  intentBActive: boolean;

  // 网络确认序号
  lastAckSeqA: number;
  lastAckSeqB: number;
}

export function createInitialBallState(baseRunSpeed: number): SharedBallState {
  return {
    z: 0,
    speed: baseRunSpeed,
    targetLane: 0,
    x: 0,
    vx: 0,
    y: 0,
    vy: 0,
    grounded: true,
    action: 'ROLL',
    shield: GAME_CONSTANTS.MAX_SHIELD,
    nuts: 0,
    nutsTowardRepair: 0,
    synergy: 0,
    score: 0,
    comboCount: 0,
    alive: true,
    invincibleTimer: 0,
    goldenTimer: 0,
    dashTimer: 0,
    dashCooldown: 0,
    jumpHoldTimer: 0,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    laneBufferDelta: 0,
    laneBufferTimer: 0,
    refractWindowTimer: 0,
    refractBoostTimer: 0,
    syncReadyTimerA: 0,
    syncReadyTimerB: 0,
    intentADirection: 0,
    intentATimer: 0,
    intentBActive: false,
    lastAckSeqA: 0,
    lastAckSeqB: 0,
  };
}

/** Tick and input receipts refer to completed fixed steps, never socket arrival. */
export interface BallSnapshot extends SharedBallState {
  serverTick: number;
  ackTickA: number;
  ackTickB: number;
  jumpHeld: boolean;
  tickMs: number;
}
