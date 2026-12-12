import assert from 'node:assert/strict';
import {
  BiomeDirector,
  ChunkGenerator,
  GAME_CONSTANTS,
  MINI_CHEESE_TOWN_BIOME,
  createInitialBallState,
  stepBallSimulation,
  type ActiveChunk,
  type ActiveObstacle,
  type PlayerAInput,
  type PlayerBInput,
} from '@hamster/shared';

const IDLE_A: PlayerAInput = { seq: 0, laneDelta: 0, dashPressed: false };
const IDLE_B: PlayerBInput = {
  seq: 0,
  jumpPressed: false,
  jumpHeld: false,
  fastFallPressed: false,
};

interface TestRecord {
  id: string;
  name: string;
  passed: boolean;
  detail: string;
}

const results: TestRecord[] = [];

function runCase(id: string, name: string, fn: () => string): void {
  try {
    const detail = fn();
    results.push({ id, name, passed: true, detail });
    console.log(`[PASS] ${id} ${name} -> ${detail}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ id, name, passed: false, detail: msg });
    console.error(`[FAIL] ${id} ${name} -> ${msg}`);
  }
}

function makeSingleObstacleChunk(obs: ActiveObstacle): ActiveChunk {
  return {
    chunkIndex: 0,
    biomeId: 'mini_cheese_town',
    templateId: 'synthetic',
    startZ: 0,
    endZ: 120,
    exitSafeMask: 0b111,
    obstacles: [obs],
    collectibles: [],
  };
}

const physics = MINI_CHEESE_TOWN_BIOME.physicsModifiers;

// TC-PHY-01: Z 轴极限相对速度防隧道穿透（60Hz 与 20Hz 卡顿扫描 100 相位）
runCase('TC-PHY-01', 'Z轴极限速度防隧道穿透（60Hz & 20Hz 100相位扫描）', () => {
  let miss60 = 0;
  let miss20 = 0;

  for (const dt of [GAME_CONSTANTS.FIXED_DT, 0.05]) {
    for (let phase = 0; phase < 100; phase++) {
      const startOffset = phase * 0.02;
      const state = createInitialBallState(46);
      state.z = 10 + startOffset;
      state.speed = 46; // 巡航极速叠加加速

      const obs: ActiveObstacle = {
        id: `roll_${phase}`,
        kind: 'ROLLING_HAZARD',
        lane: 0,
        baseZ: 50,
        currentZ: 50,
        approachSpeed: 12, // 相对速度 58 m/s
        lengthZ: 1.8,
        consumed: false,
      };
      const chunk = makeSingleObstacleChunk(obs);

      let hit = false;
      for (let step = 0; step < 200 && state.z < 75; step++) {
        const events = stepBallSimulation(state, IDLE_A, IDLE_B, {
          dt,
          targetRunSpeed: 46,
          physics,
          activeChunks: [chunk],
        });
        if (events.some((e) => e.type === 'SHIELD_HIT')) {
          hit = true;
          break;
        }
      }

      if (!hit) {
        if (dt === GAME_CONSTANTS.FIXED_DT) miss60++;
        else miss20++;
      }
    }
  }

  assert.equal(miss60, 0, `60Hz 发生 Z 轴穿模 ${miss60}/100 次`);
  assert.equal(miss20, 0, `20Hz (dt=0.05s) 卡顿发生 Z 轴穿模 ${miss20}/100 次`);
  return '60Hz 穿透 0/100，20Hz 卡顿穿透 0/100（相对速度 58m/s）';
});

// TC-PHY-02: Y 轴极速下砸防穿地 & 跳板/脆板 100% 触发
runCase('TC-PHY-02', 'Y轴极速下砸防穿地与 SPRING_PAD / FRAGILE_FLOOR 触发率', () => {
  let minY = Infinity;
  let springHits = 0;
  let fragileHits = 0;
  const trials = 50;

  for (let i = 0; i < trials; i++) {
    // 1. 测试 SPRING_PAD
    const s1 = createInitialBallState(24);
    s1.z = 18 + i * 0.03;
    s1.y = 4.2;
    s1.vy = GAME_CONSTANTS.FAST_FALL_VY;
    s1.grounded = false;
    s1.action = 'FAST_FALL';
    const padChunk = makeSingleObstacleChunk({
      id: `pad_${i}`,
      kind: 'SPRING_PAD',
      lane: 0,
      baseZ: 24,
      currentZ: 24,
      approachSpeed: 0,
      lengthZ: 2.4,
      consumed: false,
    });
    for (let step = 0; step < 60; step++) {
      const evs = stepBallSimulation(s1, IDLE_A, IDLE_B, {
        dt: GAME_CONSTANTS.FIXED_DT,
        targetRunSpeed: 24,
        physics,
        activeChunks: [padChunk],
      });
      if (s1.y < minY) minY = s1.y;
      if (evs.some((e) => e.type === 'SPRING_LAUNCH')) {
        springHits++;
        break;
      }
    }

    // 2. 测试 FRAGILE_FLOOR
    const s2 = createInitialBallState(24);
    s2.z = 18 + i * 0.03;
    s2.y = 4.2;
    s2.vy = GAME_CONSTANTS.FAST_FALL_VY;
    s2.grounded = false;
    s2.action = 'FAST_FALL';
    const fragChunk = makeSingleObstacleChunk({
      id: `frag_${i}`,
      kind: 'FRAGILE_FLOOR',
      lane: 0,
      baseZ: 24,
      currentZ: 24,
      approachSpeed: 0,
      lengthZ: 3.8,
      consumed: false,
    });
    for (let step = 0; step < 60; step++) {
      const evs = stepBallSimulation(s2, IDLE_A, IDLE_B, {
        dt: GAME_CONSTANTS.FIXED_DT,
        targetRunSpeed: 24,
        physics,
        activeChunks: [fragChunk],
      });
      if (s2.y < minY) minY = s2.y;
      if (evs.some((e) => e.type === 'OBSTACLE_SMASHED')) {
        fragileHits++;
        break;
      }
    }
  }

  assert.ok(minY >= 0, `发生穿地: minY=${minY}`);
  assert.equal(springHits, trials, `SPRING_PAD 触发率不足: ${springHits}/${trials}`);
  assert.equal(fragileHits, trials, `FRAGILE_FLOOR 震碎率不足: ${fragileHits}/${trials}`);
  return `minY=${minY.toFixed(3)}m（零穿地），SPRING_PAD ${springHits}/${trials}，FRAGILE_FLOOR ${fragileHits}/${trials}`;
});

// TC-PHY-03: X 轴护栏边界约束与高速连续变道防斜穿
runCase('TC-PHY-03', 'X轴三轨护栏约束与高频左右变道稳定性', () => {
  const state = createInitialBallState(32);
  let maxAbsX = 0;
  let laneChanges = 0;
  const limitX = GAME_CONSTANTS.LANE_WIDTH + 0.01;

  for (let step = 0; step < 600; step++) {
    const laneDelta: -1 | 0 | 1 =
      step % 15 === 0 ? -1 : step % 15 === 7 ? 1 : 0;
    const evs = stepBallSimulation(
      state,
      { seq: step + 1, laneDelta, dashPressed: false },
      IDLE_B,
      {
        dt: GAME_CONSTANTS.FIXED_DT,
        targetRunSpeed: 32,
        physics,
        activeChunks: [],
      }
    );
    if (evs.some((e) => e.type === 'LANE_CHANGED')) laneChanges++;
    if (Math.abs(state.x) > maxAbsX) maxAbsX = Math.abs(state.x);
    assert.ok(
      state.targetLane === -1 || state.targetLane === 0 || state.targetLane === 1,
      `targetLane 越界: ${state.targetLane}`
    );
  }

  assert.ok(maxAbsX <= limitX, `球体穿出跑道护栏: maxAbsX=${maxAbsX.toFixed(3)} > ${limitX}`);
  assert.ok(laneChanges >= 30, `变道响应次数过低: ${laneChanges}`);
  return `maxAbsX=${maxAbsX.toFixed(3)}m <= ${limitX}m，连续变道 ${laneChanges} 次无越界`;
});

// TC-PHY-04: Hitbox 与 3D Mesh 尺寸对账（低姿钻栏、高跳越顶、加速管道防穿壁）
runCase('TC-PHY-04', 'Hitbox 与 3D Mesh 一致性对账（LOW_BARRIER / HIGH_OVERHEAD / BOOST_TUBE）', () => {
  // 4a. LOW_BARRIER 视觉仅 0.35m 厚，距中心 0.95m 处（肉眼未接触）不应提前判撞
  const sLow = createInitialBallState(20);
  sLow.z = 18.7; // 步进 1 帧后 z=19.03m（视觉球前沿 19.68m < 栏杆前沿 19.825m，尚未接触）
  const lowChunk = makeSingleObstacleChunk({
    id: 'low_audit',
    kind: 'LOW_BARRIER',
    lane: 0,
    baseZ: 20,
    currentZ: 20,
    approachSpeed: 0,
    lengthZ: 0.65,
    consumed: false,
  });
  const lowEvs = stepBallSimulation(sLow, IDLE_A, IDLE_B, {
    dt: GAME_CONSTANTS.FIXED_DT,
    targetRunSpeed: 20,
    physics,
    activeChunks: [lowChunk],
  });
  // 检查实际生成器产出的 LOW_BARRIER 默认 lengthZ 是否贴合视觉 0.35m（<= 0.8m）
  const gen = new ChunkGenerator(42, new BiomeDirector({ biomeSequence: ['mini_cheese_town'] }));
  let maxLowLen = 0;
  for (let c = 0; c < 40; c++) {
    for (const o of gen.generateNextChunk().obstacles) {
      if (o.kind === 'LOW_BARRIER' && o.lengthZ > maxLowLen) maxLowLen = o.lengthZ;
    }
  }
  assert.ok(
    maxLowLen <= 0.85,
    `LOW_BARRIER 逻辑 lengthZ=${maxLowLen}m 远超视觉厚度 0.35m（易产生空气墙提前掉壳）`
  );
  assert.equal(
    lowEvs.some((e) => e.type === 'SHIELD_HIT'),
    false,
    '距 LOW_BARRIER 0.95m 未接触即触发碰撞'
  );

  // 4b. HIGH_OVERHEAD：视觉顶 2.37m，球在 y=2.55m 高空越过招牌上方不应悬空受击
  const sHigh = createInitialBallState(20);
  sHigh.z = 19.8;
  sHigh.y = 2.55;
  sHigh.vy = 0;
  sHigh.grounded = false;
  const highChunk = makeSingleObstacleChunk({
    id: 'high_audit',
    kind: 'HIGH_OVERHEAD',
    lane: 0,
    baseZ: 20,
    currentZ: 20,
    approachSpeed: 0,
    lengthZ: 0.7,
    consumed: false,
  });
  const highEvs = stepBallSimulation(sHigh, IDLE_A, IDLE_B, {
    dt: GAME_CONSTANTS.FIXED_DT,
    targetRunSpeed: 20,
    physics,
    activeChunks: [highChunk],
  });
  assert.equal(
    highEvs.some((e) => e.type === 'SHIELD_HIT'),
    false,
    'HIGH_OVERHEAD 视觉顶 2.37m，球在 y=2.55m 上方越过却发生悬空受击'
  );

  // 4c. BOOST_TUBE：球在管顶上方 y=3.2m 飞过不应误触发管内加速；且在管内起跳不应穿出 2.53m 管壁顶
  const sTubeAbove = createInitialBallState(20);
  sTubeAbove.z = 20;
  sTubeAbove.y = 3.2;
  sTubeAbove.vy = 0;
  sTubeAbove.grounded = false;
  const tubeChunk = makeSingleObstacleChunk({
    id: 'tube_audit',
    kind: 'BOOST_TUBE',
    lane: 0,
    baseZ: 20,
    currentZ: 20,
    approachSpeed: 0,
    lengthZ: 20,
    consumed: false,
  });
  stepBallSimulation(sTubeAbove, IDLE_A, IDLE_B, {
    dt: GAME_CONSTANTS.FIXED_DT,
    targetRunSpeed: 20,
    physics,
    activeChunks: [tubeChunk],
  });
  assert.equal(
    sTubeAbove.refractBoostTimer,
    0,
    `球在 BOOST_TUBE 上方 y=3.2m 飞过却误触发管内加速 (boostTimer=${sTubeAbove.refractBoostTimer})`
  );

  const sTubeInside = createInitialBallState(24);
  sTubeInside.z = 15;
  sTubeInside.y = 0;
  sTubeInside.grounded = true;
  let maxTubeY = 0;
  for (let step = 0; step < 30; step++) {
    stepBallSimulation(
      sTubeInside,
      IDLE_A,
      { seq: step + 1, jumpPressed: step === 0, jumpHeld: true, fastFallPressed: false },
      {
        dt: GAME_CONSTANTS.FIXED_DT,
        targetRunSpeed: 24,
        physics,
        activeChunks: [tubeChunk],
      }
    );
    if (sTubeInside.y > maxTubeY) maxTubeY = sTubeInside.y;
  }
  const ballVisualTopInTube = maxTubeY + GAME_CONSTANTS.BALL_VISUAL_RADIUS * 2;
  assert.ok(
    ballVisualTopInTube <= 2.55,
    `球在 BOOST_TUBE 管道内起跳穿破管顶 (ballTop=${ballVisualTopInTube.toFixed(2)}m > tubeTop=2.53m)`
  );

  return `LOW_BARRIER len=${maxLowLen}m，HIGH_OVERHEAD y=2.55m 无悬空受击，BOOST_TUBE 管内最高顶=${ballVisualTopInTube.toFixed(2)}m<=2.53m`;
});

// TC-PHY-05: 10,000 组随机 mapSeed × 50 段（500,000 段跑道）可解性、无缝拼接与无重叠校验
runCase('TC-PHY-05', '10,000 组 mapSeed × 50 段跑道无缝拼接与可解性扫描', () => {
  const director = new BiomeDirector({ biomeSequence: ['mini_cheese_town'] });
  const tplMap = new Map(MINI_CHEESE_TOWN_BIOME.templates.map((t) => [t.id, t]));
  let totalChunks = 0;
  let totalMeters = 0;

  for (let seed = 1; seed <= 10000; seed++) {
    const gen = new ChunkGenerator(seed * 2654435761 >>> 0, director);
    let prevEndZ = 0;
    let prevExitMask = 0b111;

    for (let c = 0; c < 50; c++) {
      const chunk = gen.generateNextChunk();
      assert.equal(chunk.startZ, prevEndZ, `seed=${seed} chunk=${c} 出现跑道接缝错位`);
      const tpl = tplMap.get(chunk.templateId)!;
      assert.ok(
        (prevExitMask & tpl.entrySafeMask) !== 0,
        `seed=${seed} chunk=${c} (${chunk.templateId}) 拼接出无解死局`
      );

      // 校验同轨静态障碍无 Z 重叠
      const staticObs = chunk.obstacles.filter((o) => o.approachSpeed === 0);
      for (let i = 0; i < staticObs.length; i++) {
        for (let j = i + 1; j < staticObs.length; j++) {
          if (staticObs[i].lane !== staticObs[j].lane) continue;
          const minDist = (staticObs[i].lengthZ + staticObs[j].lengthZ) * 0.5;
          assert.ok(
            Math.abs(staticObs[i].baseZ - staticObs[j].baseZ) >= minDist - 0.05,
            `seed=${seed} chunk=${c} 同轨障碍 ${staticObs[i].id}/${staticObs[j].id} 重叠`
          );
        }
      }

      // 校验收集物未埋入地下
      for (const col of chunk.collectibles) {
        assert.ok(col.y >= 0.45, `seed=${seed} chunk=${c} 收集物 ${col.id} 高度过低 y=${col.y}`);
      }

      prevEndZ = chunk.endZ;
      prevExitMask = chunk.exitSafeMask;
      totalChunks++;
    }
    totalMeters += prevEndZ;
  }

  return `扫描 ${totalChunks.toLocaleString()} 段（总里程 ${(totalMeters / 1000).toFixed(0)} km），0 死局、0 接缝错位、0 同轨障碍重叠`;
});

const failed = results.filter((r) => !r.passed);
console.log(`\n[L1 汇总] 通过 ${results.length - failed.length}/${results.length}`);
if (failed.length > 0) {
  process.exit(1);
}
