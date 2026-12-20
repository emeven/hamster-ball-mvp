# 鼠鼠大逃亡 · 双鼠同球与双球竞速探索

[EXP-001 双球无尽生存竞速](00-project/EXP-001.md) · DEC-041 原型研发完成，双球竞速、首页复用与单人试跑已通过制作人验收 · [06 实现与验证](06-technical/EXP-001.md) · [竞速试玩](https://squeak-out-s1.onrender.com/race/) · [合作对照](https://squeak-out-s1.onrender.com/v3/) · 主线方向待定，真机性能与跨地域弱网待验

[Sprint 4 决策 DEC-032–040](00-project/decisions.md) · 仅无尽跑酷，规则导演有限干预，原主线暂缓。

## V0.3 三跑道联机跑酷 · Sprint 3 四区与奖励试玩，待独立回归与实机验收

- [S1-A/B 联机试玩、双端数据与已知问题](07-testing/sprint-1/README.md) · pnpm runner · 独立端口 2568

- [PROD-004 工程开发交接包](00-project/PROD-004.md) · 先验证远程双人固定样段，再扩至 100 秒完整路线

- [PROD-003 跨部门设计评审与开发准备度](00-project/PROD-003.md)
- [DEC-022](00-project/decisions.md) · 已批准 LEVEL-002《失控购物车》纸面白盒设计，任务范围见 PROD-003
- [DEC-024 压线通关](00-project/decisions.md) · 过线与最早失败事件完全同刻时通关优先
- [DEC-025 双人重试](00-project/decisions.md) · 默认原路，换路后双方重新准备
- [GD-001 新版跑酷 GDD](01-game-design/GD-001-GDD.md) · GD-004 已同步固定分工、换角锁定、取消准备与重试换路规则
- [GD-002 核心操作与手感规格](01-game-design/GD-002-Controls.md)
- [GD-003 核心参数与双人操作负担复核](01-game-design/GD-003.md) · [DEC-023](00-project/decisions.md) · 51 排纸面复核通过，追赶初距及恢复上限优先试调 2.70 U，2.16 U 作对照，待双设备验证
- [GD-006 无尽跑酷与数值体系](01-game-design/GD-006.md) · Sprint 4，5 分钟速度封顶、10 分钟难度封顶，阶段积分与导演预算待实测
- [GD-005 道具与双人奖励](01-game-design/GD-005.md) · Sprint 3 设计规格，含共享能量、无敌撞碎和车球同步提速，待联机验证
- [LEVEL-001 世界观与第一章《失控购物车》](02-world-level/LEVEL-001.md) · 已确认上下层商场布局（LEVEL-DEC-006）
- [LEVEL-002《失控购物车》100 秒固定路线与双人输入表](02-world-level/LEVEL-002.md) · [00 纸面复核通过](00-project/PROD-003.md)，待交叉检查与真机验证
- [LEVEL-003《失控购物车》木雕商场与场景资产](02-world-level/LEVEL-003.md) · A3-E 正式配色已确认，含首段预览、06 接入说明与实机待验项
- [LEVEL-004 四区、障碍与收集路线](02-world-level/LEVEL-004.md) · Sprint 3 连续地形、木件解体、动态事件与 GD-005 点位，R3 木雕四区实模已验收，06 已接入，待实机回归
- [AI-001 动态灾难导演](03-ai/AI-001.md) · Sprint 4，Q1 自适应分段方案已确认，参数待测
- [ART-001 双鼠角色造型定稿与美术方向草案](04-art/ART-001.md) · [首轮方向通过](00-project/PROD-003.md)，双鼠性格已定，围巾、星星耳饰与迷你斜挎包采用毛线编织质感，白鼠双耳 110%、双面耳钉 90%，保留大球构图，B 版保留，软胶 D2 双鼠静态造型已通过评审，材质待选
- [ART-002 角色与视觉一致性评估](04-art/ART-002.md) · 双人固定分工已同步，首页毛绒观感与软胶 D2 造型并存，Web 材质方案待验证
- [ART-003 游戏级双鼠资产](04-art/ART-003.md) · 六动作 GLB 与 06 接入说明，已接入球内，待真机验证
- [ART-004 道具、球体特效与双鼠反应](04-art/ART-004.md) · 制作人已通过六件模型、四组特效及双鼠五组反应的视觉验收，12 份 GLB 已接入 · [06 接入和验证记录](06-technical/TECH-007/README.md#art-004) · 手机真机待验
- [UI-001 首页与双人房间](05-ui-ux/UI-001.md) · 首页 D2、邀请小票与双人准备 A2 已确认，含换角锁定和取消准备规则，Figma 设计与测试服差异见 UI-003
- [UI-002 弱网保护与恢复](05-ui-ux/UI-002.md) · 双端 N01–N16、可点击原型与工程状态边界
- [UI-003 Sprint 2 视觉交付与走查](05-ui-ux/UI-003.md) · 独立资源、Figma 无字场景、响应式与动效、待修项
- [UI-004 局内 HUD 与动态音频](05-ui-ux/UI-004.md) · 鼠耳计分牌、购物车 R3、奖励反馈与《偷偷溜走》分轨 · [06 接入和回归记录](06-technical/TECH-007/README.md#ui-004) · 待手机真机及制作人实玩验收
- [TECH-002 技术架构与联机同步方案](06-technical/TECH-002-V0.3.md) · 1.3（TECH-005 校时、最高 400ms 补偿及诊断规范），[技术规格通过](00-project/PROD-003.md)，R1、R2 设计跟踪已关闭
- [TECH-004 工程接管与 BUG-001 换道回拉审查](06-technical/TECH-004.md) · TECH-005 已补录 BUG-001/002 修复与失败样本，保留原审查，独立回归见 QA-003
- [QA-003 F1 弱网恢复与 F2 准备锁定技术方案](06-technical/QA-003-F1-F2.md) · [BUG-003 F1 修复报告、测试清单与证据索引](06-technical/QA-003-F1/README.md) · F1 待真机复核，F2 已实施，待最终版复核
- [TECH-006 双端大厅、ART-003 双鼠与弱网交互](06-technical/TECH-006/README.md) · 双端重连与同步暂停、同号组队、空号自动建房、分享链接兼容及 UI-003 补位验证。局内确认退出后，队友直接回原房间等待，断线保留重连。LEVEL-003 木雕商场已接入测试服，双端通关。换道镜头恢复原平移跟随，制作人已验收
- [TECH-007 四区跑酷与团队奖励](06-technical/TECH-007/README.md) · [在线试玩](https://squeak-out-s1.onrender.com/v3/) · 1,024 种分岔组合通关，双端结算和爆发断线恢复通过本地回归，400 ms 弱网恢复及移动真机待复核
- [QA-001 V0.3 验收工作簿](07-testing/QA-001.md) · 操作矩阵、设备轮换、评分与报告模板
- [QA-002 V0.3 专项验收用例](07-testing/QA-002.md) · R1/R2 正反例已核对，含追赶与横移余量对照。全部游戏用例未执行
- [QA-003 联机修复独立回归](07-testing/QA-003.md) · 4bb1b5d 回归摘要已收录，暂不放行。F1 采用动态补偿与同步暂停，F2 按 GD-004 修复，均待复测
- [QA-004 BUG-003 弱网保护与 BUG-005 掉血独立回归任务书](07-testing/QA-004.md) · [36 组双浏览器执行清单](07-testing/QA-004-matrix.csv) · [独立实测与证据索引](07-testing/QA-004/README.md) · 切网回拉、恢复与真机验收待闭环
- [QA-004 Sprint 2 · BUG-004 大厅、重试与双端路线回归](07-testing/QA-004/S2-e65d23f/README.md) · e65d23f 核心锁角通过，弱网与真机待复核
- [QA-004 Sprint 2 · 同号入房与双端恢复](07-testing/QA-004/e5e3272.md) · 测试服乙路线无伤，切网回拉与离线缺图待处理

连续下蹲最多两段（DEC-021），联机参数尚未实测。

## 正式文档维护 · [DEC-020](00-project/decisions.md)

| 部门 | 主责目录（相对 docs/） |
|---|---|
| 00 制作人办公室 | `00-project/`、`09-production/`，统筹正式 GDD 与索引 |
| 01 核心玩法 | `01-game-design/` |
| 02 世界观与关卡 | `02-world-level/` |
| 03 AI | `03-ai/` |
| 04 美术 | `04-art/` |
| 05 UI 与音效 | `05-ui-ux/` |
| 06 研发 | `06-technical/` |
| 07 QA | `07-testing/` |
| 08 运营 | `08-growth/` |

1. 先读取最新主线、对应文档及相关未合并 PR。目录按需创建，保留旧版资料与引用。跨部门变更由 00 协调。
2. 每项任务使用独立文档分支，如 `docs/gd-002-controls`。更新本部门源文档和本索引对应条目，区分已确认规则、候选参数及实测结果。
3. 回读核对内容与链接，向 main 提交文档 PR。PR 描述中记录变更摘要、验证结果和未测项。仅保存到对话或文件库的副本仍属草稿。
4. 核对 PR 全部变更仅涉及正式文档，检查链接、版本、决策状态、自动部署影响及仓库要求的检查结果。通过后可直接合并已核验的提交，无需重复请示。合并后回读 main，交接单只发目标对话，附主线文档、提交和 PR 链接，说明关键决策、待确认事项与真实验证状态。不得单独提交交接单文件。若有冲突、检查失败或混入代码与配置，暂停合并并报告 00。不得直接推送 main、修改程序或部署配置、手动部署。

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
