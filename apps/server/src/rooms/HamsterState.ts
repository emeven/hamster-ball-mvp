import { MapSchema, Schema, type } from '@colyseus/schema';
import type { BallActionState, PlayerRole, RoomPhase, SharedBallState } from '@hamster/shared';

export class PlayerSeatSchema extends Schema {
  @type('string') sessionId: string = '';
  @type('string') nickname: string = '仓鼠玩家';
  @type('string') role: PlayerRole = 'A';
  @type('boolean') ready: boolean = false;
  @type('boolean') connected: boolean = true;
}

export class BallSyncSchema extends Schema {
  @type('number') z: number = 0;
  @type('number') speed: number = 18;
  @type('int8') targetLane: number = 0;
  @type('number') x: number = 0;
  @type('number') vx: number = 0;
  @type('number') y: number = 0;
  @type('number') vy: number = 0;
  @type('boolean') grounded: boolean = true;
  @type('string') action: BallActionState = 'ROLL';
  @type('uint8') shield: number = 3;
  @type('uint32') nuts: number = 0;
  @type('uint8') synergy: number = 0;
  @type('uint32') score: number = 0;
  @type('uint16') comboCount: number = 0;
  @type('boolean') alive: boolean = true;
  @type('number') invincibleTimer: number = 0;
  @type('number') goldenTimer: number = 0;
  @type('int8') intentADirection: number = 0;
  @type('number') intentATimer: number = 0;
  @type('boolean') intentBActive: boolean = false;
  @type('uint32') lastAckSeqA: number = 0;
  @type('uint32') lastAckSeqB: number = 0;

  syncFromShared(src: SharedBallState): void {
    this.z = Number(src.z.toFixed(3));
    this.speed = Number(src.speed.toFixed(2));
    this.targetLane = src.targetLane;
    this.x = Number(src.x.toFixed(3));
    this.vx = Number(src.vx.toFixed(2));
    this.y = Number(src.y.toFixed(3));
    this.vy = Number(src.vy.toFixed(2));
    this.grounded = src.grounded;
    this.action = src.action;
    this.shield = src.shield;
    this.nuts = src.nuts;
    this.synergy = Math.floor(src.synergy);
    this.score = src.score;
    this.comboCount = src.comboCount;
    this.alive = src.alive;
    this.invincibleTimer = Number(src.invincibleTimer.toFixed(2));
    this.goldenTimer = Number(src.goldenTimer.toFixed(2));
    this.intentADirection = src.intentADirection;
    this.intentATimer = Number(src.intentATimer.toFixed(2));
    this.intentBActive = src.intentBActive;
    this.lastAckSeqA = src.lastAckSeqA;
    this.lastAckSeqB = src.lastAckSeqB;
  }
}

export class HamsterRoomState extends Schema {
  @type('string') roomCode: string = '';
  @type('string') phase: RoomPhase = 'LOBBY';
  @type('string') biomeId: string = 'mini_cheese_town';
  @type('uint32') mapSeed: number = 0;
  @type('number') countdownSec: number = 0;
  @type('string') pausedReason: string = '';
  @type({ map: PlayerSeatSchema }) players = new MapSchema<PlayerSeatSchema>();
  @type(BallSyncSchema) ball = new BallSyncSchema();
}
