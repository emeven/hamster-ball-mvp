import * as THREE from 'three';
import type { CollectibleKind, ObstacleKind } from '@hamster/shared';

/**
 * 可扩展地图美术皮肤工厂接口：
 * 每新增一个生态区（如极光冰港、暖沙绿洲、霓虹雨林），
 * 只需实现该接口并注册到 ThemeRegistry，ChunkRenderer 即可自动按 biomeId 切换场景皮肤。
 */
export interface BiomeThemeFactory {
  readonly biomeId: string;
  /** 创建一段标准跑道基底与两侧背景建筑（长度固定为 length） */
  createRoadSegment(length: number): THREE.Group;
  /** 创建逻辑障碍物对应的 3D 模型 */
  createObstacle(kind: ObstacleKind, lengthZ: number): THREE.Object3D;
  /** 创建坚果或合体能量球 3D 模型 */
  createCollectible(kind: CollectibleKind): THREE.Object3D;
}

export class ThemeRegistry {
  private readonly factories = new Map<string, BiomeThemeFactory>();

  register(factory: BiomeThemeFactory): void {
    this.factories.set(factory.biomeId, factory);
  }

  get(biomeId: string): BiomeThemeFactory {
    const found = this.factories.get(biomeId);
    if (!found) {
      throw new Error(`[ThemeRegistry] Missing visual theme factory for biome: ${biomeId}`);
    }
    return found;
  }
}
