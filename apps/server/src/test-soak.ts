import assert from 'node:assert/strict';
import { monitorEventLoopDelay } from 'node:perf_hooks';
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

async function runSingleRoomLifecycle(
  httpUrl: string,
  wsUrl: string,
  roomCode: string,
  runDurationMs: number
): Promise<{ maxZ: number }> {
  const [r1, r2] = await Promise.all([
    postEnter(httpUrl, roomCode, `BotA_${roomCode}`),
    postEnter(httpUrl, roomCode, `BotB_${roomCode}`),
  ]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);

  const cA = await new Client(wsUrl).consumeSeatReservation<any>(r1.data.reservation);
  const cB = await new Client(wsUrl).consumeSeatReservation<any>(r2.data.reservation);

  cA.send('toggle_ready');
  cB.send('toggle_ready');

  const waitStart = Date.now();
  while (cA.state?.phase !== 'RUNNING' && Date.now() - waitStart < 6000) {
    await sleep(80);
  }
  assert.equal(cA.state.phase, 'RUNNING', `房间 ${roomCode} 未能进入 RUNNING`);

  const runStart = Date.now();
  let seq = 1;
  while (Date.now() - runStart < runDurationMs && cA.state?.phase === 'RUNNING') {
    const laneDelta: -1 | 0 | 1 = seq % 3 === 0 ? 1 : seq % 3 === 1 ? -1 : 0;
    cA.send('input_a', { seq, laneDelta, dashPressed: seq % 11 === 0 });
    cB.send('input_b', {
      seq,
      jumpPressed: seq % 4 === 0,
      jumpHeld: seq % 4 === 0,
      fastFallPressed: seq % 9 === 0,
    });
    seq++;
    await sleep(120);
  }

  const maxZ = Number(cA.state?.ball?.z ?? 0);
  await cA.leave();
  await cB.leave();
  return { maxZ };
}

async function runSoak(): Promise<void> {
  const ROOMS_PER_WAVE = Number(process.env.SOAK_ROOMS ?? 20);
  const WAVES = Number(process.env.SOAK_WAVES ?? 3);
  const RUN_MS = Number(process.env.SOAK_RUN_MS ?? 4500);

  const server = await startHamsterServer(0);
  const httpUrl = `http://127.0.0.1:${server.port}`;
  const wsUrl = `ws://127.0.0.1:${server.port}`;

  const elMonitor = monitorEventLoopDelay({ resolution: 10 });
  elMonitor.enable();

  const samples: Array<{ wave: number; heapMB: number; rssMB: number }> = [];
  let totalRoomsCompleted = 0;

  try {
    console.log(
      `[SOAK] 启动多房并发耐久测试: ${ROOMS_PER_WAVE} 并发房 × ${WAVES} 波（单局跑酷 ${RUN_MS}ms）`
    );

    const baseMem = process.memoryUsage();
    samples.push({
      wave: 0,
      heapMB: Number((baseMem.heapUsed / 1024 / 1024).toFixed(1)),
      rssMB: Number((baseMem.rss / 1024 / 1024).toFixed(1)),
    });

    for (let wave = 1; wave <= WAVES; wave++) {
      const waveTasks = Array.from({ length: ROOMS_PER_WAVE }, (_, idx) => {
        const code = `S${wave}${String(idx).padStart(2, '0')}`;
        return runSingleRoomLifecycle(httpUrl, wsUrl, code, RUN_MS);
      });

      const waveOut = await Promise.all(waveTasks);
      totalRoomsCompleted += waveOut.length;

      const avgZ = waveOut.reduce((acc, r) => acc + r.maxZ, 0) / waveOut.length;
      await sleep(300);
      const mem = process.memoryUsage();
      const heapMB = Number((mem.heapUsed / 1024 / 1024).toFixed(1));
      const rssMB = Number((mem.rss / 1024 / 1024).toFixed(1));
      samples.push({ wave, heapMB, rssMB });

      console.log(
        `[SOAK] 第 ${wave}/${WAVES} 波完成 (${waveOut.length} 房, 平均里程 ${avgZ.toFixed(1)}m) | heap=${heapMB}MB rss=${rssMB}MB`
      );
    }

    await sleep(500);
    elMonitor.disable();

    const p95Ms = Number((elMonitor.percentile(95) / 1e6).toFixed(2));
    const p99Ms = Number((elMonitor.percentile(99) / 1e6).toFixed(2));
    const health = (await (await fetch(`${httpUrl}/health`)).json()) as any;

    const firstWaveHeap = samples[1].heapMB;
    const lastWaveHeap = samples[samples.length - 1].heapMB;
    const heapGrowthMB = Number((lastWaveHeap - firstWaveHeap).toFixed(1));

    console.log(
      `[SOAK] 统计: 完成房间=${totalRoomsCompleted}, EventLoop P95=${p95Ms}ms, P99=${p99Ms}ms, 波次间堆内存增量=${heapGrowthMB}MB, health=${JSON.stringify(health)}`
    );

    assert.equal(totalRoomsCompleted, ROOMS_PER_WAVE * WAVES);
    assert.ok(p99Ms < 25, `Event Loop P99 延迟过高: ${p99Ms}ms`);
    assert.ok(heapGrowthMB < 40, `多波并发后堆内存持续增长异常: +${heapGrowthMB}MB`);
    assert.equal(health.activeRooms, 0, `停流后存在未销毁的残留房间: ${health.activeRooms}`);
    assert.equal(health.pendingLocks, 0, `停流后存在未清理的房号互斥锁: ${health.pendingLocks}`);
    console.log('[PASS] TC-SOAK-01 服务端多房多波并发耐久压测通过！');
  } finally {
    await server.close();
  }
}

runSoak().catch((err) => {
  console.error('[FAIL] TC-SOAK-01 失败:', err);
  process.exit(1);
});
