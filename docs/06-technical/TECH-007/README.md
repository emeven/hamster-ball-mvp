# TECH-007｜Sprint 3 四区跑酷与团队奖励

2026-12-17 · 06 技术架构与研发 · [试玩完整路线](https://squeak-out-s1.onrender.com/v3/?mode=full&view=3d) · [资产 #74](https://github.com/emeven/hamster-ball-mvp/pull/74) · [工程 #77](https://github.com/emeven/hamster-ball-mvp/pull/77) · [CI](https://github.com/emeven/hamster-ball-mvp/actions/runs/50059350699)

## 验收入口

依据 [GD-005](../../01-game-design/GD-005.md)、[LEVEL-004](../../02-world-level/LEVEL-004.md) 和 [TECH-006](../TECH-006/README.md)。本轮只在完整路线 full 启用。单人、同机与远程共用一套判定。短样段和折返练习保留原用途。

1. 前 15 秒走右道、跳跃，在第 03 组左跳或中蹲，随后回中道。比较左上预告、远侧低盒与换道跟随。未选支线不应断连。
2. 在第 08、13、23 组走左跳，核对磁铁、双倍积分、泡泡护盾的覆盖。第 28、38 组可开礼盒。没有新操作键。第 27 组两次下按仍须满足原续蹲窗口。
3. 满能量后主动撞一块木件，核对两端各自仅显示一次破坏分。观察最后一秒预警和随后半秒保护。配合队友在爆发时断线恢复，核对分数、剩余时间和重试清零。

## 接入与判定

- [共享模拟](../../../packages/shared/src/runner/sim/index.mjs) 以 createRun 启动正式路线。createState 仅提供原基础运动和白盒测试。沿用 40 组、51 排、1105 U、5 点耐久和默认车距 2.70 U。坡面按进度插值，球体与镜头基点共享地面高度。保留 #71 的横向平移、固定朝向、俯角和视场角曲线，扩大远裁面以显示动态入场。
- [场景](../../../apps/client/src/runner/view/districts.mjs) 复用 A3-E 木材，按 6 U 更新静态窗口。194 块连续地形覆盖卸货、鲜果、收银高架、住宅区。59 条环境动画用局内时间，货架从 660 U 开始每隔 120 ms 向场外倾倒。14 个动态替换点只在抵达前运动，提前约 57 U 锁定，原排碰撞体保持不变。破坏由权威记录驱动，碎块无碰撞，胜利后才显示卡门购物车。
- [奖励判定](../../../packages/shared/src/runner/sim/rewards.mjs) 按球体扫过截面的区间和高度结算。分岔按球心定线，磁铁覆盖三道但不吸道具。瓜子先增加连收再计倍率。极限躲避取实体间隙 0 至 0.08 U，排除零间隙、对角空隙和后续实际接触。14 个强制合作组从上一个约束道追溯横移，核对必要纵向动作及全组无接触。礼盒按布局种子、实例号和规则版本确定，原路重试一致。本版第 28 组为炸弹，第 38 组为双倍，无账户写入。
- 爆发按有效游戏时钟计算。400 ms 加速、4 秒平台、600 ms 回落，末秒提示，5 秒起仅免伤 500 ms。以分段高斯积分同时计算球和购物车位移差。在 14.4 U/s 同速基准下，峰值 15.84 U/s，5 秒多走 6.48 U，车距不变。换道、跳蹲、封存和补偿窗口不随之加速。
- [房间](../../../apps/server/src/runner/index.mjs) 随原快照同步分数、连收、能量、道具、当前分支、已收位图、已毁实例和爆发起点。命中、漏收、出清和撞碎均按实例一次结算。[客户端](../../../apps/client/src/runner/net/index.mjs) 只从权威状态显示团队账目，事件按对局、恢复代次与序号过滤，冻结快照补最近 1.2 秒未播放的奖励提示。过期提示不补播，不重新累计分数。重试重置本局记录。
- 04、05 的临时表现分别集中在 [图标工厂](../../../apps/client/src/runner/view/rewards.mjs)、[计分界面](../../../apps/client/src/runner/reward-hud.mjs) 和 [声音](../../../apps/client/src/runner/audio.mjs)。瓜子、木件与碎块直接取自 R3。轻量模式保留简化的平面视图。

## 工程回归

以下为本地 Node 24 测试，区分脚本回放、真实 WebSocket 和实机体验。

| 路线 | 瓜子与最高连收 | 积分 | 爆发 | 剩余能量 | 终点 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 甲、丙，左跳 | 180 | 11,540 | 2 | 65 | 99.278 秒 |
| 乙、丁，中蹲 | 150 | 7,940 | 2 | 52 | 99.276 秒 |

- [奖励测试](../../../tests/runner/rewards.test.mjs) 覆盖 30/60 Hz、整段长步和全部 1,024 种分支组合。以实际路程换算原输入提前量。四条基准路线均 5 耐久、14 次默契、无漏收。混合路线全部通关且无障碍受击，768 种满耐久，256 种未带盾开出炸弹，损失 1 点。脚本知道道具分布，不能代替真人难度测试。
- [联机测试](../../../tests/runner/network.test.mjs) 使用本地双端，加入端收发各延后 125 ms，动态预算 200 ms。甲乙均满耐久、零拒绝，双方终态及事件一致。乙首次因测试脚本把延后显示的路面当作输入时间而失败，换算回输入时钟后通过。R12 在首轮爆发进入约 2.08 秒时断开一端，恢复后保留第 15 组右墙的破坏记录和 3,190 分。
- [模型测试](../../../tests/runner/districts.test.mjs) 读取两份 GLB 的真实几何，纹理用测试对象替代。先核对 15 秒，再按 60 Hz 遍历整章。紧凑窗口最多 150 实例、28 个可见实例批次、169,346 个三角面。桌面为 168、29、199,990。各列独立取峰值，仅统计场景实例，不含双鼠、透明球、图标、碎片峰值和 HUD。该检查不测 GPU 帧率。

### 复现命令

在安装好仓库依赖的工作区串行运行。最后一行还需本地跑酷服务、Chromium 和 Python Playwright。

```sh
RUNNER_RECOVERY=1 node --test --test-concurrency=1 tests/runner/*.test.mjs tests/runner/diagnostics/*.test.mjs
RUNNER_FULL=A node --test --test-name-pattern=T02 tests/runner/network.test.mjs
RUNNER_FULL=B node --test --test-name-pattern=T02 tests/runner/network.test.mjs
node tests/runner/actors.mjs
python3 tests/runner/art003-browser.py
```

### 发布与待验

[首发测试版 24619ab](https://github.com/emeven/hamster-ball-mvp/commit/24619abbcf27c022b49313f3dd6b3830fd5b99a9) · [上一版 17608f7](https://github.com/emeven/hamster-ball-mvp/commit/17608f77f581f581137b7d2eb15f457f96de251e) · [首发部署](https://dashboard.render.com/web/srv-dcgo14favr4c73cfstr0/deploys/dep-dchtsregekts73bnmsh0)

- #77 CI 通过。首轮含 R12 的串行回归为 137/138。BUG-002 的 drill 练习场 400 ms 模拟链路在等待双方恢复方案时超时一次，原断言单独重跑通过，常规串行复跑 137 项通过，另 1 项 R12 由环境变量单独启用。保留历史弱网时序风险，未放宽补偿或重连条件。
- 发布版本再次串行执行 RUNNER_FULL=A 与 RUNNER_RECOVERY=1 的组合，全套 138/138 通过，含 400 ms 用例和爆发断线恢复。另以 25 个工程文件和 4 个资产文件的 Git 对象摘要回读 main，全部匹配。测试服独立分支快进到 24619ab，Render 已报告 live。
- 线上 Chrome 使用 390×844 竖屏视口，确认双鼠与正式木雕商场、跑道预告、瓜子、连收、能量条、购物车和结算。单人试跑执行右移后未继续躲避，11.63 秒被追上，结算 7 颗、70 分。本次查看控制台未发现报错。
- 测试服 24619ab 远程双标签页按邀请链接入房、准备和开跑成功。准备阶段两个标签分别显示过 1,400 和 1,054 ms。开跑后出现一次拒收和同步超时。双端在 7% 同步冻结，均为 2 点耐久、30 分、3 颗瓜子、连收 3、能量 3。双方点重新连接后观察期内仍未恢复。相同快照不能证明跨设备手感通过。

### 联机流量补充核验

[优化 PR #78](https://github.com/emeven/hamster-ball-mvp/pull/78) · [回归代码](https://github.com/emeven/hamster-ball-mvp/blob/369ef752028a9110b53b83b356d1740db54c40d0/tests/runner/reward-sync.test.mjs) · [CI](https://github.com/emeven/hamster-ball-mvp/actions/runs/50061143191)

每条主连接独立协商复用未变化的奖励字段，暂停时复用相同的冻结状态。新连接、阶段或代次变化、主动同步时完整下发，至少每秒刷新一次。缺少对应的完整状态则请求同步。先还原再验算恢复基线，不合并输入、确认或奖励事件。旧客户端保持完整快照。

- 甲路线前 15 秒，450 份测试快照片段从 401,475 缩减到 270,715 字节，下降 32.6%。加入房间快照元数据再测，约从 466 KB 降至 335 KB，下降约 28%。按序反序列化逐帧一致，未统计传输层开销及其他消息。开启复用的真实 WebSocket 双端断线、基线和奖励恢复用例通过。
- 保留原 400 ms 等待预算上限。压缩重复数据无法消除网络传播时延。仍需在 PC/手机、手机/手机、角色互换和切网后复核实际输入延迟、长帧、爆发碎片遮挡及重新连接。手机端实机帧率、跨区稳定性和制作人最终体验尚未验收。

[返回文档目录](../../README.md)
