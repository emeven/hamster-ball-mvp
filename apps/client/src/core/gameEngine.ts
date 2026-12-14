import { PerformancePanel } from './performancePanel';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  GAME_CONSTANTS,
  type BiomeConfig,
  type SharedBallState,
  type SimEvent,
} from '@hamster/shared';
import { DualInputController } from '../input/inputController';
import type { RoomTransport } from '../net/roomTransport';
import type { AssetManager } from '../render/assetManager';
import { BallRenderer } from '../render/ballRenderer';
import { ChunkRenderer } from '../render/chunkRenderer';
import { MiniCheeseTownThemeFactory } from '../render/themes/cheeseTownTheme';
import { ThemeRegistry } from '../render/themes/themeFactory';

export interface EngineCallbacks {
  onHudUpdate?: (state: SharedBallState, biome: BiomeConfig) => void;
  onSimEvents?: (events: ReadonlyArray<SimEvent>) => void;
  onGameOver?: (finalState: SharedBallState) => void;
}

const BIOME_BACKDROP_URLS: Record<string, string> = {
  mini_cheese_town: '/assets/backgrounds/mini_cheese_town_sky.webp',
};

const BACKDROP_DISTANCE = 225;
const BACKDROP_ASPECT = 16 / 9;

/**
 * Three.js 前端游戏引擎核心：
 * - 固定 60Hz 物理步进累加器（与服务端保持一致步长）
 * - 自动随当前 BiomeConfig 切换天空、雾效与光照配色（支持后续多气候区无缝过渡）
 * - PBR 色调映射 + RoomEnvironment 环境光贴图，还原 GLB 材质细节与金属高光
 * - 动态追尾相机：横向柔和跟随 + 速度 FOV 拉伸 + 受击/下砸镜头震动
 */
export class GameEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly ambientLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly skyBackdropMat: THREE.MeshBasicMaterial;
  private readonly skyBackdropMesh: THREE.Mesh;
  private skyBackdropTex: THREE.Texture | null = null;

  private readonly themeRegistry = new ThemeRegistry();
  private readonly chunkRenderer: ChunkRenderer;
  private readonly ballRenderer: BallRenderer;
  private readonly input = new DualInputController();

  private transport: RoomTransport | null = null;
  private callbacks: EngineCallbacks;

  private readonly performancePanel = new PerformancePanel();
  private nextHudMs = 0;
  private playing = false;
  private rafId = 0;
  private lastFrameMs = 0;
  private accumulator = 0;
  private running = false;
  private activeBiomeId = '';
  private cameraShake = 0;

  constructor(
    container: HTMLElement,
    callbacks: EngineCallbacks = {},
    assets?: AssetManager
  ) {
    this.callbacks = callbacks;

    // 注册 MVP 生态区美术工厂；后续新地图只需在此追加 register()
    this.themeRegistry.register(new MiniCheeseTownThemeFactory(assets));
    this.chunkRenderer = new ChunkRenderer(this.themeRegistry);
    this.ballRenderer = new BallRenderer(assets);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // PBR 环境反射贴图（让仓鼠球、铜质护目镜、黄金坚果与能量核心呈现立体高光）
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(
      62,
      container.clientWidth / container.clientHeight,
      0.1,
      260
    );

    this.ambientLight = new THREE.HemisphereLight(0xfff6e0, 0x8d6e63, 1.0);
    this.scene.add(this.ambientLight);

    this.sunLight = new THREE.DirectionalLight(0xffd57a, 1.45);
    this.sunLight.position.set(14, 26, 18);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.scene.add(this.chunkRenderer.root);
    this.scene.add(this.ballRenderer.root);
    this.scene.add(this.ballRenderer.groundIndicators);

    // 远景全景天空幕布（不受雾效遮灰、不写入深度，随仓鼠球前进并带轻柔视差）
    this.skyBackdropMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      fog: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.skyBackdropMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      this.skyBackdropMat
    );
    this.skyBackdropMesh.renderOrder = -100;
    this.skyBackdropMesh.frustumCulled = false;
    this.skyBackdropMesh.visible = false;
    this.scene.add(this.skyBackdropMesh);

    window.addEventListener('resize', this.onResize);
    (window as any).__HAMSTER_METRICS__ = () => ({
      ...this.performancePanel.metrics(),
      ...this.transport?.metrics?.(performance.now()),
      targetLane: this.transport?.state.targetLane ?? 0,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      ...this.chunkRenderer.getStats(),
      ballZ: this.transport?.state.z ?? 0,
      ballY: this.transport?.state.y ?? 0,
      ballX: this.transport?.state.x ?? 0,
      shield: this.transport?.state.shield ?? 0,
      mode: this.transport?.session.mode ?? 'NONE',
    });
  }

  startSession(transport: RoomTransport): void {
    this.transport?.disconnect();
    this.chunkRenderer.clearAll();
    this.transport = transport;
    this.input.setActiveRole(transport.session.localRole);
    this.activeBiomeId = '';
    this.accumulator = 0;
    this.running = true;

    this.applyBiomeAtmosphere(transport.getCurrentBiome());
    this.chunkRenderer.syncChunks(transport.activeChunks, 0);
    this.ballRenderer.update(transport.state, 0);

    if (!this.rafId) {
      this.lastFrameMs = performance.now();
      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  restartCurrentSession(): void {
    if (!this.transport) return;
    this.chunkRenderer.clearAll();
    this.transport.restart();
    this.accumulator = 0;
    this.running = true;
  }

  setLocalRole(role: 'A' | 'B' | 'BOTH'): void {
    this.input.setActiveRole(role);
  }

  private loop = (nowMs: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const rawMs = nowMs - this.lastFrameMs;
    const frameDt = Math.max(0, Math.min(0.05, rawMs / 1000));
    this.lastFrameMs = nowMs;

    if (!this.transport) return;

    const active = this.running && this.transport.isSimActive();
    let inputAt: number | null = null;
    if (active !== this.playing) {
      this.playing = active;
      this.nextHudMs = this.accumulator = 0;
      if (!active) this.input.reset();
    }
    if (active) {
      this.accumulator += frameDt;
      const fixedDt = GAME_CONSTANTS.FIXED_DT;
      const frameEvents: SimEvent[] = [];

      // Send and predict B's press on this display frame even at 90/120 Hz.
      // Borrow at most one tick and repay it before simulating another one.
      while (this.accumulator >= fixedDt || (this.accumulator > 0 && this.input.verticalImpulseAt !== null)) {
        inputAt ??= this.input.verticalImpulseAt;
        const inputA = this.input.consumeInputA();
        const inputB = this.input.consumeInputB();
        const events = this.transport.step(inputA, inputB, fixedDt);
        frameEvents.push(...events);
        this.accumulator -= fixedDt;
      }

      if (frameEvents.length > 0) {
        this.ballRenderer.handleEvents(frameEvents);
        this.callbacks.onSimEvents?.(frameEvents);

        for (const ev of frameEvents) {
          if (ev.type === 'SHIELD_HIT') this.cameraShake = 0.42;
          else if (ev.type === 'GROUND_POUND_IMPACT') this.cameraShake = 0.18;
          else if (ev.type === 'GAME_OVER') {
            if (this.transport.session.mode === 'LOCAL') {
              this.running = false;
            }
            this.callbacks.onGameOver?.(this.transport.state);
          }
        }
      }
    }

    // A slow display should not make forward travel run at half speed.
    if (active) {
      this.transport.renderFrame?.(performance.now(), Math.max(0, Math.min(rawMs / 1000, 0.25)), this.accumulator);
    }
    const biome = this.transport.getCurrentBiome();
    if (biome.id !== this.activeBiomeId) {
      this.applyBiomeAtmosphere(biome);
    }

    this.chunkRenderer.syncChunks(this.transport.activeChunks, frameDt);
    this.ballRenderer.update(this.transport.state, frameDt);
    this.updateCamera(this.transport.state, frameDt);
    if (nowMs >= this.nextHudMs) {
      this.callbacks.onHudUpdate?.(this.transport.state, biome);
      this.nextHudMs = nowMs + 1000 / 15;
    }

    this.renderer.render(this.scene, this.camera);
    this.performancePanel.update(rawMs, performance.now(), this.transport, this.renderer.info.render.calls, inputAt);
  };

  private applyBiomeAtmosphere(biome: BiomeConfig): void {
    this.activeBiomeId = biome.id;
    this.scene.background = new THREE.Color(biome.palette.skyHex);
    this.scene.fog = new THREE.Fog(
      biome.palette.fogHex,
      biome.palette.fogNear,
      biome.palette.fogFar
    );
    this.ambientLight.color.set(biome.palette.ambientHex);
    this.sunLight.color.set(biome.palette.sunHex);
    this.loadBiomeBackdrop(biome.id);
  }

  private loadBiomeBackdrop(biomeId: string): void {
    const url = BIOME_BACKDROP_URLS[biomeId];
    if (!url) {
      this.skyBackdropMesh.visible = false;
      return;
    }

    this.textureLoader.load(
      url,
      (tex) => {
        if (this.activeBiomeId !== biomeId) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        this.skyBackdropTex?.dispose();
        this.skyBackdropTex = tex;
        this.skyBackdropMat.map = tex;
        this.skyBackdropMat.needsUpdate = true;
        this.skyBackdropMesh.visible = true;
        this.updateSkyBackdrop();
      },
      undefined,
      () => {
        this.skyBackdropMesh.visible = false;
      }
    );
  }

  private updateSkyBackdrop(): void {
    if (!this.skyBackdropMesh.visible) return;

    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const visibleH = 2 * BACKDROP_DISTANCE * Math.tan(fovRad * 0.5);
    const visibleW = visibleH * this.camera.aspect;

    // 保持 16:9 原始比例不拉伸，同时覆盖任意屏宽与高视野天空
    const width = Math.max(visibleW * 1.18, 310);
    const height = width / BACKDROP_ASPECT;
    this.skyBackdropMesh.scale.set(width, height, 1);

    // 贴图约 28% 高度处为起司小镇远景地平线，精确对齐跑道远端消失点上方
    const horizonWorldY = 18.0;
    const centerY = horizonWorldY + height * 0.2;

    this.skyBackdropMesh.position.set(
      this.camera.position.x * 0.84,
      centerY,
      this.camera.position.z - BACKDROP_DISTANCE
    );
  }

  private updateCamera(state: SharedBallState, dt: number): void {
    const worldZ = -state.z;
    const targetCamX = state.x * 0.58;
    const targetCamY = 4.9 + state.y * 0.42;
    const targetCamZ = worldZ + 8.6;

    const smooth = 1 - Math.exp(-8 * dt);
    this.camera.position.x += (targetCamX - this.camera.position.x) * smooth;
    this.camera.position.y += (targetCamY - this.camera.position.y) * smooth;
    this.camera.position.z = targetCamZ;

    // 速度感动态 FOV 拉伸
    const targetFov = 62 + Math.max(0, state.speed - 18) * 0.75;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6);
      this.camera.updateProjectionMatrix();
    }

    // 受击/下砸微震动
    let shakeX = 0;
    let shakeY = 0;
    if (this.cameraShake > 0.01) {
      shakeX = (Math.random() - 0.5) * this.cameraShake;
      shakeY = (Math.random() - 0.5) * this.cameraShake;
      this.cameraShake *= Math.exp(-9 * dt);
    }

    this.camera.lookAt(
      state.x * 0.45 + shakeX,
      1.35 + state.y * 0.35 + shakeY,
      worldZ - 14
    );

    // 平行光阴影跟随仓鼠球向前移动
    this.sunLight.position.set(state.x + 14, 24, worldZ + 16);
    this.sunLight.target.position.set(state.x, 0, worldZ - 10);
    this.updateSkyBackdrop();
  }

  private onResize = (): void => {
    const parent = this.renderer.domElement.parentElement;
    if (!parent) return;
    this.camera.aspect = parent.clientWidth / parent.clientHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(parent.clientWidth, parent.clientHeight);
    this.updateSkyBackdrop();
  };

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.performancePanel.dispose();
    this.input.dispose();
    this.transport?.disconnect();
    this.skyBackdropTex?.dispose();
    this.skyBackdropMesh.geometry.dispose();
    this.skyBackdropMat.dispose();
    this.envRT.dispose();
    this.renderer.dispose();
  }
}
