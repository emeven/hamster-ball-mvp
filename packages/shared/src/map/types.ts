import type { LaneIndex } from '../protocol';

export type ObstacleKind =
  | 'LOW_BARRIER'     // 矮栏杆：B 跳越，或 A 变道绕开
  | 'HIGH_OVERHEAD'   // 低空横梁：A 低姿冲刺钻过，或变道绕开
  | 'FULL_BLOCK'      // 整轨高墙：必须 A 变道
  | 'ROLLING_HAZARD'  // 迎面滚落物（芝士镇为巨型甜甜圈）
  | 'FRAGILE_FLOOR'   // 脆板机关：B 空中下砸震碎可获额外加分与能量
  | 'SPRING_PAD'      // 弹力跳板：触碰自动触发高跳
  | 'BOOST_TUBE';     // 透明仓鼠玻璃管道加速段

export type CollectibleKind = 'NUT' | 'SYNERGY_ORB';

export interface ObstacleBlueprint {
  kind: ObstacleKind;
  lane: LaneIndex;
  /** 相对本段起点的纵向距离（米） */
  offsetZ: number;
  /** 动态障碍的相对迎面移动速度（m/s） */
  approachSpeed?: number;
  /** 纵向占用长度（米），默认按类型推导 */
  lengthZ?: number;
}

export interface CollectibleBlueprint {
  kind: CollectibleKind;
  lane: LaneIndex;
  offsetZ: number;
  /** 离地高度（米） */
  heightY: number;
}

/**
 * 标准化跑道积木块（纯逻辑定义，零渲染引擎依赖）。
 * entrySafeMask 与 exitSafeMask 使用 3-bit 掩码表示左(1<<0)、中(1<<1)、右(1<<2)安全轨道。
 */
export interface ChunkTemplate {
  id: string;
  length: number;
  difficulty: 1 | 2 | 3 | 4 | 5;
  entrySafeMask: number;
  exitSafeMask: number;
  obstacles: ReadonlyArray<ObstacleBlueprint>;
  collectibles: ReadonlyArray<CollectibleBlueprint>;
}

export interface BiomePhysicsModifiers {
  /** 变道横向插值刚度（越高越干脆，冰面地图可调低制造微滑手感） */
  laneLerpSpeed: number;
  /** 重力倍率（沙漠热风区可调低制造滑翔感） */
  gravityScale: number;
  /** 该生态区初始跑酷速度（m/s） */
  baseRunSpeed: number;
  /** 随里程递增的最高速度上限（m/s） */
  maxRunSpeed: number;
}

export interface BiomeVisualPalette {
  skyHex: string;
  fogHex: string;
  fogNear: number;
  fogFar: number;
  ambientHex: string;
  sunHex: string;
  roadHex: string;
  laneStripeHex: string;
}

/**
 * 生态区声明式配置：新增冰川/沙漠/雨林地图只需新增一个 BiomeConfig 并注册进 BiomeRegistry。
 */
export interface BiomeConfig {
  id: string;
  displayName: string;
  palette: BiomeVisualPalette;
  physicsModifiers: BiomePhysicsModifiers;
  templates: ReadonlyArray<ChunkTemplate>;
  chunkWeights: ReadonlyArray<{ templateId: string; weight: number }>;
  /** 未来跨气候区过渡时插入的“气候墙隧道”模板 ID */
  transitionTemplateId?: string;
}

/** 运行时实例化后的跑道段逻辑对象（服务端用于碰撞、客户端用于渲染） */
export interface ActiveObstacle {
  id: string;
  kind: ObstacleKind;
  lane: LaneIndex;
  /** 初始世界纵向坐标（米） */
  baseZ: number;
  /** 动态障碍当前有效纵向坐标（米） */
  currentZ: number;
  approachSpeed: number;
  lengthZ: number;
  /** 已被冲刺/下砸/黄金球击碎或触发 */
  consumed: boolean;
}

export interface ActiveCollectible {
  id: string;
  kind: CollectibleKind;
  lane: LaneIndex;
  z: number;
  y: number;
  collected: boolean;
}

export interface ActiveChunk {
  chunkIndex: number;
  biomeId: string;
  templateId: string;
  startZ: number;
  endZ: number;
  exitSafeMask: number;
  obstacles: ActiveObstacle[];
  collectibles: ActiveCollectible[];
}

export const LANE_BIT = {
  LEFT: 0b001,
  CENTER: 0b010,
  RIGHT: 0b100,
  ALL: 0b111,
} as const;
