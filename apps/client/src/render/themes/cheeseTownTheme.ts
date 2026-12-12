import * as THREE from 'three';
import {
  GAME_CONSTANTS,
  type CollectibleKind,
  type ObstacleKind,
} from '@hamster/shared';
import type { AssetManager } from '../assetManager';
import type { BiomeThemeFactory } from './themeFactory';

function createCheeseTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#FFD15C';
  ctx.fillRect(0, 0, 256, 256);

  const holes = [
    [48, 52, 24],
    [140, 42, 18],
    [210, 96, 26],
    [82, 140, 20],
    [164, 168, 28],
    [52, 214, 16],
    [214, 218, 19],
  ];
  for (const [cx, cy, r] of holes) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#E09F24';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + 3, cy + 3, r * 0.72, 0, Math.PI * 2);
    ctx.fillStyle = '#B8760E';
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDonutFrostingTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#D9934C';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#FF7EB6';
  ctx.fillRect(0, 0, 256, 74);

  const colors = ['#FFF275', '#5CE1E6', '#FFFFFF', '#A8E6CF', '#FF595E'];
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = colors[i % colors.length];
    const sx = ((i * 43) % 244) + 6;
    const sy = ((i * 29) % 62) + 6;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate((i % 7) * 0.4);
    ctx.fillRect(-5, -2, 10, 4);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 迷你芝士镇（疯狂动物城 · 小啮齿镇主题）Three.js 3D 美术资产工厂：
 * - 优先复用 AssetManager 预加载并归一化后的 Meshopt+WebP GLB 3D 资产
 * - 任意单个模型缺失时自动平滑降级到轻量程序化几何体，保证联机对局不中断
 */
export class MiniCheeseTownThemeFactory implements BiomeThemeFactory {
  readonly biomeId = 'mini_cheese_town';

  private readonly assets?: AssetManager;
  private readonly cheeseMat: THREE.MeshStandardMaterial;
  private readonly donutMat: THREE.MeshStandardMaterial;
  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly sidewalkMat: THREE.MeshStandardMaterial;
  private readonly curbMat: THREE.MeshStandardMaterial;
  private readonly stripeMat: THREE.MeshBasicMaterial;
  private readonly glassTubeMat: THREE.MeshPhysicalMaterial;
  private readonly tubeRingMat: THREE.MeshStandardMaterial;

  constructor(assets?: AssetManager) {
    this.assets = assets;

    this.cheeseMat = new THREE.MeshStandardMaterial({
      map: createCheeseTexture(),
      roughness: 0.65,
      metalness: 0.05,
    });
    this.donutMat = new THREE.MeshStandardMaterial({
      map: createDonutFrostingTexture(),
      roughness: 0.42,
      metalness: 0.04,
    });
    this.roadMat = new THREE.MeshStandardMaterial({
      color: 0x5c5148,
      roughness: 0.88,
    });
    this.sidewalkMat = new THREE.MeshStandardMaterial({
      color: 0xe6ccb2,
      roughness: 0.92,
    });
    this.curbMat = new THREE.MeshStandardMaterial({
      color: 0xf4a261,
      roughness: 0.6,
    });
    this.stripeMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    this.glassTubeMat = new THREE.MeshPhysicalMaterial({
      color: 0x90e0ef,
      transparent: true,
      opacity: 0.34,
      roughness: 0.12,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    this.tubeRingMat = new THREE.MeshStandardMaterial({
      color: 0xff6b6b,
      roughness: 0.4,
    });
  }

  createRoadSegment(length: number): THREE.Group {
    const group = new THREE.Group();
    const laneW = GAME_CONSTANTS.LANE_WIDTH;
    const roadWidth = laneW * 3 + 1.4; // 约 9.8m

    // 1. 模块化三轨直道路面（GLB 优先，每 16m 无缝沿 -Z 拼接）
    if (this.assets?.has('ROAD_SEGMENT')) {
      const segCount = Math.max(1, Math.round(length / 16));
      const segLen = length / segCount;
      for (let i = 0; i < segCount; i++) {
        const seg = this.assets.clone('ROAD_SEGMENT', [roadWidth + 0.6, 0.72, segLen + 0.08]);
        // 路面底部垫片下沉 0.14m，使行车道平整顶面恰好贴合 y = 0、两侧护栏自然高出路面
        seg.position.set(0, -0.14, -(i + 0.5) * segLen);
        group.add(seg);
      }
    } else {
      const roadGeo = new THREE.BoxGeometry(roadWidth, 0.4, length);
      const roadMesh = new THREE.Mesh(roadGeo, this.roadMat);
      roadMesh.position.set(0, -0.2, -length * 0.5);
      roadMesh.receiveShadow = true;
      group.add(roadMesh);

      const curbGeo = new THREE.BoxGeometry(0.45, 0.65, length);
      for (const side of [-1, 1]) {
        const curb = new THREE.Mesh(curbGeo, this.curbMat);
        curb.position.set(side * (roadWidth * 0.5 + 0.2), 0.15, -length * 0.5);
        curb.receiveShadow = true;
        group.add(curb);
      }

      const dashGeo = new THREE.PlaneGeometry(0.14, 2.2);
      for (const laneEdgeX of [-laneW * 0.5, laneW * 0.5]) {
        for (let z = 3; z < length; z += 6) {
          const dash = new THREE.Mesh(dashGeo, this.stripeMat);
          dash.rotation.x = -Math.PI / 2;
          dash.position.set(laneEdgeX, 0.02, -z);
          group.add(dash);
        }
      }
    }

    // 2. 两侧小啮齿镇瑞士芝士 Art-Deco 迷你摩天楼（店招门头统一朝向跑道内侧）
    const sidewalkGeo = new THREE.BoxGeometry(roadWidth + 18, 0.3, length);
    const sidewalk = new THREE.Mesh(sidewalkGeo, this.sidewalkMat);
    sidewalk.position.set(0, -0.32, -length * 0.5);
    sidewalk.receiveShadow = true;
    group.add(sidewalk);

    // 保持可爱起司块圆润等比比例，通过温和缩放差异营造错落街景
    const buildingScales = [0.88, 1.02, 0.94, 1.08];
    for (let i = 0; i < 4; i++) {
      const zPos = -(i * (length / 4) + length / 8);
      for (const side of [-1, 1]) {
        const scale = buildingScales[(i + (side === 1 ? 1 : 0)) % buildingScales.length];
        const w = 7.2 * scale;
        const h = 8.9 * scale;
        const d = 7.5 * scale;
        if (this.assets?.has('ROADSIDE_BUILDING')) {
          const bld = this.assets.clone('ROADSIDE_BUILDING', [w, h, d]);
          bld.position.set(side * (roadWidth * 0.5 + w * 0.5 + 0.55), -0.17, zPos);
          // 门头统一朝向跑道内侧（左侧 -1 面向 +X，右侧 +1 面向 -X）
          bld.rotation.y = side === -1 ? 0 : Math.PI;
          group.add(bld);
        } else {
          const bGeo = new THREE.BoxGeometry(4.4, h, 7.6);
          const building = new THREE.Mesh(bGeo, this.cheeseMat);
          building.position.set(side * (roadWidth * 0.5 + 3.6), h * 0.5 - 0.2, zPos);
          building.castShadow = true;
          building.receiveShadow = true;
          group.add(building);
        }
      }
    }

    // 3. 头顶彩色仓鼠气动通勤管道跨街天桥
    const bridgeZ = -length * 0.5;
    if (this.assets?.has('BOOST_TUBE')) {
      const skyBridge = this.assets.clone('BOOST_TUBE', [2.0, 2.0, roadWidth + 6.4]);
      skyBridge.rotation.y = Math.PI / 2; // 从沿 Z 转向横跨 X 街道
      skyBridge.position.set(0, 8.4, bridgeZ);
      group.add(skyBridge);
    } else {
      const bridgeTube = new THREE.Mesh(
        new THREE.CylinderGeometry(1.1, 1.1, roadWidth + 5, 16, 1, true),
        this.glassTubeMat
      );
      bridgeTube.rotation.z = Math.PI / 2;
      bridgeTube.position.set(0, 6.2, bridgeZ);
      group.add(bridgeTube);

      for (const rx of [-3.2, 0, 3.2]) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(1.15, 0.14, 10, 20),
          this.tubeRingMat
        );
        ring.rotation.y = Math.PI / 2;
        ring.position.set(rx, 6.2, bridgeZ);
        group.add(ring);
      }
    }

    return group;
  }

  createObstacle(kind: ObstacleKind, lengthZ: number): THREE.Object3D {
    const group = new THREE.Group();

    switch (kind) {
      case 'ROLLING_HAZARD': {
        if (this.assets?.has('ROLLING_HAZARD')) {
          const donut = this.assets.clone('ROLLING_HAZARD');
          donut.position.y = 1.04;
          donut.name = 'rolling_mesh';
          group.add(donut);
        } else {
          const donut = new THREE.Mesh(
            new THREE.TorusGeometry(0.72, 0.34, 16, 28),
            this.donutMat
          );
          donut.rotation.y = Math.PI / 2;
          donut.position.y = 1.04;
          donut.castShadow = true;
          donut.name = 'rolling_mesh';
          group.add(donut);
        }
        break;
      }

      case 'LOW_BARRIER': {
        if (this.assets?.has('LOW_BARRIER')) {
          group.add(this.assets.clone('LOW_BARRIER'));
        } else {
          const bar = new THREE.Mesh(
            new THREE.BoxGeometry(2.05, 0.42, 0.35),
            new THREE.MeshStandardMaterial({ color: 0xff595e, roughness: 0.45 })
          );
          bar.position.y = 0.78;
          bar.castShadow = true;
          group.add(bar);

          const legGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.85, 8);
          const legMat = new THREE.MeshStandardMaterial({ color: 0xf8f9fa });
          for (const lx of [-0.82, 0.82]) {
            const leg = new THREE.Mesh(legGeo, legMat);
            leg.position.set(lx, 0.42, 0);
            group.add(leg);
          }
        }
        break;
      }

      case 'HIGH_OVERHEAD': {
        if (this.assets?.has('HIGH_OVERHEAD')) {
          group.add(this.assets.clone('HIGH_OVERHEAD'));
        } else {
          const sign = new THREE.Mesh(
            new THREE.BoxGeometry(2.2, 1.3, 0.48),
            this.cheeseMat
          );
          sign.position.y = 1.72;
          sign.castShadow = true;
          group.add(sign);

          const pillarGeo = new THREE.BoxGeometry(0.18, 2.35, 0.24);
          const pillarMat = new THREE.MeshStandardMaterial({ color: 0x3d342e });
          for (const px of [-1.02, 1.02]) {
            const pillar = new THREE.Mesh(pillarGeo, pillarMat);
            pillar.position.set(px, 1.18, 0);
            group.add(pillar);
          }
        }
        break;
      }

      case 'FULL_BLOCK': {
        if (this.assets?.has('FULL_BLOCK')) {
          group.add(this.assets.clone('FULL_BLOCK', [2.15, 2.9, lengthZ]));
        } else {
          const block = new THREE.Mesh(
            new THREE.BoxGeometry(2.15, 2.9, lengthZ),
            this.cheeseMat
          );
          block.position.y = 1.45;
          block.castShadow = true;
          group.add(block);
        }
        break;
      }

      case 'FRAGILE_FLOOR': {
        if (this.assets?.has('FRAGILE_FLOOR')) {
          group.add(this.assets.clone('FRAGILE_FLOOR', [2.15, 0.28, lengthZ]));
        } else {
          const slab = new THREE.Mesh(
            new THREE.BoxGeometry(2.15, 0.28, lengthZ),
            new THREE.MeshStandardMaterial({
              color: 0xffb703,
              emissive: 0x663800,
              roughness: 0.75,
            })
          );
          slab.position.y = 0.14;
          group.add(slab);
        }
        break;
      }

      case 'SPRING_PAD': {
        if (this.assets?.has('SPRING_PAD')) {
          group.add(this.assets.clone('SPRING_PAD'));
        } else {
          const pad = new THREE.Mesh(
            new THREE.CylinderGeometry(0.95, 1.05, 0.26, 20),
            new THREE.MeshStandardMaterial({
              color: 0x06d6a0,
              emissive: 0x024735,
              roughness: 0.35,
            })
          );
          pad.position.y = 0.13;
          group.add(pad);
        }
        break;
      }

      case 'BOOST_TUBE': {
        if (this.assets?.has('BOOST_TUBE')) {
          const tube = this.assets.clone('BOOST_TUBE', [2.85, 2.85, lengthZ]);
          group.add(tube);
        } else {
          const tube = new THREE.Mesh(
            new THREE.CylinderGeometry(1.38, 1.38, lengthZ, 20, 1, true),
            this.glassTubeMat
          );
          tube.rotation.x = Math.PI / 2;
          tube.position.y = 1.15;
          group.add(tube);

          const ringCount = Math.max(2, Math.floor(lengthZ / 5));
          for (let i = 0; i <= ringCount; i++) {
            const rz = -lengthZ * 0.5 + (i / ringCount) * lengthZ;
            const ring = new THREE.Mesh(
              new THREE.TorusGeometry(1.42, 0.11, 8, 22),
              this.tubeRingMat
            );
            ring.position.set(0, 1.15, rz);
            group.add(ring);
          }
        }
        break;
      }
    }

    return group;
  }

  createCollectible(kind: CollectibleKind): THREE.Object3D {
    if (this.assets?.has(kind)) {
      return this.assets.clone(kind);
    }

    if (kind === 'SYNERGY_ORB') {
      return new THREE.Mesh(
        new THREE.OctahedronGeometry(0.42, 1),
        new THREE.MeshStandardMaterial({
          color: 0x5ce1e6,
          emissive: 0x118ab2,
          roughness: 0.2,
          metalness: 0.4,
        })
      );
    }

    return new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.32, 0),
      new THREE.MeshStandardMaterial({
        color: 0xffd166,
        emissive: 0x6b4400,
        roughness: 0.35,
        metalness: 0.3,
      })
    );
  }
}
