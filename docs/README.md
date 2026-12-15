# 鼠鼠大逃亡 · 双鼠同球

## V0.3 三跑道联机跑酷 · 设计评审中

- [TECH-002 技术架构与联机同步方案](06-technical/TECH-002-V0.3.md)
- [TECH-002 部门交接单](06-technical/TECH-002-Handoff.md)

连续下蹲上限待制作人确认，联机参数尚未实测。06 部门后续获授权的正式交付在 `docs/06-technical/` 更新源文档及本索引，通过文档 PR 交接，并附提交链接和验证状态。

## V0.2 双鼠物理原型 · 历史资料

[在线体验](https://hamster-ball-mvp.onrender.com/v2/) · [GDD 0.1](01-game-design/GDD.md) · [原版](https://hamster-ball-mvp.onrender.com/)

| 目录 | 文档 |
|---|---|
| 00 项目 | [愿景](00-project/vision.md) · [决策](00-project/decisions.md) · [路线图](00-project/roadmap.md) |
| 01 策划 | [游戏设计文档](01-game-design/GDD.md) |
| 02 美术 | [美术方向](02-art/art-direction.md) |
| 03 交互 | [试玩流程](03-ui-ux/user-flow.md) |
| 04 技术 | [物理模拟](04-technical/physics.md) · [远程双人](04-technical/multiplayer.md) |
| 05 测试 | [验收计划](05-testing/test-plan.md) · [原型验证](05-testing/results.md) |

## 当前可玩范围

早餐大街是 85 米短关卡。选择单人试跑同时驱动两鼠，同机双人分用 WASD 和方向键，远程则创建房间并复制浏览器邀请链接。R 重开，F3 查看帧率、速度、绘制次数及镜头调节。手机使用触控摇杆。无 WebGL 2 时自动进入 Canvas 轻量模式，共用相同物理与联机协议。吱导的短句由事件规则触发。生成式导演、个人记忆、完整章节、语音及 AI 战报尚未接入。

## 工程入口

仓库根目录使用 pnpm install --frozen-lockfile、pnpm build、pnpm start 后访问 /v2/。构建阶段从已锁定的 three 包复制浏览器模块与许可证。请用完整构建测试联机，单独启动 Vite 不提供房间路由。部署沿用 Render Docker 单实例。旧版仍在根路径。回滚可恢复至 954993f80b851c2913cbf74452d89d375f091f57 对应部署。
