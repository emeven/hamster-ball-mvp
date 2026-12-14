import {
  GAME_CONSTANTS,
  type LaneIndex,
  type PlayerAInput,
  type PlayerBInput,
  type SharedBallState,
  type SimEvent,
} from './protocol';
import type { ActiveChunk, BiomePhysicsModifiers } from './map/types';

export interface StepContext {
  dt: number;
  targetRunSpeed: number;
  physics: BiomePhysicsModifiers;
  activeChunks: ReadonlyArray<ActiveChunk>;
}

function clampLane(value: number): LaneIndex {
  if (value <= -1) return -1;
  if (value >= 1) return 1;
  return 0;
}

/** Shared by the physics tick and the remote lane animation on the display clock. */
export function advanceLaneX(x: number, lane: LaneIndex, speed: number, dt: number): number {
  const target = lane * GAME_CONSTANTS.LANE_WIDTH;
  const next = x + (target - x) * (1 - Math.exp(-speed * dt));
  return Math.abs(target - next) < 0.005 ? target : next;
}

/**
 * 确定性双人共控仓鼠球步进核心（前后端直接复用）：
 * - 玩家 A 负责水平轴（离散三轨切换 + 低姿冲刺 + 空中微调）
 * - 玩家 B 负责垂直轴（可变高度弹跳 + 空中下砸）
 * - 内置输入缓冲、土狼时间、下砸变道折射连携、双人同步黄金疾风球与 82% 宽容碰撞箱
 */
export function stepBallSimulation(
  state: SharedBallState,
  inputA: PlayerAInput,
  inputB: PlayerBInput,
  ctx: StepContext
): SimEvent[] {
  const events: SimEvent[] = [];
  if (!state.alive) return events;

  const { dt, physics } = ctx;
  const C = GAME_CONSTANTS;

  // 记录最新确认输入序号
  if (inputA.seq > state.lastAckSeqA) state.lastAckSeqA = inputA.seq;
  if (inputB.seq > state.lastAckSeqB) state.lastAckSeqB = inputB.seq;

  // 1. 递减各类状态计时器
  state.invincibleTimer = Math.max(0, state.invincibleTimer - dt);
  state.goldenTimer = Math.max(0, state.goldenTimer - dt);
  state.dashTimer = Math.max(0, state.dashTimer - dt);
  state.dashCooldown = Math.max(0, state.dashCooldown - dt);
  state.refractWindowTimer = Math.max(0, state.refractWindowTimer - dt);
  state.refractBoostTimer = Math.max(0, state.refractBoostTimer - dt);
  state.syncReadyTimerA = Math.max(0, state.syncReadyTimerA - dt);
  state.syncReadyTimerB = Math.max(0, state.syncReadyTimerB - dt);
  state.intentATimer = Math.max(0, state.intentATimer - dt);
  if (state.intentATimer <= 0) state.intentADirection = 0;

  if (state.grounded) {
    state.coyoteTimer = C.COYOTE_TIME_SEC;
  } else {
    state.coyoteTimer = Math.max(0, state.coyoteTimer - dt);
  }

  // 2. 双人同步“黄金疾风球”检测（能量满 100 时，0.5s 内双人同时按功能键）
  if (state.synergy >= 100 && state.goldenTimer <= 0) {
    if (inputA.dashPressed) state.syncReadyTimerA = C.SYNERGY_SYNC_WINDOW_SEC;
    if (inputB.jumpPressed) state.syncReadyTimerB = C.SYNERGY_SYNC_WINDOW_SEC;
    if (state.syncReadyTimerA > 0 && state.syncReadyTimerB > 0) {
      state.synergy = 0;
      state.goldenTimer = C.GOLDEN_DURATION_SEC;
      state.invincibleTimer = Math.max(state.invincibleTimer, C.GOLDEN_DURATION_SEC);
      state.syncReadyTimerA = 0;
      state.syncReadyTimerB = 0;
      state.score += 200;
      events.push({ type: 'GOLDEN_ACTIVATED', value: C.GOLDEN_DURATION_SEC });
    }
  }

  // 3. 玩家 A：水平变道 + 输入缓冲 + 低姿冲刺 + 下砸变道折射连携
  if (inputA.laneDelta !== 0) {
    state.laneBufferDelta = inputA.laneDelta;
    state.laneBufferTimer = C.INPUT_BUFFER_SEC;
    state.intentADirection = inputA.laneDelta;
    state.intentATimer = 0.28;
  } else if (state.laneBufferTimer > 0) {
    state.laneBufferTimer = Math.max(0, state.laneBufferTimer - dt);
    if (state.laneBufferTimer <= 0) {
      state.laneBufferDelta = 0;
    }
  }

  const targetXBefore = state.targetLane * C.LANE_WIDTH;
  const closeEnoughToQueueNext = Math.abs(state.x - targetXBefore) < C.LANE_WIDTH * 0.45;
  if (state.laneBufferDelta !== 0 && closeEnoughToQueueNext) {
    const nextLane = clampLane(state.targetLane + state.laneBufferDelta);
    if (nextLane !== state.targetLane) {
      state.targetLane = nextLane;
      events.push({ type: 'LANE_CHANGED', value: nextLane });

      // 若恰好处于 B 下砸落地的折射窗口，触发双人连携加速与双倍连击分
      if (state.refractWindowTimer > 0) {
        state.refractWindowTimer = 0;
        state.refractBoostTimer = 1.1;
        state.comboCount += 1;
        state.score += 120 * Math.min(state.comboCount, 5);
        state.synergy = Math.min(100, state.synergy + 18);
        events.push({ type: 'REFRACT_COMBO', value: state.comboCount });
      }
    }
    state.laneBufferDelta = 0;
    state.laneBufferTimer = 0;
  }

  if (inputA.dashPressed && state.dashCooldown <= 0 && state.grounded) {
    state.dashTimer = C.DASH_DURATION_SEC;
    state.dashCooldown = C.DASH_COOLDOWN_SEC;
    events.push({ type: 'DASH_START' });
  }

  // 水平平滑吸附（由当前生态区 physicsModifiers.laneLerpSpeed 控制干脆或微滑手感）
  const prevX = state.x;
  state.x = advanceLaneX(prevX, state.targetLane, physics.laneLerpSpeed, dt);
  state.vx = (state.x - prevX) / dt;

  // 4. 玩家 B：可变高度弹跳 + 跳跃输入缓冲 + 土狼时间 + 空中下砸
  if (inputB.jumpPressed) {
    state.jumpBufferTimer = C.INPUT_BUFFER_SEC;
  } else {
    state.jumpBufferTimer = Math.max(0, state.jumpBufferTimer - dt);
  }

  state.intentBActive = inputB.jumpHeld || state.action === 'FAST_FALL';

  if (state.jumpBufferTimer > 0 && state.coyoteTimer > 0) {
    state.grounded = false;
    state.vy = C.JUMP_INITIAL_VY;
    state.jumpHoldTimer = C.JUMP_HOLD_MAX_SEC;
    state.jumpBufferTimer = 0;
    state.coyoteTimer = 0;
    state.dashTimer = 0;
    events.push({ type: 'JUMP_START' });
  }

  // 空中按 S/↓ 触发快速重力下砸
  if (inputB.fastFallPressed && !state.grounded && state.vy > C.FAST_FALL_VY * 0.6) {
    state.vy = C.FAST_FALL_VY;
    state.jumpHoldTimer = 0;
    state.action = 'FAST_FALL';
    events.push({ type: 'FAST_FALL_START' });
  }

  if (!state.grounded) {
    let gravity = C.BASE_GRAVITY * physics.gravityScale;
    if (inputB.jumpHeld && state.jumpHoldTimer > 0 && state.vy > 0) {
      gravity *= C.JUMP_HOLD_GRAVITY_SCALE;
      state.jumpHoldTimer = Math.max(0, state.jumpHoldTimer - dt);
    } else {
      state.jumpHoldTimer = 0;
    }

    state.vy -= gravity * dt;
    state.y += state.vy * dt;

    if (state.y <= 0) {
      const wasFastFall = state.action === 'FAST_FALL' || state.vy < -20;
      state.y = 0;
      state.vy = 0;
      state.grounded = true;
      if (wasFastFall) {
        state.refractWindowTimer = C.REFRACT_WINDOW_SEC;
        events.push({ type: 'GROUND_POUND_IMPACT' });
      }
    }
  }

  // 5. 前进速度与里程推进
  let desiredSpeed = ctx.targetRunSpeed;
  if (state.goldenTimer > 0) desiredSpeed *= 1.35;
  else if (state.refractBoostTimer > 0) desiredSpeed *= 1.18;
  else if (state.dashTimer > 0) desiredSpeed *= 1.1;

  state.speed += (desiredSpeed - state.speed) * (1 - Math.exp(-5 * dt));
  const prevBallZ = state.z;
  state.z += state.speed * dt;
  state.score += Math.round(state.speed * dt * 2);

  // 更新动作枚举
  if (state.goldenTimer > 0) {
    state.action = 'GOLDEN';
  } else if (!state.grounded) {
    state.action = state.vy <= -19 ? 'FAST_FALL' : 'JUMP';
  } else if (state.dashTimer > 0) {
    state.action = 'DASH';
  } else {
    state.action = 'ROLL';
  }

  // 6. 更新动态障碍物（如巨型滚落甜甜圈）并做宽容碰撞检测
  const ballR = C.BALL_HITBOX_RADIUS;
  const ballBottomY = state.y;
  const ballTopY =
    state.y + (state.action === 'DASH' ? ballR * 1.15 : ballR * 2.0);
  const magnetRadius = state.goldenTimer > 0 ? 4.2 : C.COLLECTIBLE_PICKUP_RADIUS;

  for (const chunk of ctx.activeChunks) {
    if (chunk.endZ < state.z - 12 || chunk.startZ > state.z + 75) continue;

    // 6a. 收集坚果与合体能量球
    for (const item of chunk.collectibles) {
      if (item.collected) continue;
      const itemX = item.lane * C.LANE_WIDTH;
      const dx = state.x - itemX;
      const dy = state.y + C.BALL_VISUAL_RADIUS - item.y;
      const dz = state.z - item.z;
      if (dx * dx + dy * dy + dz * dz <= magnetRadius * magnetRadius) {
        item.collected = true;
        if (item.kind === 'NUT') {
          state.nuts += 1;
          state.nutsTowardRepair += 1;
          state.score += 25;
          state.synergy = Math.min(100, state.synergy + 3);
          events.push({ type: 'NUT_COLLECTED', targetId: item.id });

          if (
            state.nutsTowardRepair >= C.NUTS_PER_SHIELD_REPAIR &&
            state.shield < C.MAX_SHIELD
          ) {
            state.nutsTowardRepair = 0;
            state.shield += 1;
            events.push({ type: 'SHIELD_REPAIRED', value: state.shield });
          }
        } else {
          state.score += 80;
          state.synergy = Math.min(100, state.synergy + 20);
          events.push({ type: 'SYNERGY_ORB_COLLECTED', targetId: item.id });
        }
      }
    }

    // 6b. 障碍物与机关交互
    for (const obs of chunk.obstacles) {
      const prevObsZ = obs.currentZ;
      if (obs.approachSpeed > 0 && !obs.consumed) {
        // 仅在球体进入前方 60 米视野时开始滚动，确保确定性与可预测时机
        if (obs.baseZ - state.z < 60 && obs.currentZ > state.z - 15) {
          obs.currentZ -= obs.approachSpeed * dt;
        }
      }
      if (obs.consumed) continue;

      const obsX = obs.lane * C.LANE_WIDTH;
      const halfWidth = obs.kind === 'BOOST_TUBE' ? 1.25 : 0.92;
      const halfLen = obs.lengthZ * 0.5;

      const overlapX = Math.abs(state.x - obsX) < halfWidth + ballR * 0.65;
      // 连续扫掠区间判定（Swept Segment AABB），杜绝高速或卡顿帧的 Z 轴隧道穿透
      const ballMinZ = Math.min(prevBallZ, state.z) - ballR;
      const ballMaxZ = Math.max(prevBallZ, state.z) + ballR;
      const obsMinZ = Math.min(prevObsZ, obs.currentZ) - halfLen;
      const obsMaxZ = Math.max(prevObsZ, obs.currentZ) + halfLen;
      const overlapZ = ballMaxZ >= obsMinZ && ballMinZ <= obsMaxZ;
      if (!overlapX || !overlapZ) continue;

      if (obs.kind === 'SPRING_PAD') {
        if (ballBottomY < 0.7) {
          obs.consumed = true;
          state.grounded = false;
          state.vy = C.SPRING_BOOST_VY;
          state.jumpHoldTimer = 0;
          state.score += 60;
          events.push({ type: 'SPRING_LAUNCH', targetId: obs.id });
        }
        continue;
      }

      if (obs.kind === 'BOOST_TUBE') {
        // 仅球体位于透明管道内部（y < 2.2m）时触发加速，并限制管内起跳不穿出 2.53m 管壁顶
        if (ballBottomY < 2.2) {
          const maxTubeY = 2.48 - C.BALL_VISUAL_RADIUS * 2;
          if (state.y > maxTubeY) {
            state.y = maxTubeY;
            if (state.vy > 0) state.vy = 0;
          }
          state.refractBoostTimer = Math.max(state.refractBoostTimer, 0.35);
          state.synergy = Math.min(100, state.synergy + dt * 16);
        }
        continue;
      }

      if (obs.kind === 'FRAGILE_FLOOR') {
        const smashing =
          state.action === 'FAST_FALL' ||
          state.refractWindowTimer > 0 ||
          state.goldenTimer > 0;
        if (smashing && ballBottomY < 1.1) {
          obs.consumed = true;
          state.score += 180;
          state.synergy = Math.min(100, state.synergy + 15);
          events.push({ type: 'OBSTACLE_SMASHED', targetId: obs.id });
        }
        continue;
      }

      // 判定垂直是否成功躲避
      let hit = false;
      if (obs.kind === 'LOW_BARRIER') {
        hit = ballBottomY < 1.05;
      } else if (obs.kind === 'HIGH_OVERHEAD') {
        // 广告牌门架底边在 y = 1.07m、视觉顶 2.37m；A 低姿冲刺时球顶 ~0.61m 可安全钻过
        hit = ballTopY > 1.02 && ballBottomY < 2.45;
      } else if (obs.kind === 'ROLLING_HAZARD') {
        hit = ballBottomY < 1.55;
      } else if (obs.kind === 'FULL_BLOCK') {
        hit = ballBottomY < 3.1;
      }

      if (!hit) continue;

      // 黄金疾风球或低姿冲刺撞碎普通矮栏
      if (state.goldenTimer > 0) {
        obs.consumed = true;
        state.score += 100;
        events.push({ type: 'OBSTACLE_SMASHED', targetId: obs.id });
        continue;
      }

      if (state.invincibleTimer > 0) continue;

      // 扣除一层球壳耐久并进入 1.5 秒无敌保护
      obs.consumed = true;
      state.shield = Math.max(0, state.shield - 1);
      state.comboCount = 0;
      state.speed = Math.max(physics.baseRunSpeed * 0.72, state.speed * 0.75);
      state.invincibleTimer = C.HIT_INVINCIBLE_SEC;
      events.push({ type: 'SHIELD_HIT', targetId: obs.id, value: state.shield });

      if (state.shield <= 0) {
        state.alive = false;
        events.push({ type: 'GAME_OVER', value: state.score });
        break;
      }
    }
  }

  return events;
}
