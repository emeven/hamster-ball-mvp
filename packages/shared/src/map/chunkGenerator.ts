import { SeededRNG } from '../rng';
import { BiomeDirector } from './biomeDirector';
import {
  LANE_BIT,
  type ActiveChunk,
  type ActiveCollectible,
  type ActiveObstacle,
  type BiomeConfig,
  type ChunkTemplate,
  type ObstacleKind,
} from './types';

function defaultObstacleLength(kind: ObstacleKind): number {
  switch (kind) {
    case 'BOOST_TUBE':
      return 20;
    case 'FULL_BLOCK':
      return 3.2;
    case 'FRAGILE_FLOOR':
      return 3.8;
    case 'SPRING_PAD':
      return 2.4;
    case 'ROLLING_HAZARD':
      return 1.8;
    case 'LOW_BARRIER':
      return 0.65;
    case 'HIGH_OVERHEAD':
      return 0.75;
    default:
      return 1.4;
  }
}

/**
 * 确定性跑道拼接器：
 * 通过 mapSeed + BiomeDirector 逐段生成逻辑障碍物与收集物，
 * 并强制校验 (prevExitSafeMask & nextEntrySafeMask) !== 0，避免拼接出无解死局。
 */
export class ChunkGenerator {
  private readonly rng: SeededRNG;
  private readonly director: BiomeDirector;
  private nextChunkIndex = 0;
  private cursorZ = 0;
  private lastExitSafeMask: number = LANE_BIT.ALL;

  constructor(mapSeed: number, director: BiomeDirector) {
    this.rng = new SeededRNG(mapSeed);
    this.director = director;
  }

  generateNextChunk(): ActiveChunk {
    const chunkIndex = this.nextChunkIndex++;
    const biome = this.director.getBiomeAtDistance(this.cursorZ);
    const maxDiff = this.director.getMaxDifficultyAtDistance(this.cursorZ);
    const template = this.pickTemplate(chunkIndex, biome, maxDiff);

    const startZ = this.cursorZ;
    const endZ = startZ + template.length;

    const obstacles: ActiveObstacle[] = template.obstacles.map((bp, idx) => {
      const baseZ = startZ + bp.offsetZ;
      return {
        id: `c${chunkIndex}_o${idx}`,
        kind: bp.kind,
        lane: bp.lane,
        baseZ,
        currentZ: baseZ,
        approachSpeed: bp.approachSpeed ?? 0,
        lengthZ: bp.lengthZ ?? defaultObstacleLength(bp.kind),
        consumed: false,
      };
    });

    const collectibles: ActiveCollectible[] = template.collectibles.map((bp, idx) => ({
      id: `c${chunkIndex}_n${idx}`,
      kind: bp.kind,
      lane: bp.lane,
      z: startZ + bp.offsetZ,
      y: bp.heightY,
      collected: false,
    }));

    this.cursorZ = endZ;
    this.lastExitSafeMask = template.exitSafeMask;

    return {
      chunkIndex,
      biomeId: biome.id,
      templateId: template.id,
      startZ,
      endZ,
      exitSafeMask: template.exitSafeMask,
      obstacles,
      collectibles,
    };
  }

  private pickTemplate(
    chunkIndex: number,
    biome: BiomeConfig,
    maxDifficulty: number
  ): ChunkTemplate {
    // 第 0 段固定使用生态区的第一个入门模板，保证开局体验平稳
    if (chunkIndex === 0) {
      return biome.templates[0];
    }

    const templateMap = new Map<string, ChunkTemplate>();
    for (const tpl of biome.templates) {
      templateMap.set(tpl.id, tpl);
    }

    const candidates: Array<{ item: ChunkTemplate; weight: number }> = [];
    for (const entry of biome.chunkWeights) {
      const tpl = templateMap.get(entry.templateId);
      if (!tpl) continue;
      const safeConnected = (this.lastExitSafeMask & tpl.entrySafeMask) !== 0;
      if (safeConnected && tpl.difficulty <= maxDifficulty) {
        candidates.push({ item: tpl, weight: entry.weight });
      }
    }

    if (candidates.length === 0) {
      // 兜底：若当前难度过滤为空，放宽难度限制但仍保证安全轨道连通
      for (const tpl of biome.templates) {
        if ((this.lastExitSafeMask & tpl.entrySafeMask) !== 0) {
          candidates.push({ item: tpl, weight: 1 });
        }
      }
    }

    return candidates.length > 0
      ? this.rng.pickWeighted(candidates)
      : biome.templates[0];
  }
}
