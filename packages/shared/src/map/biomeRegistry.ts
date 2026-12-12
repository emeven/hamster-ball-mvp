import type { BiomeConfig } from './types';
import { MINI_CHEESE_TOWN_BIOME } from './biomes/miniCheeseTown';

/**
 * 生态区注册表：后续新增极光冰港（冰川）、暖沙绿洲（沙漠）、霓虹雨林时，
 * 只需新增 BiomeConfig 文件并调用 registerBiome()，无需修改核心仿真和拼接代码。
 */
export class BiomeRegistry {
  private readonly biomes = new Map<string, BiomeConfig>();

  constructor() {
    this.registerBiome(MINI_CHEESE_TOWN_BIOME);
  }

  registerBiome(config: BiomeConfig): void {
    this.biomes.set(config.id, config);
  }

  get(id: string): BiomeConfig {
    const found = this.biomes.get(id);
    if (!found) {
      throw new Error(`[BiomeRegistry] Unknown biome id: ${id}`);
    }
    return found;
  }

  listIds(): string[] {
    return Array.from(this.biomes.keys());
  }
}

export const defaultBiomeRegistry = new BiomeRegistry();
