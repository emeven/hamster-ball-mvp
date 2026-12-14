import assert from 'node:assert/strict';
import net from 'node:net';
import { Client } from '@colyseus/sdk';
import { startHamsterServer } from './index';

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function postEnter(baseUrl: string, roomCode: string, nickname: string) {
  const res = await fetch(`${baseUrl}/api/room/enter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomCode, nickname }),
  });
  return { status: res.status, data: (await res.json()) as any };
}

/**
 * 轻量级 TCP 延迟/抖动故障注入代理（模拟公网 RTT 与抖动，无需 root 权限）
 */
async function createLatencyProxy(
  targetPort: number,
  oneWayDelayMs: number,
  jitterMs: number
): Promise<{ port: number; dropAll: () => void; close: () => Promise<void> }> {
  const sockets = new Set<net.Socket>();
  const proxyServer = net.createServer((clientSock) => {
    sockets.add(clientSock);
    const upstream = net.connect(targetPort, '127.0.0.1');
    sockets.add(upstream);

    const forwardWithDelay = (src: net.Socket, dst: net.Socket) => {
      // TCP delivers bytes in order, even when network delay varies.
      let previousDue = 0;
      src.on('data', (chunk) => {
        const delay = Math.max(0, oneWayDelayMs + (Math.random() * 2 - 1) * jitterMs);
        const now = Date.now();
        previousDue = Math.max(previousDue, now + Math.round(delay));
        setTimeout(() => {
          if (!dst.destroyed) dst.write(chunk);
        }, previousDue - now);
      });
    };

    forwardWithDelay(clientSock, upstream);
    forwardWithDelay(upstream, clientSock);

    const cleanup = () => {
      clientSock.destroy();
      upstream.destroy();
      sockets.delete(clientSock);
      sockets.delete(upstream);
    };
    clientSock.on('error', cleanup);
    upstream.on('error', cleanup);
    clientSock.on('close', cleanup);
    upstream.on('close', cleanup);
  });

  await new Promise<void>((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
  const addr = proxyServer.address() as net.AddressInfo;
  return {
    port: addr.port,
    dropAll: () => {
      for (const s of sockets) s.destroy();
      sockets.clear();
    },
    close: async () => {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
    },
  };
}

interface TestRecord {
  id: string;
  name: string;
  passed: boolean;
  detail: string;
}

const results: TestRecord[] = [];

async function runCase(id: string, name: string, fn: () => Promise<string>): Promise<void> {
  try {
    const detail = await fn();
    results.push({ id, name, passed: true, detail });
    console.log(`[PASS] ${id} ${name} -> ${detail}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ id, name, passed: false, detail: msg });
    console.error(`[FAIL] ${id} ${name} -> ${msg}`);
  }
}

async function main(): Promise<void> {
  const server = await startHamsterServer(0);
  const httpUrl = `http://127.0.0.1:${server.port}`;
  const wsUrl = `ws://127.0.0.1:${server.port}`;

  try {
    // TC-NET-01: 双人同毫秒并发创建同一新房号
    await runCase('TC-NET-01', '同毫秒双人抢建同一新房号（互斥锁防分裂）', async () => {
      const [r1, r2] = await Promise.all([
        postEnter(httpUrl, 'RACE1', '并发A'),
        postEnter(httpUrl, 'RACE1', '并发B'),
      ]);
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(
        [r1.data.created, r2.data.created].filter(Boolean).length,
        1,
        '必须恰好 1 人创建房间、1 人加入已有房间'
      );
      const c1 = await new Client(wsUrl).consumeSeatReservation<any>(r1.data.reservation);
      const c2 = await new Client(wsUrl).consumeSeatReservation<any>(r2.data.reservation);
      assert.equal(c1.roomId, c2.roomId, '并发入房产生了分裂房间');
      await c1.leave();
      await c2.leave();
      return `同毫秒双请求归并至同一房间 roomId=${c1.roomId}`;
    });

    // TC-NET-02: 20 并发抢 2 席位
    await runCase('TC-NET-02', '20 并发抢占同一房号（精确 2 成功 + 18 拒绝）', async () => {
      const batch = await Promise.all(
        Array.from({ length: 20 }, (_, i) => postEnter(httpUrl, 'CRWD2', `玩家${i}`))
      );
      const ok = batch.filter((r) => r.status === 200);
      const full = batch.filter((r) => r.status === 409 && r.data.code === 'ROOM_FULL');
      assert.equal(ok.length, 2, `期望 2 人成功，实际 ${ok.length}`);
      assert.equal(full.length, 18, `期望 18 人 ROOM_FULL，实际 ${full.length}`);

      const c1 = await new Client(wsUrl).consumeSeatReservation<any>(ok[0].data.reservation);
      const c2 = await new Client(wsUrl).consumeSeatReservation<any>(ok[1].data.reservation);
      assert.equal(c1.roomId, c2.roomId);
      await c1.leave();
      await c2.leave();
      return `20 并发抢房：2 成功、18 返回 409 ROOM_FULL`;
    });

    // TC-NET-03: 房号规范化与非法边界拦截
    await runCase('TC-NET-03', '房号规范化（大小写/符号）与非法房号 400 拦截', async () => {
      const bad1 = await postEnter(httpUrl, 'ab', '短号');
      const bad2 = await postEnter(httpUrl, '---!', '纯符号');
      assert.equal(bad1.status, 400);
      assert.equal(bad1.data.code, 'INVALID_ROOM_CODE');
      assert.equal(bad2.status, 400);

      const g1 = await postEnter(httpUrl, ' h7-k9 ', '鼠1');
      const g2 = await postEnter(httpUrl, 'H7K9', '鼠2');
      assert.equal(g1.status, 200);
      assert.equal(g2.status, 200);
      assert.equal(g1.data.roomCode, 'H7K9');
      assert.equal(g2.data.created, false);

      const c1 = await new Client(wsUrl).consumeSeatReservation<any>(g1.data.reservation);
      const c2 = await new Client(wsUrl).consumeSeatReservation<any>(g2.data.reservation);
      assert.equal(c1.roomId, c2.roomId);
      await c1.leave();
      await c2.leave();
      return `非法房号准确 400，变体 ' h7-k9 ' 与 'H7K9' 归一匹配成功`;
    });

    // TC-NET-04: 角色越权隔离、畸形载荷抗崩溃与 500 msg/s 洪泛防护
    await runCase('TC-NET-04', '角色跨轴越权隔离、畸形载荷抗崩溃与高频洪泛', async () => {
      const r1 = await postEnter(httpUrl, 'SEC04', '权限A');
      const r2 = await postEnter(httpUrl, 'SEC04', '权限B');
      const cA = await new Client(wsUrl).consumeSeatReservation<any>(r1.data.reservation);
      const cB = await new Client(wsUrl).consumeSeatReservation<any>(r2.data.reservation);
      cA.send('toggle_ready');
      cB.send('toggle_ready');
      for (let i = 0; i < 45 && cA.state?.phase !== 'RUNNING'; i++) await sleep(100);
      assert.equal(cA.state.phase, 'RUNNING');

      // 1. 跨轴越权：A 发 input_b 起跳，B 发 input_a 变道 -> 均应被丢弃
      cA.send('input_b', { seq: 1, jumpPressed: true, jumpHeld: true, fastFallPressed: false });
      cB.send('input_a', { seq: 1, laneDelta: 1, dashPressed: false });
      await sleep(160);
      assert.equal(cA.state.ball.targetLane, 0, 'B 越权发送 input_a 竟然改变了 targetLane');
      assert.equal(cA.state.ball.y, 0, 'A 越权发送 input_b 竟然触发了起跳');

      // 2. 畸形载荷 + 高频洪泛（500 条）
      cA.send('input_a', { seq: -99, laneDelta: 99, dashPressed: false });
      cA.send('input_a', { seq: Number.NaN, laneDelta: Number.NaN });
      cA.send('input_a', null);
      for (let i = 1; i <= 500; i++) {
        cA.send('input_a', { seq: i, laneDelta: i % 2 === 0 ? 1 : -1, dashPressed: false });
      }
      await sleep(180);
      assert.ok(
        [-1, 0, 1].includes(cA.state.ball.targetLane),
        `畸形/洪泛后轨道异常: ${cA.state.ball.targetLane}`
      );
      assert.ok(Number.isFinite(cA.state.ball.x) && Number.isFinite(cA.state.ball.z));

      await cA.leave();
      await cB.leave();
      return '跨轴越权 0 生效，畸形包与 500 条高频洪泛后房间状态稳定无 NaN';
    });

    // TC-NET-05: 真实 TCP 弱网代理注入（RTT ~200ms ± 40ms）双端收敛校验
    await runCase('TC-NET-05', '弱网故障注入（RTT 200ms ± 40ms 代理）双端权威收敛', async () => {
      const proxy = await createLatencyProxy(server.port, 100, 20); // 单程 100ms ≈ RTT 200ms
      try {
        const r1 = await postEnter(httpUrl, 'LAG05', '弱网A');
        const r2 = await postEnter(httpUrl, 'LAG05', '正常B');
        const cA = await new Client(`ws://127.0.0.1:${proxy.port}`).consumeSeatReservation<any>(
          r1.data.reservation
        );
        const cB = await new Client(wsUrl).consumeSeatReservation<any>(r2.data.reservation);

        cA.send('toggle_ready');
        cB.send('toggle_ready');
        for (let i = 0; i < 60 && cB.state?.phase !== 'RUNNING'; i++) await sleep(100);
        assert.equal(cB.state.phase, 'RUNNING');

        cA.send('input_a', { seq: 1, laneDelta: -1, dashPressed: false });
        cB.send('input_b', { seq: 1, jumpPressed: true, jumpHeld: true, fastFallPressed: false });
        await sleep(380);

        assert.equal(cA.state.ball.targetLane, -1);
        assert.equal(cB.state.ball.targetLane, -1);
        const dz = Math.abs(cA.state.ball.z - cB.state.ball.z);
        assert.ok(dz < 3.5, `弱网下双端里程差过大: dz=${dz.toFixed(2)}m`);

        await cA.leave();
        await cB.leave();
        return `RTT~200ms 下双端轨道一致 (lane=-1)，里程差 dz=${dz.toFixed(2)}m`;
      } finally {
        await proxy.close();
      }
    });

    await runCase('TC-NET-10', '同帧连续换道、重复序号与跳跃松键', async () => {
      const r1 = await postEnter(httpUrl, 'FIFO1', 'A');
      const r2 = await postEnter(httpUrl, 'FIFO1', 'B');
      const a = await new Client(wsUrl).consumeSeatReservation<any>(r1.data.reservation);
      const b = await new Client(wsUrl).consumeSeatReservation<any>(r2.data.reservation);
      try {
        a.send('toggle_ready');
        b.send('toggle_ready');
        for (let i = 0; i < 50 && a.state?.phase !== 'RUNNING'; i++) await sleep(100);
        assert.equal(a.state.phase, 'RUNNING');
        for (const [seq, laneDelta] of [[1, 1], [2, -1], [3, -1], [3, 1], [1, 1]]) {
          a.send('input_a', { seq, laneDelta, dashPressed: false });
        }
        b.send('input_b', { seq: 1, jumpPressed: true, jumpHeld: true });
        b.send('input_b', { seq: 2, jumpPressed: false, jumpHeld: false });
        await sleep(550);
        const ball = a.state.ball.toJSON();
        assert.equal(ball.lastAckSeqA, 3);
        assert.equal(ball.lastAckSeqB, 2);
        assert.equal(ball.jumpHeld, false);
        assert.ok(ball.ackTickA > 0 && ball.serverTick >= ball.ackTickA);
        assert.ok(ball.ackTickB > 0 && ball.serverTick >= ball.ackTickB);
        assert.ok(Math.abs(ball.x + 2.6) < 0.05);
        assert.equal(ball.targetLane, -1);
        return '连续输入按序执行并忽略重复、过期输入';
      } finally {
        await a.leave();
        await b.leave();
      }
    });

    // TC-NET-06: 跑酷中异常断线 -> PAUSED 广播 -> 15 秒窗口内无损重连恢复
    await runCase('TC-NET-06', '跑酷中异常断线触发 PAUSED 并于窗口内无损重连恢复', async () => {
      const dropProxy = await createLatencyProxy(server.port, 5, 0);
      try {
      const r1 = await postEnter(httpUrl, 'REC06', '稳态A');
      const r2 = await postEnter(httpUrl, 'REC06', '掉线B');
      const sdkA = new Client(wsUrl);
      const sdkB = new Client(`ws://127.0.0.1:${dropProxy.port}`);
      const cA = await sdkA.consumeSeatReservation<any>(r1.data.reservation);
      const cB = await sdkB.consumeSeatReservation<any>(r2.data.reservation);
      const reconnectToken = cB.reconnectionToken;

      cA.send('toggle_ready');
      cB.send('toggle_ready');
      for (let i = 0; i < 45 && cA.state?.phase !== 'RUNNING'; i++) await sleep(100);
      await sleep(300);
      const zBeforeDrop = cA.state.ball.z;
      const shieldBeforeDrop = cA.state.ball.shield;

      // 通过断开代理层 TCP 套接字真实模拟断网（非 consented leave）
      dropProxy.dropAll();
      for (let i = 0; i < 30 && cA.state?.phase !== 'PAUSED'; i++) await sleep(100);
      assert.equal(cA.state.phase, 'PAUSED', '搭档异常断线后房间应立即切为 PAUSED');

      await sleep(500);
      assert.ok(
        Math.abs(cA.state.ball.z - zBeforeDrop) < 2.0,
        '暂停期间仓鼠球不应继续推进'
      );

      // 恢复直连并使用 reconnectionToken 无损重连
      const cBRejoined = await new Client(wsUrl).reconnect<any>(reconnectToken);
      for (let i = 0; i < 30 && cA.state?.phase !== 'RUNNING'; i++) await sleep(100);
      assert.equal(cA.state.phase, 'RUNNING', '重连后房间应自动恢复 RUNNING');
      assert.equal(cBRejoined.state.ball.shield, shieldBeforeDrop, '重连后护壳数应无损保留');

      await cA.leave();
      await cBRejoined.leave();
      return `断线触发 PAUSED (z=${zBeforeDrop.toFixed(1)}m)，重连成功恢复 RUNNING 且护壳=${shieldBeforeDrop} 无损`;
      } finally {
        await dropProxy.close();
      }
    });

    // TC-NET-07: 双人离房后房号彻底释放并支持立即复用
    await runCase('TC-NET-07', '房间销毁后同房号释放复用与锁表零残留', async () => {
      const r1 = await postEnter(httpUrl, 'REUSE', '老A');
      const r2 = await postEnter(httpUrl, 'REUSE', '老B');
      const c1 = await new Client(wsUrl).consumeSeatReservation<any>(r1.data.reservation);
      const c2 = await new Client(wsUrl).consumeSeatReservation<any>(r2.data.reservation);
      await c1.leave();
      await c2.leave();
      await sleep(250);

      const r3 = await postEnter(httpUrl, 'REUSE', '新A');
      assert.equal(r3.status, 200);
      assert.equal(r3.data.created, true, '旧房销毁后重用同房号应重新创建');
      const c3 = await new Client(wsUrl).consumeSeatReservation<any>(r3.data.reservation);
      await c3.leave();
      return '旧房销毁后同房号 REUSE 复用成功（created=true）';
    });

    // TC-NET-08: 互换角色后双方准备正常进入倒计时并开局，且互换后 A/B 操作权限生效
    await runCase('TC-NET-08', '互换角色后双方准备正常开局与权限切换回归验证', async () => {
      const r1 = await postEnter(httpUrl, 'SWAP8', '原A鼠');
      const r2 = await postEnter(httpUrl, 'SWAP8', '原B鼠');
      const c1 = await new Client(wsUrl).consumeSeatReservation<any>(r1.data.reservation);
      const c2 = await new Client(wsUrl).consumeSeatReservation<any>(r2.data.reservation);
      await sleep(150);

      // 模拟一方先准备，另一方点互换角色（必须重置双方准备并互换 A/B）
      c1.send('toggle_ready');
      await sleep(80);
      c2.send('swap_roles');
      await sleep(120);

      const s1AfterSwap = c1.state.players.get(c1.sessionId);
      const s2AfterSwap = c2.state.players.get(c2.sessionId);
      assert.equal(s1AfterSwap.role, 'B', '原 A 鼠互换后应变为 B');
      assert.equal(s2AfterSwap.role, 'A', '原 B 鼠互换后应变为 A');
      assert.equal(s1AfterSwap.ready, false, '互换后应清空原 A 准备态');
      assert.equal(s2AfterSwap.ready, false, '互换后应清空原 B 准备态');

      // 双方重新准备 -> 必须进入 COUNTDOWN 并顺利过渡到 RUNNING
      c1.send('toggle_ready');
      c2.send('toggle_ready');
      for (let i = 0; i < 20 && c1.state?.phase !== 'COUNTDOWN'; i++) await sleep(50);
      assert.equal(c1.state.phase, 'COUNTDOWN', '双方准备后应进入 COUNTDOWN');

      for (let i = 0; i < 45 && c1.state?.phase !== 'RUNNING'; i++) await sleep(100);
      assert.equal(c1.state.phase, 'RUNNING', '倒计时结束后应顺利进入 RUNNING');

      // 验证互换后的操作权限：现在 c2 是 A（左右），c1 是 B（弹跳）
      c2.send('input_a', { seq: 1, laneDelta: 1, dashPressed: false });
      c1.send('input_b', { seq: 1, jumpPressed: true, jumpHeld: true, fastFallPressed: false });
      await sleep(220);
      assert.ok(c1.state.ball.z > 3, `开局后仓鼠球应前进，实际 z=${c1.state.ball.z}`);
      assert.ok(c1.state.ball.x > 0.3, `互换后的新 A(c2) 右变道应生效，实际 x=${c1.state.ball.x}`);
      assert.ok(c1.state.ball.y > 0.2, `互换后的新 B(c1) 弹跳应生效，实际 y=${c1.state.ball.y}`);

      await c1.leave();
      await c2.leave();
      return `互换后双方准备顺利开局，新 A(x=${c1.state.ball.x.toFixed(2)}m) 与新 B(y=${c1.state.ball.y.toFixed(2)}m) 控球正常`;
    });

    // TC-NET-09: 倒计时期间有玩家离房应干净回退 LOBBY，再加入+互换+双方准备可正常开局
    await runCase('TC-NET-09', '倒计时阶段离房回退大厅与重进互换开局恢复验证', async () => {
      const r1 = await postEnter(httpUrl, 'CNTD9', '房主鼠');
      const r2 = await postEnter(httpUrl, 'CNTD9', '搭档鼠');
      const c1 = await new Client(wsUrl).consumeSeatReservation<any>(r1.data.reservation);
      const c2 = await new Client(wsUrl).consumeSeatReservation<any>(r2.data.reservation);
      await sleep(120);

      c1.send('toggle_ready');
      c2.send('toggle_ready');
      for (let i = 0; i < 20 && c1.state?.phase !== 'COUNTDOWN'; i++) await sleep(50);
      assert.equal(c1.state.phase, 'COUNTDOWN', '应先进入 COUNTDOWN');

      await c2.leave();
      for (let i = 0; i < 20 && c1.state?.phase !== 'LOBBY'; i++) await sleep(50);
      assert.equal(c1.state.phase, 'LOBBY', '倒计时期间搭档离开后应立即回退 LOBBY');
      assert.equal(c1.state.countdownSec, 0, '回退 LOBBY 后倒计时应归零');
      assert.equal(c1.state.players.get(c1.sessionId).ready, false, '留存玩家准备态应重置为 false');

      // 新搭档加入 -> 互换角色 -> 双方准备 -> 正常开局
      const r3 = await postEnter(httpUrl, 'CNTD9', '新搭档');
      assert.equal(r3.status, 200, '房间解锁后新搭档应可重新加入');
      const c3 = await new Client(wsUrl).consumeSeatReservation<any>(r3.data.reservation);
      await sleep(120);
      c1.send('swap_roles');
      await sleep(100);
      c1.send('toggle_ready');
      c3.send('toggle_ready');
      for (let i = 0; i < 45 && c1.state?.phase !== 'RUNNING'; i++) await sleep(100);
      assert.equal(c1.state.phase, 'RUNNING', '重进并互换角色后双方准备应正常开局');

      await c1.leave();
      await c3.leave();
      return '倒计时离房回退 LOBBY、重进、互换角色并开局全链路正常';
    });
  } finally {
    await server.close();
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n[L2 汇总] 通过 ${results.length - failed.length}/${results.length}`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[L2] Fatal error:', err);
  process.exit(1);
});
