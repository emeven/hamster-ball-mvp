import type { PlayerAInput, PlayerBInput, PlayerRole } from '@hamster/shared';

/**
 * 双人输入采集器：
 * - 同屏本地模式：A 使用 A/D 或 ←/→ + Shift，B 使用 Space/W/↑ + S/↓
 * - 联机单角色模式：按分配的 PlayerRole 支持键盘与手机触屏手势（左/右滑变道、上滑/点按跳跃、下滑下砸）
 */
export class DualInputController {
  private seqA = 0;
  private seqB = 0;

  private pendingLaneDelta: -1 | 0 | 1 = 0;
  private pendingDash = false;
  private pendingJump = false;
  private jumpHeld = false;
  private pendingFastFall = false;

  private touchStartX = 0;
  private touchStartY = 0;
  private activeRole: PlayerRole | 'BOTH' = 'BOTH';

  constructor(target: Window = window) {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('touchstart', this.onTouchStart, { passive: true });
    target.addEventListener('touchend', this.onTouchEnd, { passive: true });
  }

  setActiveRole(role: PlayerRole | 'BOTH'): void {
    this.activeRole = role;
  }

  /** 每个固定物理步（60Hz）消费一次脉冲输入 */
  consumeInputA(): PlayerAInput {
    const laneDelta = this.pendingLaneDelta;
    const dashPressed = this.pendingDash;
    this.pendingLaneDelta = 0;
    this.pendingDash = false;
    if (laneDelta !== 0 || dashPressed) {
      this.seqA += 1;
    }
    return { seq: this.seqA, laneDelta, dashPressed };
  }

  consumeInputB(): PlayerBInput {
    const jumpPressed = this.pendingJump;
    const fastFallPressed = this.pendingFastFall;
    this.pendingJump = false;
    this.pendingFastFall = false;
    if (jumpPressed || fastFallPressed) {
      this.seqB += 1;
    }
    return {
      seq: this.seqB,
      jumpPressed,
      jumpHeld: this.jumpHeld,
      fastFallPressed,
    };
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.repeat) return;

    const allowA = this.activeRole === 'BOTH' || this.activeRole === 'A';
    const allowB = this.activeRole === 'BOTH' || this.activeRole === 'B';

    if (allowA) {
      if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
        this.pendingLaneDelta = -1;
      } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
        this.pendingLaneDelta = 1;
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.pendingDash = true;
      }
    }

    if (allowB) {
      if (e.code === 'Space' || e.code === 'KeyW' || e.code === 'ArrowUp') {
        e.preventDefault();
        this.pendingJump = true;
        this.jumpHeld = true;
      } else if (e.code === 'KeyS' || e.code === 'ArrowDown') {
        this.pendingFastFall = true;
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space' || e.code === 'KeyW' || e.code === 'ArrowUp') {
      this.jumpHeld = false;
    }
  };

  private onTouchStart = (e: TouchEvent): void => {
    if (e.touches.length === 0) return;
    this.touchStartX = e.touches[0].clientX;
    this.touchStartY = e.touches[0].clientY;
    if (this.activeRole === 'B') {
      this.pendingJump = true;
      this.jumpHeld = true;
    }
  };

  private onTouchEnd = (e: TouchEvent): void => {
    this.jumpHeld = false;
    if (e.changedTouches.length === 0) return;
    const dx = e.changedTouches[0].clientX - this.touchStartX;
    const dy = e.changedTouches[0].clientY - this.touchStartY;
    const threshold = 28;

    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > threshold) {
      if (this.activeRole === 'BOTH' || this.activeRole === 'A') {
        this.pendingLaneDelta = dx > 0 ? 1 : -1;
      }
    } else if (dy > threshold) {
      if (this.activeRole === 'A') {
        this.pendingDash = true;
      } else {
        this.pendingFastFall = true;
      }
    } else if (dy < -threshold) {
      if (this.activeRole === 'BOTH' || this.activeRole === 'B') {
        this.pendingJump = true;
      }
    }
  };

  dispose(target: Window = window): void {
    target.removeEventListener('keydown', this.onKeyDown);
    target.removeEventListener('keyup', this.onKeyUp);
    target.removeEventListener('touchstart', this.onTouchStart);
    target.removeEventListener('touchend', this.onTouchEnd);
  }
}
