import { LANE_BIT, type BiomeConfig, type ChunkTemplate } from '../types';

const MINI_CHEESE_TEMPLATES: ChunkTemplate[] = [
  // 0. 起始缓冲安全段（仅含引导坚果，无致命障碍）
  {
    id: 'cheese_intro_straight',
    length: 48,
    difficulty: 1,
    entrySafeMask: LANE_BIT.ALL,
    exitSafeMask: LANE_BIT.ALL,
    obstacles: [
      { kind: 'LOW_BARRIER', lane: 0, offsetZ: 30 },
    ],
    collectibles: [
      { kind: 'NUT', lane: 0, offsetZ: 14, heightY: 0.8 },
      { kind: 'NUT', lane: 0, offsetZ: 18, heightY: 0.8 },
      { kind: 'NUT', lane: 0, offsetZ: 22, heightY: 0.8 },
      // 跳过矮栏杆的高空引导弧线
      { kind: 'NUT', lane: 0, offsetZ: 28, heightY: 2.0 },
      { kind: 'NUT', lane: 0, offsetZ: 30, heightY: 2.8 },
      { kind: 'NUT', lane: 0, offsetZ: 32, heightY: 2.0 },
      { kind: 'SYNERGY_ORB', lane: 0, offsetZ: 40, heightY: 0.9 },
    ],
  },

  // 1. 巨型滚落甜甜圈教学段（A 左右躲避，B 亦可极限跳越）
  {
    id: 'cheese_donut_roll_1',
    length: 48,
    difficulty: 1,
    entrySafeMask: LANE_BIT.LEFT | LANE_BIT.RIGHT,
    exitSafeMask: LANE_BIT.ALL,
    obstacles: [
      { kind: 'ROLLING_HAZARD', lane: 0, offsetZ: 24, approachSpeed: 4.5 },
      { kind: 'LOW_BARRIER', lane: -1, offsetZ: 36 },
      { kind: 'LOW_BARRIER', lane: 1, offsetZ: 36 },
    ],
    collectibles: [
      { kind: 'NUT', lane: -1, offsetZ: 14, heightY: 0.8 },
      { kind: 'NUT', lane: -1, offsetZ: 18, heightY: 0.8 },
      { kind: 'NUT', lane: -1, offsetZ: 22, heightY: 0.8 },
      { kind: 'NUT', lane: 0, offsetZ: 36, heightY: 0.8 },
      { kind: 'SYNERGY_ORB', lane: 0, offsetZ: 42, heightY: 0.9 },
    ],
  },

  // 2. 低空芝士广告牌 + 矮栏杆（考验 A 低姿冲刺与 B 跳跃交替）
  {
    id: 'cheese_duck_and_hop',
    length: 48,
    difficulty: 2,
    entrySafeMask: LANE_BIT.ALL,
    exitSafeMask: LANE_BIT.CENTER | LANE_BIT.RIGHT,
    obstacles: [
      { kind: 'HIGH_OVERHEAD', lane: -1, offsetZ: 14 },
      { kind: 'HIGH_OVERHEAD', lane: 0, offsetZ: 14 },
      { kind: 'FULL_BLOCK', lane: 1, offsetZ: 14 },
      { kind: 'LOW_BARRIER', lane: 0, offsetZ: 32 },
      { kind: 'FULL_BLOCK', lane: -1, offsetZ: 32 },
    ],
    collectibles: [
      { kind: 'NUT', lane: 0, offsetZ: 12, heightY: 0.6 },
      { kind: 'NUT', lane: 0, offsetZ: 16, heightY: 0.6 },
      { kind: 'NUT', lane: 0, offsetZ: 30, heightY: 2.2 },
      { kind: 'NUT', lane: 0, offsetZ: 32, heightY: 2.9 },
      { kind: 'NUT', lane: 0, offsetZ: 34, heightY: 2.2 },
      { kind: 'SYNERGY_ORB', lane: 1, offsetZ: 40, heightY: 0.9 },
    ],
  },

  // 3. 弹簧 + 空中脆板下砸连携段（给 B 制造高频高光时刻）
  {
    id: 'cheese_spring_pound',
    length: 48,
    difficulty: 2,
    entrySafeMask: LANE_BIT.CENTER | LANE_BIT.LEFT,
    exitSafeMask: LANE_BIT.ALL,
    obstacles: [
      { kind: 'SPRING_PAD', lane: 0, offsetZ: 10 },
      { kind: 'FULL_BLOCK', lane: 0, offsetZ: 20 },
      { kind: 'FRAGILE_FLOOR', lane: 1, offsetZ: 32 },
      { kind: 'LOW_BARRIER', lane: -1, offsetZ: 32 },
    ],
    collectibles: [
      { kind: 'NUT', lane: 0, offsetZ: 16, heightY: 3.4 },
      { kind: 'NUT', lane: 0, offsetZ: 20, heightY: 4.0 },
      { kind: 'NUT', lane: 1, offsetZ: 25, heightY: 3.2 },
      { kind: 'SYNERGY_ORB', lane: 1, offsetZ: 32, heightY: 1.0 },
      { kind: 'NUT', lane: 1, offsetZ: 38, heightY: 0.8 },
    ],
  },

  // 4. 透明彩色仓鼠玻璃管道加速段（啮齿动物镇核心标志体验）
  {
    id: 'cheese_glass_tube_sprint',
    length: 48,
    difficulty: 2,
    entrySafeMask: LANE_BIT.ALL,
    exitSafeMask: LANE_BIT.ALL,
    obstacles: [
      { kind: 'BOOST_TUBE', lane: 0, offsetZ: 18, lengthZ: 20 },
      { kind: 'FULL_BLOCK', lane: -1, offsetZ: 16 },
      { kind: 'FULL_BLOCK', lane: 1, offsetZ: 16 },
      { kind: 'LOW_BARRIER', lane: 0, offsetZ: 42 },
    ],
    collectibles: [
      { kind: 'NUT', lane: 0, offsetZ: 14, heightY: 0.9 },
      { kind: 'NUT', lane: 0, offsetZ: 18, heightY: 0.9 },
      { kind: 'NUT', lane: 0, offsetZ: 22, heightY: 0.9 },
      { kind: 'SYNERGY_ORB', lane: 0, offsetZ: 26, heightY: 0.9 },
      { kind: 'NUT', lane: 0, offsetZ: 30, heightY: 0.9 },
      { kind: 'NUT', lane: 0, offsetZ: 42, heightY: 2.7 },
    ],
  },

  // 5. 双甜甜圈交错追击段（中难度 A 蛇形走位）
  {
    id: 'cheese_twin_donuts',
    length: 48,
    difficulty: 3,
    entrySafeMask: LANE_BIT.CENTER,
    exitSafeMask: LANE_BIT.LEFT | LANE_BIT.RIGHT,
    obstacles: [
      { kind: 'ROLLING_HAZARD', lane: -1, offsetZ: 16, approachSpeed: 5.5 },
      { kind: 'ROLLING_HAZARD', lane: 1, offsetZ: 26, approachSpeed: 6.0 },
      { kind: 'FULL_BLOCK', lane: 0, offsetZ: 38 },
      { kind: 'LOW_BARRIER', lane: -1, offsetZ: 38 },
    ],
    collectibles: [
      { kind: 'NUT', lane: 0, offsetZ: 12, heightY: 0.8 },
      { kind: 'NUT', lane: 1, offsetZ: 18, heightY: 0.8 },
      { kind: 'NUT', lane: -1, offsetZ: 28, heightY: 0.8 },
      { kind: 'SYNERGY_ORB', lane: 1, offsetZ: 38, heightY: 0.9 },
    ],
  },

  // 6. 高强度协同：连跳接下砸破脆板接冲刺钻栏
  {
    id: 'cheese_coop_gauntlet',
    length: 48,
    difficulty: 4,
    entrySafeMask: LANE_BIT.ALL,
    exitSafeMask: LANE_BIT.CENTER | LANE_BIT.LEFT,
    obstacles: [
      { kind: 'LOW_BARRIER', lane: -1, offsetZ: 10 },
      { kind: 'LOW_BARRIER', lane: 0, offsetZ: 10 },
      { kind: 'LOW_BARRIER', lane: 1, offsetZ: 10 },
      { kind: 'FRAGILE_FLOOR', lane: 0, offsetZ: 22 },
      { kind: 'ROLLING_HAZARD', lane: 1, offsetZ: 34, approachSpeed: 6.5 },
      { kind: 'HIGH_OVERHEAD', lane: 0, offsetZ: 36 },
      { kind: 'HIGH_OVERHEAD', lane: -1, offsetZ: 36 },
    ],
    collectibles: [
      { kind: 'NUT', lane: 0, offsetZ: 10, heightY: 2.7 },
      { kind: 'SYNERGY_ORB', lane: 0, offsetZ: 22, heightY: 1.0 },
      { kind: 'NUT', lane: -1, offsetZ: 36, heightY: 0.6 },
      { kind: 'NUT', lane: 0, offsetZ: 36, heightY: 0.6 },
    ],
  },

  // 7. 芝士高架芝士块迷宫段（三轨快切）
  {
    id: 'cheese_zigzag_blocks',
    length: 48,
    difficulty: 3,
    entrySafeMask: LANE_BIT.LEFT | LANE_BIT.CENTER,
    exitSafeMask: LANE_BIT.RIGHT | LANE_BIT.CENTER,
    obstacles: [
      { kind: 'FULL_BLOCK', lane: 1, offsetZ: 10 },
      { kind: 'FULL_BLOCK', lane: -1, offsetZ: 22 },
      { kind: 'LOW_BARRIER', lane: 0, offsetZ: 22 },
      { kind: 'FULL_BLOCK', lane: -1, offsetZ: 36 },
      { kind: 'FRAGILE_FLOOR', lane: 1, offsetZ: 36 },
    ],
    collectibles: [
      { kind: 'NUT', lane: -1, offsetZ: 10, heightY: 0.8 },
      { kind: 'NUT', lane: 0, offsetZ: 16, heightY: 0.8 },
      { kind: 'NUT', lane: 0, offsetZ: 22, heightY: 2.6 },
      { kind: 'SYNERGY_ORB', lane: 1, offsetZ: 36, heightY: 1.0 },
    ],
  },
];

export const MINI_CHEESE_TOWN_BIOME: BiomeConfig = {
  id: 'mini_cheese_town',
  displayName: '迷你芝士镇',
  palette: {
    skyHex: '#DCEAF4',
    fogHex: '#F6DDBE',
    fogNear: 52,
    fogFar: 175,
    ambientHex: '#FFF6E0',
    sunHex: '#FFD57A',
    roadHex: '#5D534A',
    laneStripeHex: '#FFE066',
  },
  physicsModifiers: {
    laneLerpSpeed: 15.0,
    gravityScale: 1.0,
    baseRunSpeed: 18.0,
    maxRunSpeed: 30.0,
  },
  templates: MINI_CHEESE_TEMPLATES,
  chunkWeights: [
    { templateId: 'cheese_donut_roll_1', weight: 2.2 },
    { templateId: 'cheese_duck_and_hop', weight: 2.0 },
    { templateId: 'cheese_spring_pound', weight: 1.8 },
    { templateId: 'cheese_glass_tube_sprint', weight: 1.5 },
    { templateId: 'cheese_twin_donuts', weight: 1.6 },
    { templateId: 'cheese_zigzag_blocks', weight: 1.7 },
    { templateId: 'cheese_coop_gauntlet', weight: 1.3 },
  ],
};
