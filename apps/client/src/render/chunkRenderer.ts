import * as THREE from 'three';
import {
  GAME_CONSTANTS,
  type ActiveChunk,
  type CollectibleKind,
  type ObstacleKind,
} from '@hamster/shared';
import { ObjectPool } from './objectPool';
import type { ThemeRegistry } from './themes/themeFactory';

interface MountedObstacle {
  rolling?: THREE.Object3D;
  id: string;
  poolKey: string;
  mesh: THREE.Object3D;
}

interface MountedCollectible {
  id: string;
  poolKey: string;
  mesh: THREE.Object3D;
}

interface MountedChunkVisual {
  chunkIndex: number;
  chunkRef: ActiveChunk;
  biomeId: string;
  roadPoolKey: string;
  roadGroup: THREE.Group;
  obstacles: MountedObstacle[];
  collectibles: MountedCollectible[];
}

/**
 * 分段跑道渲染器：
 * - 按每个 ActiveChunk 的 biomeId 从 ThemeRegistry 获取对应美术工厂
 * - 对路面、障碍物和收集物全量使用对象池，支持零卡顿跨气候区切换
 */
export class ChunkRenderer {
  readonly root = new THREE.Group();

  private readonly themes: ThemeRegistry;
  private readonly pools = new Map<string, ObjectPool<THREE.Object3D>>();
  private readonly mounted = new Map<number, MountedChunkVisual>();
  private spinClock = 0;
  private readonly aliveIds = new Set<number>();

  constructor(themes: ThemeRegistry) {
    this.themes = themes;
  }

  private getOrCreatePool(
    key: string,
    factory: () => THREE.Object3D
  ): ObjectPool<THREE.Object3D> {
    let pool = this.pools.get(key);
    if (!pool) {
      pool = new ObjectPool<THREE.Object3D>(factory, 4, (obj) => {
        obj.rotation.set(0, 0, 0);
        obj.scale.set(1, 1, 1);
      });
      this.pools.set(key, pool);
    }
    return pool;
  }

  syncChunks(activeChunks: ReadonlyArray<ActiveChunk>, dt: number): void {
    this.spinClock += dt;
    const aliveIds = this.aliveIds;
    aliveIds.clear();

    for (const chunk of activeChunks) {
      aliveIds.add(chunk.chunkIndex);
      let visual = this.mounted.get(chunk.chunkIndex);
      if (visual && visual.chunkRef !== chunk) {
        this.unmountChunk(visual);
        this.mounted.delete(chunk.chunkIndex);
        visual = undefined;
      }
      if (!visual) {
        visual = this.mountChunk(chunk);
        this.mounted.set(chunk.chunkIndex, visual);
      }
      this.updateChunkVisual(chunk, visual, dt);
    }

    // 回收已滚出后方视野的旧跑道段
    for (const [chunkIndex, visual] of this.mounted.entries()) {
      if (!aliveIds.has(chunkIndex)) {
        this.unmountChunk(visual);
        this.mounted.delete(chunkIndex);
      }
    }
  }

  clearAll(): void {
    for (const visual of this.mounted.values()) {
      this.unmountChunk(visual);
    }
    this.mounted.clear();
  }

  getStats(): { mountedChunks: number; poolCount: number; poolCreated: number; poolInUse: number } {
    let poolCreated = 0;
    let poolInUse = 0;
    for (const pool of this.pools.values()) {
      const s = pool.getStats();
      poolCreated += s.created;
      poolInUse += s.inUse;
    }
    return {
      mountedChunks: this.mounted.size,
      poolCount: this.pools.size,
      poolCreated,
      poolInUse,
    };
  }

  private mountChunk(chunk: ActiveChunk): MountedChunkVisual {
    const theme = this.themes.get(chunk.biomeId);
    const length = chunk.endZ - chunk.startZ;
    const roadPoolKey = `${chunk.biomeId}:road:${length}`;
    const roadGroup = this.getOrCreatePool(roadPoolKey, () =>
      theme.createRoadSegment(length)
    ).acquire() as THREE.Group;

    roadGroup.position.set(0, 0, -chunk.startZ);
    this.root.add(roadGroup);

    const obstacles: MountedObstacle[] = chunk.obstacles.map((obs) => {
      const poolKey = `${chunk.biomeId}:obs:${obs.kind}:${obs.lengthZ}`;
      const mesh = this.getOrCreatePool(poolKey, () =>
        theme.createObstacle(obs.kind as ObstacleKind, obs.lengthZ)
      ).acquire();
      mesh.position.set(obs.lane * GAME_CONSTANTS.LANE_WIDTH, 0, -obs.currentZ);
      this.root.add(mesh);
      const rolling = obs.kind === 'ROLLING_HAZARD' ? mesh.getObjectByName('rolling_mesh') : undefined;
      return { id: obs.id, poolKey, mesh, rolling };
    });

    const collectibles: MountedCollectible[] = chunk.collectibles.map((item) => {
      const poolKey = `${chunk.biomeId}:col:${item.kind}`;
      const mesh = this.getOrCreatePool(poolKey, () =>
        theme.createCollectible(item.kind as CollectibleKind)
      ).acquire();
      mesh.position.set(item.lane * GAME_CONSTANTS.LANE_WIDTH, item.y, -item.z);
      this.root.add(mesh);
      return { id: item.id, poolKey, mesh };
    });

    return {
      chunkIndex: chunk.chunkIndex,
      chunkRef: chunk,
      biomeId: chunk.biomeId,
      roadPoolKey,
      roadGroup,
      obstacles,
      collectibles,
    };
  }

  private updateChunkVisual(
    chunk: ActiveChunk,
    visual: MountedChunkVisual,
    dt: number
  ): void {
    for (let i = 0; i < chunk.obstacles.length; i++) {
      const obs = chunk.obstacles[i];
      const mounted = visual.obstacles[i];
      if (!mounted) continue;
      mounted.mesh.visible = !obs.consumed;
      if (obs.consumed) continue;

      if (obs.kind === 'ROLLING_HAZARD') {
        mounted.mesh.position.z = -obs.currentZ;
        if (mounted.rolling) mounted.rolling.rotation.x += dt * (obs.approachSpeed + 4.0);
      }
    }

    for (let i = 0; i < chunk.collectibles.length; i++) {
      const item = chunk.collectibles[i];
      const mounted = visual.collectibles[i];
      if (!mounted) continue;
      mounted.mesh.visible = !item.collected;
      if (!item.collected) {
        mounted.mesh.rotation.y = this.spinClock * 2.6 + i * 0.5;
        mounted.mesh.position.y = item.y + Math.sin(this.spinClock * 4 + i) * 0.12;
      }
    }
  }

  private unmountChunk(visual: MountedChunkVisual): void {
    this.pools.get(visual.roadPoolKey)?.release(visual.roadGroup);
    for (const obs of visual.obstacles) {
      this.pools.get(obs.poolKey)?.release(obs.mesh);
    }
    for (const col of visual.collectibles) {
      this.pools.get(col.poolKey)?.release(col.mesh);
    }
  }
}
