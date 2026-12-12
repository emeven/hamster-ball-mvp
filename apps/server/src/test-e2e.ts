import assert from 'node:assert/strict';
import { Client } from '@colyseus/sdk';
import { startHamsterServer } from './index';

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function enterByCode(baseUrl: string, roomCode: string, nickname: string) {
  const res = await fetch(`${baseUrl}/api/room/enter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomCode, nickname }),
  });
  return { status: res.status, data: (await res.json()) as any };
}

async function runE2E(): Promise<void> {
  const server = await startHamsterServer(0);
  const httpUrl = `http://127.0.0.1:${server.port}`;
  const wsUrl = `ws://127.0.0.1:${server.port}`;

  try {
    console.log(`[E2E] Server started at ${httpUrl}`);

    // 1. 玩家 1 输入房号 H7K9（自动创建房间并分配为 A）
    const p1Res = await enterByCode(httpUrl, 'h7k9', '布丁鼠');
    assert.equal(p1Res.status, 200);
    assert.equal(p1Res.data.created, true);
    assert.equal(p1Res.data.roomCode, 'H7K9');

    const sdk1 = new Client(wsUrl);
    const room1 = await sdk1.consumeSeatReservation(p1Res.data.reservation);

    // 2. 玩家 2 输入相同房号 H7K9（自动加入同一房间并分配为 B）
    const p2Res = await enterByCode(httpUrl, 'H7K9', '瓜子鼠');
    assert.equal(p2Res.status, 200);
    assert.equal(p2Res.data.created, false);
    assert.equal(p2Res.data.roomCode, 'H7K9');

    const sdk2 = new Client(wsUrl);
    const room2 = await sdk2.consumeSeatReservation(p2Res.data.reservation);
    assert.equal(room1.roomId, room2.roomId);

    // 3. 第 3 名玩家尝试输入同一房号 -> 必须返回 409 ROOM_FULL
    const p3Res = await enterByCode(httpUrl, 'H7K9', '路人鼠');
    assert.equal(p3Res.status, 409);
    assert.equal(p3Res.data.code, 'ROOM_FULL');
    console.log('[E2E] 1~3 通过：同房号 2 人配对成功，第 3 人被准确拒绝 (ROOM_FULL)');

    await sleep(120);

    // 4. 校验角色分配与互换 A/B 职责
    const state1 = room1.state as any;
    const role1Before = state1.players.get(room1.sessionId)?.role;
    const role2Before = state1.players.get(room2.sessionId)?.role;
    assert.equal(role1Before, 'A');
    assert.equal(role2Before, 'B');

    room1.send('swap_roles');
    await sleep(120);

    const role1After = state1.players.get(room1.sessionId)?.role;
    const role2After = state1.players.get(room2.sessionId)?.role;
    assert.equal(role1After, 'B');
    assert.equal(role2After, 'A');
    console.log('[E2E] 4 通过：大厅角色互换生效（玩家1->B，玩家2->A）');

    // 5. 双方点击准备 -> 触发 3 秒倒计时 -> 进入 RUNNING
    room1.send('toggle_ready');
    room2.send('toggle_ready');
    await sleep(150);
    assert.equal(state1.phase, 'COUNTDOWN');
    assert.ok(state1.mapSeed > 0, 'mapSeed 必须已下发');

    // 等待倒计时结束进入 RUNNING
    for (let i = 0; i < 40; i++) {
      if (state1.phase === 'RUNNING') break;
      await sleep(100);
    }
    assert.equal(state1.phase, 'RUNNING', '倒计时结束后房间应进入 RUNNING');
    console.log(`[E2E] 5 通过：双人准备后顺利进入 RUNNING，共享 mapSeed=${state1.mapSeed}`);

    // 6. 此时 room2 是 A（水平），room1 是 B（弹跳）：同时发送各自轴输入并验证双端权威同步
    room2.send('input_a', { seq: 1, laneDelta: 1, dashPressed: false });
    room1.send('input_b', { seq: 1, jumpPressed: true, jumpHeld: true, fastFallPressed: false });
    await sleep(220);

    const ball1 = (room1.state as any).ball;
    const ball2 = (room2.state as any).ball;

    assert.ok(ball1.z > 2, `期望 z > 2，实际 ${ball1.z}`);
    assert.equal(ball1.targetLane, 1, '玩家 A 向右变道应使 targetLane === 1');
    assert.ok(ball1.x > 0.5, `期望 x > 0.5，实际 ${ball1.x}`);
    assert.ok(ball1.y > 0.3, `期望玩家 B 起跳使 y > 0.3，实际 ${ball1.y}`);
    assert.equal(ball1.targetLane, ball2.targetLane, '双端球体目标轨道应完全一致');
    assert.ok(Math.abs(ball1.z - ball2.z) < 1.5, '双端球体前进里程应保持同步');
    console.log(
      `[E2E] 6 通过：双人分轴控制同步成功 (z=${ball1.z.toFixed(2)}, x=${ball1.x.toFixed(2)}, y=${ball1.y.toFixed(2)}, lane=${ball1.targetLane})`
    );

    await room1.leave();
    await room2.leave();
  } finally {
    await server.close();
  }

  console.log('[E2E] 全部 6 项核心联机测试通过！');
}

runE2E().catch((err) => {
  console.error('[E2E] 测试失败:', err);
  process.exit(1);
});
