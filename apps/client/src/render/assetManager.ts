import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export interface ManifestAssetEntry {
  file: string;
  category: string;
  gameId: string;
  sizeMB: number;
  triangles: number;
  rawBoundsMeters: [number, number, number];
  targetGameMeters: [number, number, number];
  notes?: string;
}

interface AssetManifest {
  theme: string;
  compression?: string;
  assets: ManifestAssetEntry[];
}

interface AssetTransformHint {
  /** 绕 Y 轴偏航修正（弧度）：统一对齐跑道 -Z 前进方向 */
  yaw?: number;
  /** 绕 Z 轴翻滚修正（弧度）：例如将竖立的饼干地砖放平、校正甜甜圈微倾 */
  roll?: number;
  /** true 时 Y 轴按包围盒几何中心归零；false（默认）时脚底 min.y 归零 */
  centerY?: boolean;
  /** true 时按最小轴等比缩放保持外形不畸变；false 时按目标三轴精确贴合碰撞盒 */
  uniformScale?: boolean;
  /** 关闭阴影投射（如平整地面） */
  disableCastShadow?: boolean;
  /** 双面渲染（如镂空加速管道内壁） */
  doubleSide?: boolean;
}

/**
 * 基于 14 个 GLB 实际导出坐标系校准的朝向与锚点表：
 * - 游戏内仓鼠球沿 -Z 向前滚动，追尾相机位于 +Z 看向 -Z
 * - 主角双仓鼠原模型面朝 +X -> Ry(+PI/2) 转为面朝 -Z（背对相机向前跑）
 * - 障碍物正面原模型面朝 +X -> Ry(-PI/2) 转为面朝 +Z（正面迎向玩家）
 * - 脆饼干地砖原模型竖立且裂纹面朝 +X -> Rz(+PI/2) 平铺于地面且裂纹朝 +Y
 * - 路面段原模型沿 X 轴延展 -> Ry(-PI/2) 转为沿 Z 轴延展
 */
const ASSET_TRANSFORM_HINTS: Record<string, AssetTransformHint> = {
  HAMSTER_BALL: { centerY: true, uniformScale: true },
  PLAYER_A_PILOT: { yaw: Math.PI / 2, uniformScale: true },
  PLAYER_B_JUMPER: { yaw: Math.PI / 2, uniformScale: true },
  ROLLING_HAZARD: { roll: -0.14, centerY: true, uniformScale: true },
  LOW_BARRIER: { yaw: -Math.PI / 2, uniformScale: false },
  HIGH_OVERHEAD: { yaw: -Math.PI / 2, uniformScale: false },
  FULL_BLOCK: { yaw: -Math.PI / 2, uniformScale: false },
  SPRING_PAD: { yaw: -Math.PI / 2, uniformScale: true },
  FRAGILE_FLOOR: { roll: Math.PI / 2, uniformScale: false },
  ROAD_SEGMENT: { yaw: -Math.PI / 2, uniformScale: false, disableCastShadow: true },
  ROADSIDE_BUILDING: { yaw: 0, uniformScale: false }, // 原正面朝 +X，贴左街面向跑道；右街额外转 PI
  BOOST_TUBE: { yaw: -Math.PI / 2, uniformScale: false, doubleSide: true },
  NUT: { centerY: true, uniformScale: true },
  SYNERGY_ORB: { centerY: true, uniformScale: true },
};

export class AssetManager {
  private readonly loader: GLTFLoader;
  private readonly templates = new Map<string, THREE.Group>();
  private readonly entries = new Map<string, ManifestAssetEntry>();
  private ready = false;

  constructor() {
    this.loader = new GLTFLoader();
    this.loader.setMeshoptDecoder(MeshoptDecoder);
  }

  get isReady(): boolean {
    return this.ready;
  }

  has(gameId: string): boolean {
    return this.templates.has(gameId);
  }

  async preloadAll(
    onProgress?: (loaded: number, total: number, currentId: string) => void
  ): Promise<void> {
    if (this.ready) return;

    const response = await fetch('/assets/asset_manifest.json');
    if (!response.ok) {
      throw new Error(`无法读取 3D 资产清单 (${response.status})`);
    }
    const manifest = (await response.json()) as AssetManifest;
    const total = manifest.assets.length;
    let loaded = 0;

    await Promise.all(
      manifest.assets.map(async (entry) => {
        const gltf = await this.loader.loadAsync(`/assets/${entry.file}`);
        const normalized = this.normalizeModel(gltf.scene, entry);
        this.templates.set(entry.gameId, normalized);
        this.entries.set(entry.gameId, entry);
        loaded += 1;
        onProgress?.(loaded, total, entry.gameId);
      })
    );

    this.ready = true;
  }

  /**
   * 克隆一份带独立外层 wrapper 的 3D 实例（确保 ObjectPool 重置外层 rotation/scale 时不破坏内部归一化）
   */
  clone(gameId: string, overrideMeters?: [number, number, number]): THREE.Group {
    const template = this.templates.get(gameId);
    const entry = this.entries.get(gameId);
    if (!template || !entry) {
      throw new Error(`3D 资产尚未预加载: ${gameId}`);
    }

    const wrapper = new THREE.Group();
    const instance = template.clone(true);

    if (overrideMeters) {
      const [tx, ty, tz] = entry.targetGameMeters;
      instance.scale.set(
        overrideMeters[0] / Math.max(tx, 1e-4),
        overrideMeters[1] / Math.max(ty, 1e-4),
        overrideMeters[2] / Math.max(tz, 1e-4)
      );
    }

    wrapper.add(instance);
    return wrapper;
  }

  private normalizeModel(raw: THREE.Group, entry: ManifestAssetEntry): THREE.Group {
    const hint = ASSET_TRANSFORM_HINTS[entry.gameId] ?? {};

    // 1. 先校正原始朝向，再测算旋转后的真实世界包围盒
    const oriented = new THREE.Group();
    if (hint.roll) raw.rotation.z = hint.roll;
    if (hint.yaw) raw.rotation.y = hint.yaw;
    oriented.add(raw);

    raw.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.castShadow = !hint.disableCastShadow;
        node.receiveShadow = true;
        if (hint.doubleSide && node.material) {
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          for (const mat of mats) {
            mat.side = THREE.DoubleSide;
          }
        }
      }
    });

    oriented.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(oriented);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    // 2. 将包围盒平移至标准锚点（XZ 居中；默认 min.y = 0，球体/悬空收集物 center.y = 0）
    oriented.position.set(
      -center.x,
      hint.centerY ? -center.y : -box.min.y,
      -center.z
    );

    // 3. 缩放到 asset_manifest.json 指定的目标游戏物理尺寸（单位：米）
    const pivot = new THREE.Group();
    pivot.add(oriented);

    const [tx, ty, tz] = entry.targetGameMeters;
    const sx = tx / Math.max(size.x, 1e-4);
    const sy = ty / Math.max(size.y, 1e-4);
    const sz = tz / Math.max(size.z, 1e-4);

    if (hint.uniformScale) {
      const s = Math.min(sx, sy, sz);
      pivot.scale.setScalar(s);
    } else {
      pivot.scale.set(sx, sy, sz);
    }

    const container = new THREE.Group();
    container.add(pivot);
    return container;
  }
}
