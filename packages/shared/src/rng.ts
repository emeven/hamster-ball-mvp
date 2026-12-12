/**
 * Mulberry32 确定性伪随机数生成器。
 * 前后端传入相同 mapSeed 后，可保证跨浏览器与 Node.js 生成完全一致的地图积木序列。
 */
export class SeededRNG {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** 返回 [0, 1) 浮点随机数 */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** 按权重从候选列表中确定性抽取一项 */
  pickWeighted<T>(items: ReadonlyArray<{ item: T; weight: number }>): T {
    let total = 0;
    for (const entry of items) {
      total += Math.max(0, entry.weight);
    }
    if (total <= 0) {
      return items[0].item;
    }
    let roll = this.next() * total;
    for (const entry of items) {
      roll -= Math.max(0, entry.weight);
      if (roll <= 0) {
        return entry.item;
      }
    }
    return items[items.length - 1].item;
  }
}
