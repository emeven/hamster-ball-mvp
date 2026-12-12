import * as THREE from 'three';
import {
  GAME_CONSTANTS,
  type SharedBallState,
  type SimEvent,
} from '@hamster/shared';
import type { AssetManager } from './assetManager';

function createFallbackHamster(accentHex: number, sideOffset: number): THREE.Group {
  const hamster = new THREE.Group();
  hamster.position.set(sideOffset, 0.24, 0);

  const furMat = new THREE.MeshStandardMaterial({ color: 0xf4c089, roughness: 0.85 });
  const bellyMat = new THREE.MeshStandardMaterial({ color: 0xfff3df, roughness: 0.9 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.45 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1b1b1b });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 12), furMat);
  body.scale.set(0.95, 1.05, 1.18);
  hamster.add(body);

  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), bellyMat);
  belly.position.set(0, -0.04, -0.09);
  hamster.add(belly);

  const earGeo = new THREE.SphereGeometry(0.065, 10, 8);
  for (const ex of [-0.12, 0.12]) {
    const ear = new THREE.Mesh(earGeo, furMat);
    ear.position.set(ex, 0.18, -0.02);
    hamster.add(ear);
  }

  const eyeGeo = new THREE.SphereGeometry(0.028, 8, 8);
  for (const ex of [-0.075, 0.075]) {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(ex, 0.05, -0.19);
    hamster.add(eye);
  }

  if (sideOffset < 0) {
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.14, 10), accentMat);
    cap.position.set(0, 0.26, -0.02);
    hamster.add(cap);
  } else {
    const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.036, 8, 16), accentMat);
    scarf.rotation.x = Math.PI / 2;
    scarf.position.set(0, -0.04, -0.02);
    hamster.add(scarf);
  }

  return hamster;
}

/**
 * 透明仓鼠球表现层（支持 3D GLB 模型 + 程序化自动降级）：
 * - 外层透明仓鼠球：随里程高速旋转 + 变道侧倾 + 起跳拉伸 / 下砸压扁弹性形变 + 黄金无敌光效
 * - 内层双仓鼠锚点：保持水平直立并排奔跑，各自响应 A/B 输入产生专属动作反馈
 * - 地面无语音意图提示：A 蓝色变道虚线箭头 + B 橙色起跳/下砸光环
 */
export class BallRenderer {
  readonly root = new THREE.Group();

  private readonly outerShellGroup = new THREE.Group();
  private readonly shellTintedMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly seamRingMat: THREE.MeshBasicMaterial;
  private readonly hamsterAnchor = new THREE.Group();
  private readonly hamsterA: THREE.Group;
  private readonly hamsterB: THREE.Group;
  private readonly hamsterBaseY: number;

  // 地面意图预警节点（贴合 y = 0.04 地面高度，独立于球体起跳高度）
  readonly groundIndicators = new THREE.Group();
  private readonly intentArrowA: THREE.Mesh;
  private readonly intentRingB: THREE.Mesh;

  private lastZ = 0;
  private runCycle = 0;
  private squashScale = new THREE.Vector3(1, 1, 1);

  constructor(assets?: AssetManager) {
    const r = GAME_CONSTANTS.BALL_VISUAL_RADIUS;

    // 1. 仓鼠球外壳（优先使用 GLB 透明科技仓鼠球，失败时降级到程序化玻璃球）
    this.seamRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.36,
    });

    if (assets?.has('HAMSTER_BALL')) {
      const glbBall = assets.clone('HAMSTER_BALL');
      glbBall.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.renderOrder = 2;
          node.castShadow = true;
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          const clonedMats = mats.map((m) => {
            const c = m.clone();
            if (c instanceof THREE.MeshStandardMaterial) {
              c.transparent = true;
              c.opacity = 0.34;
              c.roughness = 0.14;
              c.depthWrite = false;
              this.shellTintedMaterials.push(c);
            }
            return c;
          });
          node.material = Array.isArray(node.material) ? clonedMats : clonedMats[0];
        }
      });
      this.outerShellGroup.add(glbBall);
    } else {
      const fallbackShellMat = new THREE.MeshPhysicalMaterial({
        color: 0xe0fbff,
        transparent: true,
        opacity: 0.34,
        roughness: 0.08,
        metalness: 0.05,
        transmission: 0.25,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        depthWrite: false,
      });
      this.shellTintedMaterials.push(fallbackShellMat);
      const shellMesh = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 20), fallbackShellMat);
      shellMesh.castShadow = true;
      shellMesh.renderOrder = 2;
      this.outerShellGroup.add(shellMesh);
    }

    // 辅助细经纬环（增强高速滚动视觉清晰度与黄金无敌反馈）
    const ringGeo = new THREE.TorusGeometry(r * 1.006, 0.018, 8, 28);
    const ring1 = new THREE.Mesh(ringGeo, this.seamRingMat);
    const ring2 = new THREE.Mesh(ringGeo, this.seamRingMat);
    ring2.rotation.y = Math.PI / 2;
    ring1.renderOrder = 3;
    ring2.renderOrder = 3;
    this.outerShellGroup.add(ring1, ring2);

    this.outerShellGroup.position.y = r;
    this.root.add(this.outerShellGroup);

    // 2. 球内双仓鼠（左：蓝帽飞机帽 A 领航鼠；右：橙巾 B 弹跳鼠）
    if (assets?.has('PLAYER_A_PILOT') && assets?.has('PLAYER_B_JUMPER')) {
      this.hamsterBaseY = 0.14;
      this.hamsterA = assets.clone('PLAYER_A_PILOT');
      this.hamsterA.position.set(-0.24, this.hamsterBaseY, 0.02);
      this.hamsterB = assets.clone('PLAYER_B_JUMPER');
      this.hamsterB.position.set(0.24, this.hamsterBaseY, 0.02);

      for (const h of [this.hamsterA, this.hamsterB]) {
        h.traverse((node) => {
          if (node instanceof THREE.Mesh) {
            node.renderOrder = 1;
            node.castShadow = false; // 避免在透明球壳内部产生杂乱自阴影
          }
        });
      }
    } else {
      this.hamsterBaseY = 0.23;
      this.hamsterA = createFallbackHamster(0x4cc9f0, -0.22);
      this.hamsterB = createFallbackHamster(0xff9f1c, 0.22);
    }

    this.hamsterAnchor.add(this.hamsterA, this.hamsterB);
    this.root.add(this.hamsterAnchor);

    // 3. 地面意图提示：A 变道引导箭头 + B 弹跳/下砸光环
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 0.9);
    arrowShape.lineTo(0.5, 0.1);
    arrowShape.lineTo(0.2, 0.1);
    arrowShape.lineTo(0.2, -0.7);
    arrowShape.lineTo(-0.2, -0.7);
    arrowShape.lineTo(-0.2, 0.1);
    arrowShape.lineTo(-0.5, 0.1);
    arrowShape.closePath();

    this.intentArrowA = new THREE.Mesh(
      new THREE.ShapeGeometry(arrowShape),
      new THREE.MeshBasicMaterial({
        color: 0x4cc9f0,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
      })
    );
    this.intentArrowA.rotation.x = -Math.PI / 2;
    this.intentArrowA.visible = false;
    this.groundIndicators.add(this.intentArrowA);

    this.intentRingB = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.85, 24),
      new THREE.MeshBasicMaterial({
        color: 0xff9f1c,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
      })
    );
    this.intentRingB.rotation.x = -Math.PI / 2;
    this.intentRingB.visible = false;
    this.groundIndicators.add(this.intentRingB);
  }

  /** 根据本帧触发的逻辑事件激活弹性形变（Squash & Stretch） */
  handleEvents(events: ReadonlyArray<SimEvent>): void {
    for (const ev of events) {
      if (ev.type === 'JUMP_START' || ev.type === 'SPRING_LAUNCH') {
        this.squashScale.set(0.84, 1.24, 0.84);
      } else if (ev.type === 'GROUND_POUND_IMPACT') {
        this.squashScale.set(1.32, 0.68, 1.32);
      } else if (ev.type === 'DASH_START') {
        this.squashScale.set(1.18, 0.72, 1.18);
      }
    }
  }

  update(state: SharedBallState, dt: number): void {
    const r = GAME_CONSTANTS.BALL_VISUAL_RADIUS;
    const worldZ = -state.z;

    // 主体跟随逻辑坐标
    this.root.position.set(state.x, state.y, worldZ);

    // 外球绕 X 轴向前滚动（朝 -Z 滚进）
    const dz = Math.max(0, state.z - this.lastZ);
    this.lastZ = state.z;
    this.outerShellGroup.rotation.x -= dz / r;

    // 变道侧倾角
    const targetRollZ = THREE.MathUtils.clamp(-state.vx * 0.032, -0.35, 0.35);
    this.outerShellGroup.rotation.z +=
      (targetRollZ - this.outerShellGroup.rotation.z) * Math.min(1, dt * 14);

    // 弹性缩放缓慢回弹到目标姿态
    const targetSy = state.action === 'DASH' ? 0.66 : 1.0;
    const targetSxz = state.action === 'DASH' ? 1.16 : 1.0;
    this.squashScale.x += (targetSxz - this.squashScale.x) * Math.min(1, dt * 11);
    this.squashScale.y += (targetSy - this.squashScale.y) * Math.min(1, dt * 11);
    this.squashScale.z += (targetSxz - this.squashScale.z) * Math.min(1, dt * 11);
    this.outerShellGroup.scale.copy(this.squashScale);
    this.outerShellGroup.position.y = r * this.squashScale.y;

    // 黄金疾风球 / 受击闪烁材质状态
    if (state.goldenTimer > 0) {
      for (const mat of this.shellTintedMaterials) {
        mat.emissive.setHex(0xffb703);
        mat.emissiveIntensity = 0.55;
        mat.opacity = 0.48;
      }
      this.seamRingMat.color.setHex(0xffd166);
      this.seamRingMat.opacity = 0.75;
      this.root.visible = true;
    } else {
      for (const mat of this.shellTintedMaterials) {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
        mat.opacity = 0.34;
      }
      this.seamRingMat.color.setHex(0xffffff);
      this.seamRingMat.opacity = 0.32;
      this.root.visible =
        state.invincibleTimer <= 0 || Math.floor(state.invincibleTimer * 18) % 2 === 0;
    }

    // 球内双仓鼠独立奔跑节奏动画
    this.runCycle += dt * state.speed * 0.95;
    this.hamsterA.position.y = this.hamsterBaseY + Math.abs(Math.sin(this.runCycle)) * 0.08;
    this.hamsterA.rotation.z = THREE.MathUtils.clamp(-state.vx * 0.045, -0.4, 0.4);

    const bBounce = state.grounded
      ? Math.abs(Math.cos(this.runCycle)) * 0.08
      : state.action === 'FAST_FALL'
        ? -0.05
        : 0.14;
    this.hamsterB.position.y = this.hamsterBaseY + bBounce;
    this.hamsterB.scale.y = state.action === 'FAST_FALL' ? 0.78 : 1.0;

    // 地面无语音意图提示同步
    this.intentArrowA.visible = state.intentATimer > 0;
    if (this.intentArrowA.visible) {
      const targetX = state.targetLane * GAME_CONSTANTS.LANE_WIDTH;
      this.intentArrowA.position.set(targetX, 0.05, worldZ - 4.2);
    }

    this.intentRingB.visible = !state.grounded || state.intentBActive;
    if (this.intentRingB.visible) {
      this.intentRingB.position.set(state.x, 0.05, worldZ);
      const pulse = state.action === 'FAST_FALL' ? 1.35 : 0.9 + Math.min(0.45, state.y * 0.12);
      this.intentRingB.scale.set(pulse, pulse, 1);
    }
  }
}
