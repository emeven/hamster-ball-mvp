import { matchMaker } from '@colyseus/core';

export const ROOM_NAME = 'hamster_ball';

export class RoomCodeError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: 'INVALID_ROOM_CODE' | 'ROOM_FULL' | 'MATCH_IN_PROGRESS',
    message: string
  ) {
    super(message);
    this.name = 'RoomCodeError';
  }
}

export function normalizeRoomCode(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6);
}

/**
 * 按 roomCode 分桶的内存异步互斥锁：
 * 确保两名玩家在同一毫秒提交相同房号时串行化处理，
 * 第 1 位原子创建房间，第 2 位准确加入同一房间，第 3 位明确返回 ROOM_FULL。
 */
const codeLocks = new Map<string, Promise<void>>();

export function getPendingRoomLockCount(): number {
  return codeLocks.size;
}

async function withRoomCodeLock<T>(roomCode: string, task: () => Promise<T>): Promise<T> {
  const prev = codeLocks.get(roomCode) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  codeLocks.set(roomCode, chained);

  await prev;
  try {
    return await task();
  } finally {
    release();
    if (codeLocks.get(roomCode) === chained) {
      codeLocks.delete(roomCode);
    }
  }
}

export interface EnterRoomRequest {
  roomCode: string;
  nickname?: string;
  biomeSequence?: string[];
}

export interface EnterRoomResponse {
  roomCode: string;
  created: boolean;
  reservation: unknown;
}

/**
 * 房号驱动的“无则建房、有则加入”核心入口：
 * 返回 Colyseus SeatReservation，前端直接调用 client.consumeSeatReservation(reservation) 即可建立 WebSocket。
 */
export async function enterRoomByCode(req: EnterRoomRequest): Promise<EnterRoomResponse> {
  const roomCode = normalizeRoomCode(req.roomCode ?? '');
  if (roomCode.length < 4 || roomCode.length > 6) {
    throw new RoomCodeError(
      400,
      'INVALID_ROOM_CODE',
      '房间号需为 4~6 位字母或数字组合（如 H7K9）'
    );
  }

  const nickname = (req.nickname ?? '').trim().slice(0, 14) || '仓鼠玩家';

  return withRoomCodeLock(roomCode, async () => {
    const existing = await matchMaker.getRoomById(roomCode);

    if (existing) {
      if (existing.clients >= existing.maxClients) {
        throw new RoomCodeError(
          409,
          'ROOM_FULL',
          `房间 ${roomCode} 已满（${existing.clients}/${existing.maxClients}），请更换房号`
        );
      }
      if (existing.locked) {
        throw new RoomCodeError(
          409,
          'MATCH_IN_PROGRESS',
          `房间 ${roomCode} 正在跑酷中，暂无法加入`
        );
      }

      const reservation = await matchMaker.reserveSeatFor(existing, { nickname });
      return { roomCode, created: false, reservation };
    }

    const createdRoom = await matchMaker.createRoom(ROOM_NAME, {
      roomCode,
      biomeSequence: req.biomeSequence,
    });
    const reservation = await matchMaker.reserveSeatFor(createdRoom, { nickname });
    return { roomCode, created: true, reservation };
  });
}
