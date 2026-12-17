# 🐭 鼠鼠大逃亡 Web 联机游戏

> **最新线上试玩地址** [鼠鼠大逃亡](https://squeak-out-s1.onrender.com/v3/)
 
> **V0.3 工程分支** · 安装依赖后运行 `pnpm runner`，访问 [本地联机入口](http://localhost:2568/v3/)。[两台设备试玩与验证记录](docs/07-testing/sprint-1/README.md)

> **历史原型 V0.2** · [在线试玩](https://hamster-ball-mvp.onrender.com/v2/) · [正式 GDD](docs/01-game-design/GDD.md) · [文档与运行指南](docs/README.md) · 下文为原版 MVP。

本工程采用 **TypeScript Monorepo（pnpm workspace）**，实现“迷你芝士镇可扩展地图 + 输入相同房号入房 + 双人实时共控仓鼠球”三大核心目标，并支持**单端口同源 HTTPS / WSS Docker 容器化部署**。

## 工程结构

- `packages/shared`：零引擎依赖的确定性共享核心，包含 60Hz 双人仓鼠球物理步进与 Z 轴连续扫掠防穿模检测（`ballSimulation.ts`）、Mulberry32 确定性随机与可扩展地图框架（`BiomeRegistry`、`BiomeDirector`、`ChunkGenerator`、`miniCheeseTown.ts`）。
- `apps/server`：基于 **Node.js + Express 5 + Colyseus 0.18** 的权威 WebSocket 房间服务，包含房号原子匹配路由（`POST /api/room/enter`）、防竞态互斥锁、2 人上限校验、大厅角色互换、3 秒倒计时、60Hz 权威仿真 / 30Hz 二进制增量广播、15 秒断线暂停重连、输入限流防刷，以及 `/health` 健康监控接口与前端静态产物托管。
- `apps/client`：基于 **Vite 6 + Three.js + `@colyseus/sdk`** 的前端核心渲染与同步层，包含对象池、迷你芝士镇程序化美术工厂、透明仓鼠球与球内双仓鼠表现、双端按键与触屏手势、A/B 分轴本地预测、换道动画与跳跃插值，以及 `window.__HAMSTER_METRICS__()` WebGL 运行态监控接口。
- `tests/`：基于 Playwright 的双浏览器真实公网联机与 WebGL 稳定性压测脚本。

## 本地快速启动

```bash
pnpm install
```

方式一：开发模式（双端口热更新）

```bash
# 终端 1：启动 Colyseus WebSocket + 房号匹配服（默认端口 2567）
pnpm dev:server

# 终端 2：启动 Vite + Three.js 客户端（默认端口 5173）
pnpm dev:client
```

方式二：生产模式（单端口同源托管）

```bash
pnpm build
PORT=2567 pnpm start
```

打开两个浏览器窗口访问 `http://localhost:2567`，输入**相同房号**（例如 `H7K9`）点击“输入房号联机”，在大厅互换或确认 A/B 角色并点击“点击准备”，3 秒倒计时后即可进入双人同步跑酷。

## 双人按键说明

- **玩家 A（蓝帽领航鼠 · 水平轴）**：`A / D` 或 `← / →` 切换三轨；`Shift` 低姿冲刺（钻过低空芝士广告牌）。
- **玩家 B（橙巾弹跳鼠 · 垂直轴）**：`Space / W / ↑` 轻重弹跳；空中按 `S / ↓` 重力下砸（震碎脆板机关）。联机触屏时，按下即起跳，按住可跳得更高。向下滑动超过 28 个 CSS 像素且纵向位移大于横向时立即下砸，松手不会再触发一次。
- **双人协同技**：B 下砸落地后 `160ms` 内 A 变道触发折射连携；合体能量满 `100%` 时 A 按 `Shift` 与 B 按 `Space` 同步触发 5 秒无敌黄金疾风球。

## 联机同步与换道

服务端以 60 Hz 计算移动和碰撞，按约 30 Hz 发送状态增量。玩家 A 的画面立即预测左右移动和冲刺，玩家 B 的画面立即预测跳跃、松键和下砸。双方看到的生命值、得分、道具和碰撞结算都来自服务端。

- 每个角色有独立的有界队列，最多等待 24 条指令。服务端按序消费，丢弃重复或过期序号。换道缓冲还未释放时，下一条换道指令留在队列中。跳跃按下和松开分别编号。
- `serverTick` 标识已完成的物理步。`lastAckSeqA/B` 和 `ackTickA/B` 记录最近进入模拟的指令及其步号，指令进入物理缓冲后，是否触发动作仍由游戏规则决定。
- `OnlineMotion` 保留快照副本、预测状态和显示状态。每个新快照只对账一次，按原始帧间隔重放尚未确认的输入，历史窗口最多 60 个物理步。重放不处理道具或碰撞。重新开局会清空上一局的缓冲。
- B 端把起跳形变、下砸和落地震动与本地物理步同步，重放和服务端回传不会重复触发这些效果。按下时可提前消费一个物理步，后续帧抵扣这段时间。高刷新率屏幕按帧间剩余时间更新高度。松键时沿用起跳时间线，落地时清除竖直误差。
- B 收到 A 的换道通知后立即按跑道吸附速度移动，后续快照可修正目标跑道。短时缺包时仍能滑至跑道中心。A 看到的 B 跳跃按快照插值，缓冲目标随抖动在 4–6 个物理步之间调整（约 67–100 ms）。队友动作仍需经过服务端转发。
- 球和摄像机读取同一份显示坐标，前进方向按快照速度外推，最多 250 ms。平时纠偏限制在当前速度的 ±10%，只有偏差超过以当前速度行驶 200 ms 的距离时才放宽到 ±50%。暂停、切到后台、结算或长时间断流后重新对齐权威状态。
- HUD 最多每秒更新 15 次，只写入变化的内容。护盾复用节点，大厅仅在可见状态变化时刷新。

## 性能监控面板

进入游戏后按 **F3** 显示或隐藏左下角面板。部分键盘需要按 **Fn + F3**。手机或浏览器占用快捷键时，可以直接打开[带性能监控的游戏](https://hamster-ball-mvp.onrender.com/?perf=1)。已有邀请链接时在房号后追加 `&perf=1`，例如 `?room=H7K9&perf=1`。普通链接默认关闭，面板不拦截游戏手势。

面板约每 500 ms 刷新一次。本地同屏模式的网络指标显示为 `—`。联机指标在开局后采集，快照频率需要约 1 秒填满统计窗口。

| 指标 | 读法 |
| --- | --- |
| 帧率 FPS、帧耗时 P95 | 采样窗口内的浏览器平均帧率和第 95 百分位帧间隔，包含掉帧。60 FPS 的单帧预算约为 16.7 ms。 |
| 绘制调用 | 最近一帧 Three.js 记录的 draw calls，可配合帧耗时观察场景负担。 |
| 往返 RTT | 每秒一次的游戏连接往返探测，单位为 ms，含两端调度时间。 |
| 快照抖动 | 快照实际到达间隔与对应服务端模拟时长之差的绝对值，按指数移动平均显示，单位为 ms。 |
| 快照频率、距上次快照 | 最近一秒有效快照数与最后一次收到快照至今的时间。持续超过 250 ms 时，前进外推会停止。 |
| 预测误差、待确认输入 | 最近一次对账时本地控制轴的修正距离（米）和仍在等待确认的输入数。 |
| 服务端步进 | 最近传来的单次模拟和跑道生成耗时（ms），不含网络和事件循环等待。 |
| B 输入到绘制提交 | 仅联机 B 端显示。从最近一次跳跃按下或下砸手势达到阈值，到处理该输入的帧提交给 WebGL 的耗时（ms）。不含屏幕扫描、服务器确认或游戏规则中的跳跃缓冲等待时间。 |

复测时让 A 先入房，B 随后加入。双方准备后，A 连续左右换道，B 依次轻点跳跃、长按跳跃、空中下砸。B 的起跳形变和离地应同时出现，落地震动只触发一次。若 B 的输入到绘制提交耗时较短，只有队友看到动作较晚，可结合双方 RTT 和快照年龄判断网络延迟。

如果画面停顿，先对照双方的面板。FPS 同时下降、P95 上升时检查设备渲染负载。若 FPS 稳定而快照年龄和待确认输入同时增加，优先检查连接。两端同时异常且服务端步进耗时升高时，再看服务端负载。也可以在浏览器控制台执行 `window.__HAMSTER_METRICS__()`，查看面板指标（含 `inputToRenderMs`）、`ballX`、`ballY`、`ballZ`、`targetLane` 和 `serverTick`。

## 自动化测试套件

```bash
pnpm typecheck      # 全仓库 TypeScript 静态类型检查
pnpm test:physics   # 60Hz 确定性物理与高速 Swept AABB 防穿模测试
pnpm test:sync      # A 先入房、B 后加入，验证 B 端反馈、120 Hz 显示、20–667 ms RTT、反向换道和快照中断
pnpm test:e2e       # 双人入房、换角、开局和双轴输入
pnpm test:net       # 先运行 test:sync，再验证房号匹配、并发锁、满员拦截、角色权限隔离、限流、重连、再来一局测试
pnpm test:soak      # 服务端长时运行与多局房间回收内存压测
pnpm test:browser   # 双 Chromium 真实联机与 WebGL 资源监控测试（需安装 playwright）
```

运行浏览器测试前先执行 `pnpm build` 并在另一个终端运行 `pnpm start`。脚本默认访问 `http://127.0.0.1:2567`，可通过 `HAMSTER_URL` 和 `CHROMIUM_BIN` 指定测试站点和 Chromium 路径。测试会创建两个真实客户端，检查 F3、双端实际换道位置、原房重开及 WebGL 资源。

## Docker 与云平台公网部署（Zeabur / Railway / Render / 自有云服务器）

项目内置单容器生产 `Dockerfile`，自动完成依赖安装、前后端构建与单端口同源启动，并自动适配平台注入的 `PORT` 环境变量与 `/health` 健康检查：

- **Zeabur**：新建项目 → Deploy New Service → 选择 Git → 关联本 GitHub 仓库 → 自动识别根目录 `Dockerfile` → 绑定免费二级域名即可通过 HTTPS / WSS 联机。
- **Railway**：New Project → Deploy from GitHub repo → 选择本仓库 → 自动使用根目录 `Dockerfile` 构建 → 在 Settings → Networking 生成公网域名（目标端口 `2567`）。
- **Render**：New → Web Service → 连接本 GitHub 仓库 → Runtime 选择 `Docker` → Health Check Path 设为 `/health`。
- **自有云服务器（Docker）**：

```bash
docker build -t hamster-ball-mvp .
docker run -d --name hamster-ball -p 2567:2567 --restart unless-stopped hamster-ball-mvp
```

## Git 版本管理规范

- 主分支：`main`（受 GitHub Actions CI 自动化验证保护）
- 版本标签：语义化版本（如 `v0.1.0-mvp`）
- 提交规范：Conventional Commits（`feat:`、`fix:`、`test:`、`chore:`、`docs:`）
