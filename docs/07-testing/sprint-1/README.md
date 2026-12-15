# 鼠鼠大逃亡 · Sprint 1 联机候选版

2026-12-16 · 工程分支 `sprint-1/web-runner-ab` · 基线 [1b1543c](https://github.com/emeven/hamster-ball-mvp/tree/1b1543cc4ab29f6714c8ca7722e683be51337ce0) · [范围和验收顺序](../../00-project/PROD-004.md)

**A 样段和 B 固定路线可本地复测，远程体验尚未验收。** 这次用独立端口的 Node / ws 房间隔离旧版 Colyseus 协议。V0.1 与 V0.2 的入口、构建和部署配置保持原样。新房间只在进程内存中保留，适合可信局域网试玩。未部署公网环境。

![WebGL 候选首页](menu.png)

## 两台设备怎样玩

使用 Node 24 和 pnpm，在工程分支根目录运行以下命令。候选入口直接提供原生 ES 模块，不依赖旧版 Vite 构建。

```sh
pnpm install --frozen-lockfile
pnpm runner
```

1. 两台设备连入同一局域网。都打开 `http://主机局域网IP:2568/v3/`。本机可用 [localhost](http://localhost:2568/v3/)，手机上的 localhost 指向手机自己。端口可通过 RUNNER_PORT 指定。健康检查在同端口 /health。
2. 房主选「分路与合流」后创建房间。好友输入六位房号或打开邀请链接。交换角色后双方重新准备，倒数 3 秒开始。点击右上角网络读数导出本端记录。重试前分别导出，包含输入、权威事件、校正和布局。没有复制权限时可手动复制链接。
3. A 左右滑动或按 ← → / A D，B 上下滑动或按 ↑ ↓ / W S。空中向下快落。预告图从下往上读，叉为货箱，点为空道，箭头为跳或蹲。换角色后互测，再交换建房先后。断网时保留页面等待自动恢复，刷新页面会丢失当前座位凭据。
4. 「折返练习」为空道 20 秒。「失控购物车」为完整版。固定关卡按距离结算，100 秒指无伤用时。默认车距 2.70 U，建房时加 `?gap=2.16` 只切换对照参数。默认优先 WebGL 2，浏览器报告主要性能限制或无 WebGL 时回落 Canvas。可单端加 `?view=light` 或 `?view=3d` 指定。多个参数用 & 连接。
5. 停止候选进程即可关闭测试入口。回退代码时切回上述基线并重新冻结安装依赖，按原版说明构建启动，检查根页、/v2/、/health 和双人建房。无数据库迁移。

## 可复核证据

| 检查 | 实际结果 |
|---|---|
| [独立测试](tests.txt) | 17/17。覆盖折返、动作边界、同刻判定、四套脚本、双端延迟样段、去重、断线恢复、原路重试。 |
| 固定路线 | 40 组 51 排，1105 U，摘要 3630b00c。甲乙丙丁各 100 秒无伤。固定入口 1024 种分路 × 两种操作顺序共 2048 次无伤，仅指确定性模拟。 |
| A 样段 | 保留前两组与 03→04 的完整入口，12.5 秒，摘要 000d68a7。加入者 TCP 每向加 125 ms，换角后实测末次 RTT 261 ms，双方 5 点耐久、无拒收、终态一致。 |
| [B 乙路线双端](full-pass.txt) | Node 客户端真实 WebSocket，加入者 B 同样延迟。末次 RTT 254 ms，等待 200 ms，双方 5 点、零拒收、原路重试成功。该轮原始日志在重试时被新局覆盖，仅保留测试输出。工具改为重试前留存后，[最后一轮完整双端记录](full-B.json) 复核通过，B 末次 RTT 260.5 ms，双方各记录 71 条输入，100 秒无伤、零拒收、终态一致。 |
| [B 迟包复测](full-late.json) | 另一次首跳晚于封存约 359 ms，B 收到一次拒绝，双方约 100.051 秒以 4 点通关。无伤断言失败。 |
| [B 高负载失败](full-overload.json) | 同时跑软件渲染，B 拒收 5 次，第 19 组约 47.54 秒失败。两端同判。不能由单次空闲通过推断弱网稳定。 |
| WebGL | [竖屏 7.70 秒](merge.png) 可见前排遮挡，左上预告补充后排信息。软件 WebGL 双端联跑超时，未取得合格性能数据。 |
| Chromium 133 轻量样段 | 同机两个独立上下文、脚本键盘输入、交换角色、满耐久一致通关、重试成功。关闭 GPU 合成。另一轮软件合成有一次拒收，4 点通关。 |

| 轻量模式 | 本地提交 P95 | 队友显示 P95 | 权威确认 P95 | 超 50 ms 帧间隔 |
|---|---:|---:|---:|---:|
| [加入者 A](A.json) · [竖屏画面](A-run.png) | 33.1 ms | 104.4 ms | 194.5 ms | 68 |
| [房主 B](B.json) · [横屏画面](B-run.png) | 51.0 ms | 81.4 ms | 196.7 ms | 74 |

A 只有 5 次输入，B 只有 3 次。提交按输入至首次覆盖其时间的绘制调用完成统计，不能证明动作已实际呈现在屏幕上。队友显示使用估算的共享时钟。B 超过 50 ms，长帧明显，必须继续排查。没有真实设备、完整双端录像、物理触摸延迟、全网络矩阵或 Even 手感验收。正式判定见 [QA-001](../QA-001.md) 和 [QA-002](../QA-002.md)。

## 复测

```sh
pnpm test:runner
node packages/shared/src/runner/levels/verify.mjs
RUNNER_FULL=B RUNNER_LOG=/tmp/squeak-B.json node --test tests/runner/network.test.mjs
# 保持 pnpm runner 在另一终端运行，Python 需安装 Playwright
CHROMIUM_BIN=/usr/bin/chromium python3 tests/runner/browser.py
CHROMIUM_BIN=/usr/bin/chromium python3 tests/runner/frames.py
```

RUNNER_FULL 可选 A/B/C/D。RUNNER_LOG 必须指向未存在的文件。浏览器脚本默认轻量模式，RUNNER_VIEW=3d 强制双端 WebGL。frames.py 独立检查 WebGL 帧。输出在 /tmp/squeak-frames，RUNNER_OUT 可改目录。计时测试单独运行，保留失败现场。

## 回归与边界

Node 24.24.0、pnpm 11.25.0、Linux。运行环境禁止 tsx CLI 创建本地管道，旧测试从 apps/server 逐项用 node --import tsx 执行同一源码。原物理 5/5、同步、双客户端、B 输入、网络故障 10/10 通过。原版 /health 返回正常，原浏览器脚本等待房号输入超时，未复现完整旧版角色轮换，无法做前后手感比较。旧负载测试首轮 60 房间完成，事件循环 P99 为 194.9 ms，复测为 71.76 ms，均超过 25 ms 门槛。pnpm typecheck 和 pnpm build 通过。它们覆盖旧 TypeScript 和 Vite 产物，新入口由上面的 Node 测试及浏览器脚本单独验证。

本分支仅处理 S1-A/B。随机拼接、换路线重试、单人、同机、正式资产和正式发布均未纳入。
