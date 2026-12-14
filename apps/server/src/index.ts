import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import cors from 'cors';
import express from 'express';
import { Server } from '@colyseus/core';
import { matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { HamsterRoom } from './rooms/HamsterRoom';
import {
  ROOM_NAME,
  RoomCodeError,
  enterRoomByCode,
  getPendingRoomLockCount,
} from './roomCodeService';

export interface StartedHamsterServer {
  port: number;
  gameServer: Server;
  httpServer: http.Server;
  close: () => Promise<void>;
}

export async function startHamsterServer(
  port = Number(process.env.PORT ?? 2567)
): Promise<StartedHamsterServer> {
  const app = express();
  app.use(cors());
  app.use(express.json());
  createRequire(import.meta.url)('./rooms.cjs')(app);

  app.get('/health', (_req, res) => {
    void matchMaker
      .query({ name: ROOM_NAME })
      .then((rooms) => {
        res.json({
          ok: true,
          service: 'hamster-ball-colyseus',
          roomType: ROOM_NAME,
          activeRooms: rooms.length,
          pendingLocks: getPendingRoomLockCount(),
        });
      })
      .catch(() => {
        res.json({
          ok: true,
          service: 'hamster-ball-colyseus',
          roomType: ROOM_NAME,
          activeRooms: -1,
          pendingLocks: getPendingRoomLockCount(),
        });
      });
  });

  // 核心房号入房接口：两名玩家输入相同房号后自动匹配到同一局
  app.post('/api/room/enter', async (req, res) => {
    try {
      const result = await enterRoomByCode({
        roomCode: String(req.body?.roomCode ?? ''),
        nickname: typeof req.body?.nickname === 'string' ? req.body.nickname : undefined,
        biomeSequence: Array.isArray(req.body?.biomeSequence)
          ? req.body.biomeSequence
          : undefined,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof RoomCodeError) {
        res.status(err.statusCode).json({ code: err.code, message: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : '服务器内部错误';
      res.status(500).json({ code: 'INTERNAL_ERROR', message });
    }
  });

  // 单端口公网部署：若已构建前端产物，则同源托管 Three.js 页面，自动共享 HTTPS / WSS 入口
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const clientDistDir = path.resolve(currentDir, '../../client/dist');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('/', (_req, res) => {
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const gameServer = new Server({
    transport: new WebSocketTransport({
      server: httpServer,
    }),
  });

  gameServer.define(ROOM_NAME, HamsterRoom);
  await gameServer.listen(port);

  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  return {
    port: actualPort,
    gameServer,
    httpServer,
    close: async () => {
      await gameServer.gracefullyShutdown(false);
    },
  };
}

// 作为独立进程直接启动
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 2567);
  startHamsterServer(port)
    .then((srv) => {
      console.log(`[HamsterServer] Colyseus WebSocket + Room API listening on http://localhost:${srv.port}`);
    })
    .catch((err) => {
      console.error('[HamsterServer] Failed to start:', err);
      process.exit(1);
    });
}
