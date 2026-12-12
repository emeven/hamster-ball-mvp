import type { BiomeConfig } from './types';
import { BiomeRegistry, defaultBiomeRegistry } from './biomeRegistry';

export interface BiomeDirectorOptions {
  /** 指定固定生态区（MVP 默认 'mini_cheese_town'）；传多元素数组则支持未来穿城循环切换 */
  biomeSequence?: string[];
  /** 多图穿城模式下每个生态区的里程长度（米） */
  metersPerBiome?: number;
}

/**
 * 地图与难度调度器：
 * - MVP 阶段传入 ['mini_cheese_town'] 锁定迷你芝士镇循环
 * - 未来只需传入 ['mini_cheese_town', 'aurora_ice_port', 'warm_sand_oasis'] 即可无缝开启多气候区穿城
 */
export class BiomeDirector {
  private readonly sequence: string[];
  private readonly metersPerBiome: number;
  private readonly registry: BiomeRegistry;

  constructor(
    options: BiomeDirectorOptions = {},
    registry: BiomeRegistry = defaultBiomeRegistry
  ) {
    this.sequence =
      options.biomeSequence && options.biomeSequence.length > 0
        ? options.biomeSequence
        : ['mini_cheese_town'];
    this.metersPerBiome = options.metersPerBiome ?? 800;
    this.registry = registry;
  }

  getBiomeAtDistance(distanceZ: number): BiomeConfig {
    if (this.sequence.length === 1) {
      return this.registry.get(this.sequence[0]);
    }
    const idx = Math.floor(Math.max(0, distanceZ) / this.metersPerBiome) % this.sequence.length;
    return this.registry.get(this.sequence[idx]);
  }

  /** 根据已跑里程动态提升允许生成的最高难度（1~5） */
  getMaxDifficultyAtDistance(distanceZ: number): 1 | 2 | 3 | 4 | 5 {
    if (distanceZ < 120) return 1;
    if (distanceZ < 320) return 2;
    if (distanceZ < 640) return 3;
    if (distanceZ < 1000) return 4;
    return 5;
  }

  /** 计算随里程平滑增长的目标速度 */
  getTargetRunSpeed(distanceZ: number): number {
    const biome = this.getBiomeAtDistance(distanceZ);
    const { baseRunSpeed, maxRunSpeed } = biome.physicsModifiers;
    const ramp = Math.min(1, Math.max(0, distanceZ) / 1400);
    return baseRunSpeed + (maxRunSpeed - baseRunSpeed) * ramp;
  }
}
