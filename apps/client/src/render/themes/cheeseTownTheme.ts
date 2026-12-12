import * as THREE from 'three';
import {
  GAME_CONSTANTS,
  type CollectibleKind,
  type ObstacleKind,
} from '@hamster/shared';
import type { BiomeThemeFactory } from './themeFactory';

function createCheeseTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#FFD15C';
  ctx.fillRect(0, 0, 256, 256);

  // 瑞士芝士经典圆孔纹理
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

  // 下半面团 + 上半粉色糖霜
  ctx.fillStyle = '#D9934C';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#FF7EB6';
  ctx.fillRect(0, 0, 256, 74);

  // 彩色糖针
  const colors = ['#FFF275', '#5CE1E6', '#FFFFFF', '#A8E6CF', '#FF595E'];
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = colors[i % colors.length];
    const sx = (i * 43) % 244 + 6;
    const sy = (i * 29) % 62 + 6;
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
 * 迷你芝士镇（参考啮齿动物镇）程序化 Three.js 美术资产工厂：
 * 零外部重型模型依赖，直接通过几何体与 Canvas 纹理构建高辨识度主题跑道。
 */
export class MiniCheeseTownThemeFactory implements BiomeThemeFactory {
  readonly biomeId = 'mini_cheese_town';

  private readonly cheeseMat: THREE.MeshStandardMaterial;
  private readonly donutMat: THREE.MeshStandardMaterial;
  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly curbMat: THREE.MeshStandardMaterial;
  private readonly stripeMat: THREE.MeshBasicMaterial;
  private readonly glassTubeMat: THREE.MeshPhysicalMaterial;
  private readonly tubeRingMat: THREE.MeshStandardMaterial;
  private readonly barrierBarMat = new THREE.MeshStandardMaterial({ color: 0xff595e, roughness: 0.45 });
  private readonly barrierLegMat = new THREE.MeshStandardMaterial({ color: 0xf8f9fa });
  private readonly pillarMat = new THREE.MeshStandardMaterial({ color: 0x3d342e });
  private readonly fragileMat = new THREE.MeshStandardMaterial({
    color: 0xffb703,
    emissive: 0x663800,
    roughness: 0.75,
  });
  private readonly springMat = new THREE.MeshStandardMaterial({
    color: 0x06d6a0,
    emissive: 0x024735,
    roughness: 0.35,
  });
  private readonly nutMat = new THREE.MeshStandardMaterial({
    color: 0xffd166,
    emissive: 0x6b4400,
    roughness: 0.35,
    metalness: 0.3,
  });
  private readonly orbMat = new THREE.MeshStandardMaterial({
    color: 0x5ce1e6,
    emissive: 0x118ab2,
    roughness: 0.2,
    metalness: 0.4,
  });
  private readonly nutGeo = new THREE.DodecahedronGeometry(0.32, 0);
  private readonly orbGeo = new THREE.OctahedronGeometry(0.42, 1);

  constructor() {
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
    const roadWidth = laneW * 3 + 1.4;

    // 跑道主路面（中心在 z = -length / 2，对应逻辑 [0, length]）
    const roadGeo = new THREE.BoxGeometry(roadWidth, 0.4, length);
    const roadMesh = new THREE.Mesh(roadGeo, this.roadMat);
    roadMesh.position.set(0, -0.2, -length * 0.5);
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    // 两侧迷你橙色护栏路缘
    const curbGeo = new THREE.BoxGeometry(0.45, 0.65, length);
    for (const side of [-1, 1]) {
      const curb = new THREE.Mesh(curbGeo, this.curbMat);
      curb.position.set(side * (roadWidth * 0.5 + 0.2), 0.15, -length * 0.5);
      curb.receiveShadow = true;
      group.add(curb);
    }

    // 三轨分隔虚线
    const dashGeo = new THREE.PlaneGeometry(0.14, 2.2);
    for (const laneEdgeX of [-laneW * 0.5, laneW * 0.5]) {
      for (let z = 3; z < length; z += 6) {
        const dash = new THREE.Mesh(dashGeo, this.stripeMat);
        dash.rotation.x = -Math.PI / 2;
        dash.position.set(laneEdgeX, 0.02, -z);
        group.add(dash);
      }
    }

    // 两侧瑞士芝士孔洞摩天楼群（营造 21 英寸迷你啮齿小镇比例感）
    const buildingHeights = [7.5, 12.0, 9.2, 14.5];
    for (let i = 0; i < 4; i++) {
      const zPos = -(i * (length / 4) + length / 8);
      for (const side of [-1, 1]) {
        const h = buildingHeights[(i + (side === 1 ? 1 : 0)) % buildingHeights.length];
        const bGeo = new THREE.BoxGeometry(4.4, h, 7.6);
        const building = new THREE.Mesh(bGeo, this.cheeseMat);
        building.position.set(side * (roadWidth * 0.5 + 3.6), h * 0.5 - 0.2, zPos);
        building.castShadow = true;
        building.receiveShadow = true;
        group.add(building);
      }
    }

    // 头顶彩色透明仓鼠空中管道天桥装饰
    const bridgeZ = -length * 0.5;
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

    return group;
  }

  createObstacle(kind: ObstacleKind, lengthZ: number): THREE.Object3D {
    const group = new THREE.Group();

    switch (kind) {
      case 'ROLLING_HAZARD': {
        // 标志性“巨型甜甜圈”滚落障碍
        const donut = new THREE.Mesh(
          new THREE.TorusGeometry(0.72, 0.34, 16, 28),
          this.donutMat
        );
        donut.rotation.y = Math.PI / 2;
        donut.position.y = 1.04;
        donut.castShadow = true;
        donut.name = 'rolling_mesh';
        group.add(donut);
        break;
      }

      case 'LOW_BARRIER': {
        // 迷你红白警示矮栏杆（B 跳越）
        const bar = new THREE.Mesh(
          new THREE.BoxGeometry(2.05, 0.42, 0.35),
          this.barrierBarMat
        );
        bar.position.y = 0.78;
        bar.castShadow = true;
        group.add(bar);

        const legGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.85, 8);
        for (const lx of [-0.82, 0.82]) {
          const leg = new THREE.Mesh(legGeo, this.barrierLegMat);
          leg.position.set(lx, 0.42, 0);
          group.add(leg);
        }
        break;
      }

      case 'HIGH_OVERHEAD': {
        // 低空芝士招牌门架（A 低姿冲刺钻行）
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(2.2, 1.3, 0.48),
          this.cheeseMat
        );
        sign.position.y = 1.72;
        sign.castShadow = true;
        group.add(sign);

        const pillarGeo = new THREE.BoxGeometry(0.18, 2.35, 0.24);
        for (const px of [-1.02, 1.02]) {
          const pillar = new THREE.Mesh(pillarGeo, this.pillarMat);
          pillar.position.set(px, 1.18, 0);
          group.add(pillar);
        }
        break;
      }

      case 'FULL_BLOCK': {
        // 整轨封死的巨型芝士块货箱（必须 A 变道）
        const block = new THREE.Mesh(
          new THREE.BoxGeometry(2.15, 2.9, lengthZ),
          this.cheeseMat
        );
        block.position.y = 1.45;
        block.castShadow = true;
        group.add(block);
        break;
      }

      case 'FRAGILE_FLOOR': {
        // 酥脆芝士饼干地砖（B 空中下砸震碎）
        const slab = new THREE.Mesh(
          new THREE.BoxGeometry(2.15, 0.28, lengthZ),
          this.fragileMat
        );
        slab.position.y = 0.14;
        group.add(slab);
        break;
      }

      case 'SPRING_PAD': {
        // 弹力蘑菇/弹簧跳板
        const pad = new THREE.Mesh(
          new THREE.CylinderGeometry(0.95, 1.05, 0.26, 20),
          this.springMat
        );
        pad.position.y = 0.13;
        group.add(pad);
        break;
      }

      case 'BOOST_TUBE': {
        // 透明彩色仓鼠高速通勤管道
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
        break;
      }
    }

    return group;
  }

  createCollectible(kind: CollectibleKind): THREE.Object3D {
    if (kind === 'SYNERGY_ORB') {
      return new THREE.Mesh(this.orbGeo, this.orbMat);
    }

    // 黄金松子/坚果
    return new THREE.Mesh(this.nutGeo, this.nutMat);
  }
}
