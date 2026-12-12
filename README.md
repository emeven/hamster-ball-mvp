# 双人共控仓鼠球 Web 联机游戏 · MVP 全栈工程

本工程采用 **TypeScript Monorepo（pnpm workspace）**，实现“迷你芝士镇可扩展地图 + 输入相同房号入房 + 双人实时共控仓鼠球”三大核心目标，并支持**单端口同源 HTTPS / WSS Docker 容器化部署**。

## 工程结构

- `packages/shared`：零引擎依赖的确定性共享核心，包含 60Hz 双人仓鼠球物理步进与 Z 轴连续扫掠防穿模检测（`ballSimulation.ts`）、Mulberry32 确定性随机与可扩展地图框架（`BiomeRegistry`、`BiomeDirector`、`ChunkGenerator`、`miniCheeseTown.ts`）。
- `apps/server`：基于 **Node.js + Express 5 + Colyseus 0.18** 的权威 WebSocket 房间服务，包含房号原子匹配路由（`POST /api/room/enter`）、防竞态互斥锁、2 人上限校验、大厅角色互换、3 秒倒计时、60Hz 权威仿真 / 30Hz 二进制增量广播、15 秒断线暂停重连、输入限流防刷，以及 `/health` 健康监控接口与前端静态产物托管。
- `apps/client`：基于 **Vite 6 + Three.js + `@colyseus/sdk`** 的前端核心渲染与同步层，包含对象池、迷你芝士镇程序化美术工厂、透明仓鼠球与球内双仓鼠表现、双端按键与触屏手势、A/B 分轴本地预测 + 队友轴插值对账，以及 `window.__HAMSTER_METRICS__()` WebGL 运行态监控接口。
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
- **玩家 B（橙巾弹跳鼠 · 垂直轴）**：`Space / W / ↑` 轻重弹跳；空中按 `S / ↓` 重力下砸（震碎脆板机关）。
- **双人协同技**：B 下砸落地后 `160ms` 内 A 变道触发折射连携；合体能量满 `100%` 时 A 按 `Shift` 与 B 按 `Space` 同步触发 5 秒无敌黄金疾风球。

## 自动化测试套件

```bash
pnpm typecheck      # 全仓库 TypeScript 静态类型检查
pnpm test:physics   # 60Hz 确定性物理与高速 Swept AABB 防穿模测试
pnpm test:net       # 房号匹配、并发锁、满员拦截、角色权限隔离、限流、重连、再来一局测试
pnpm test:soak      # 服务端长时运行与多局房间回收内存压测
pnpm test:browser   # 双 Chromium 真实联机与 WebGL 资源监控测试（需安装 playwright）
```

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
