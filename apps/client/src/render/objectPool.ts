import * as THREE from 'three';

/**
 * 通用 Three.js 对象池：
 * 无尽跑酷中跑道段与障碍物高速生成回收，使用对象池复用 Mesh 与 Geometry，
 * 避免每 3 秒频繁创建/销毁 GPU 资源造成画面掉帧。
 */
export class ObjectPool<T extends THREE.Object3D> {
  private readonly freeList: T[] = [];
  private readonly factory: () => T;
  private readonly resetFn?: (item: T) => void;
  private createdCount = 0;
  private inUseCount = 0;

  constructor(factory: () => T, prewarmCount = 0, resetFn?: (item: T) => void) {
    this.factory = factory;
    this.resetFn = resetFn;
    for (let i = 0; i < prewarmCount; i++) {
      const obj = this.factory();
      this.createdCount++;
      obj.visible = false;
      this.freeList.push(obj);
    }
  }

  acquire(): T {
    let obj = this.freeList.pop();
    if (!obj) {
      obj = this.factory();
      this.createdCount++;
    }
    this.inUseCount++;
    obj.visible = true;
    this.resetFn?.(obj);
    return obj;
  }

  release(obj: T): void {
    obj.visible = false;
    obj.removeFromParent();
    this.freeList.push(obj);
    this.inUseCount = Math.max(0, this.inUseCount - 1);
  }

  getStats(): { created: number; inUse: number; free: number } {
    return {
      created: this.createdCount,
      inUse: this.inUseCount,
      free: this.freeList.length,
    };
  }
}
