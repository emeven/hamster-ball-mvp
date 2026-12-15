# TECH-004｜Sprint 1 工程接管与 BUG-001 审查

06 技术架构与研发部 · 2026-12-16 · TECH-005 跟踪更新

**当前状态**　BUG-001、BUG-002 已有工程修复，Even 已反馈原问题修复。诊断系统已实现。以下数字来自 [main 记录基线 7d9240e](https://github.com/emeven/hamster-ball-mvp/tree/7d9240e02497f2a1fc304d8fa4ce6c919ea60aa6)，本次未重跑。跨设备、公网、长帧和碰撞反馈仍待 07 独立回归。现行校时、等待与日志操作见 [TECH-002 v1.3 第 2、8 节](TECH-002-V0.3.md)。

| 证据 | 复现与修复 | 仍须保留的边界 |
|---|---|---|
| [BUG-001](../../tests/runner/BUG-001.md) | 链路方向切换后旧偏移将输入标到已封存区间。快照先越过 pending 或 late 先抵达均可回拉。缩短样本有效期、排除过时偏移并保留未决横移预测。最终六档每档 A 54 次无拒绝或意外回拉，240ms 加入者 A 的两个键盘检查点各保持 119 帧。 | 中间版 A30 仍迟到 10.26ms。并发负载 150ms 档曾有 2/54 次真实迟到。保留[初段](../../tests/runner/bug-001.jsonl)与[中后段](../../tests/runner/midgame.jsonl)证据。 |
| [BUG-002](../../tests/runner/BUG-002.md) | 问题局 A 有 3/22 次 late，B 为 0/7。单加等待至 400ms 后 A14 仍迟到 209.56ms，需同时校正过时偏移。分批复测 50–600ms 九档 A 无拒绝与横向校正，600ms 双浏览器完整路线满耐久通过。 | [失败样本](../../tests/runner/bug-002.jsonl)保留并行时 250ms WS 迟到 1/54、300ms 浏览器迟到 1/8、600ms 无拒绝但位置超差 0.0142 U。原局缺开局完整探测，不能断言新档位一定改变原局结果。 |
| [诊断专项](../../tests/runner/diagnostics/README.md) | 记录显示 Node 专项 11/11，浏览器覆盖标记、触摸视口、部分导出及本地保留。人为延迟 245ms 的 A14 样本三端完整，离线 2099 步一致。 | 115ms 首轮 A3 晚 4.347ms，复跑等待预算不同。150ms 浏览器曾间隔约 94ms、单帧超差 0.05 U，无横向校正，原因待查。50 MiB 填满压力与真机到屏未验。 |

分批通过与并发失败分列。再报异常时先保留编号、原始时序、实际等待档位和负载条件，再做同条件对照。不得用新样本覆盖旧失败，亦不得把所有回中归为同一原因。

---

## 历史记录 · TECH-004 初审及原始修复提示词

以下为 3169637 审查时的 P0 开放状态，保留当时证据与任务边界。当前进度以上方跟踪更新为准。

**结论**　保留现有跑酷核心、固定路线及测试。先在空道捕获一次回拉的完整时间线，依据证据局部修复同步层。暂缓扩大关卡范围。尚未复现 Even 的故障，不能把任何一种候选机制写成实测根因。

- 文档基线 [main e2bff74e](https://github.com/emeven/hamster-ball-mvp/tree/e2bff74ec9566ed8d7e20e3969182f3ffee14acc) · [PROD-004](../00-project/PROD-004.md) · [TECH-002 v1.2](https://github.com/emeven/hamster-ball-mvp/blob/e2bff74ec9566ed8d7e20e3969182f3ffee14acc/docs/06-technical/TECH-002-V0.3.md) · [GD-002](../01-game-design/GD-002-Controls.md) · [QA-002](../07-testing/QA-002.md)
- 工程基线 sprint-1/web-runner-ab · [31696373a4b0b0eeb8018cd0415eb5e38841eea2](https://github.com/emeven/hamster-ball-mvp/tree/31696373a4b0b0eeb8018cd0415eb5e38841eea2)。下列源码链接固定到此提交。审查与后续修复分开授权。

## 1　换道链路与证据

1. [apps/client/src/runner/input/index.mjs L5–26](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/client/src/runner/input/index.mjs#L5-L26) 过滤重复按键，滑动达到 18px 后发一次动作。没有松键回中。[apps/client/src/runner/net/index.mjs L183–194](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/client/src/runner/net/index.mjs#L183-L194) 在运行且非同步恢复时校验角色，发送后按角色和序号登记预测。
2. [packages/shared/src/runner/sim/index.mjs L25–35](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/packages/shared/src/runner/sim/index.mjs#L25-L35) 调整目标道，[packages/shared/src/runner/sim/index.mjs L166–180](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/packages/shared/src/runner/sim/index.mjs#L166-L180) 到中心时更新参考道，达到目标后横速清零。未见单次合法横移结束后自动回中的分支。正常从中向右应在 150ms 后稳定于 x=1.25 U、target=lastLane=1、vx=0，左侧镜像。
3. [apps/server/src/runner/index.mjs L145–165](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/server/src/runner/index.mjs#L145-L165) 区分重复、越权、时钟、迟到与逆序。有效输入入队并转发。[apps/server/src/runner/index.mjs L168–200](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/server/src/runner/index.mjs#L168-L200) 以等待预算推进完整物理步，再更新执行序号、发回执和快照。收到指令不等于运动已完成。
4. [apps/client/src/runner/net/index.mjs L99–146](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/client/src/runner/net/index.mjs#L99-L146) 快照更新基线，按角色 ACK 清理 pending，合并服务器队列。单独的 executed 回执只记状态，rejected 则删除对应预测。[apps/client/src/runner/net/index.mjs L196–225](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/client/src/runner/net/index.mjs#L196-L225) 从基线重放并应用显示偏移。[apps/client/src/runner/main.mjs L91–99](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/client/src/runner/main.mjs#L91-L99) 把结果交给视图，再记提交时间。

## 2　按优先级排查

| 优先级 | 已确认机制与证据 | 待验证条件与处理 |
|---|---|---|
| P0 · 拒收撤销预测 | 服务器在 tick>0 时拒收 at≤state.t 的迟包，超前超过一步拒绝 clock。若原基线仍居中，删除唯一横移预测会使重放回中。 | 对齐同一 round、role、seq 的原始时间、收包时刻、封存水位、拒绝原因及首次回拉帧。区分真实过期与错误校时。不得重开已封存碰撞。 |
| P0 · 快照越过未决输入 | [apps/client/src/runner/net/index.mjs L12–23](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/client/src/runner/net/index.mjs#L12-L23) 将早于当前步的待处理输入交给模拟，[packages/shared/src/runner/sim/index.mjs L214–225](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/packages/shared/src/runner/sim/index.mjs#L214-L225) 过滤早于步首且超过容差的动作。记录仍在 pending 也可能不再产生位移。 | 若 ACK 尚未返回而基线已越过输入时间，查其后是否收到 late。此情况可能是同一迟包的早期表现，不能重复归因。核对权威队列、已执行水位与本地未决项，禁止将过期位移重新盖到当前步。 |
| P0 · 校时与排队 | [apps/client/src/runner/net/index.mjs L64–77](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/client/src/runner/net/index.mjs#L64-L77) 取低 RTT 样本并保持游戏时间单调。[apps/server/src/runner/index.mjs L12–17](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/server/src/runner/index.mjs#L12-L17) 按较慢端 P95 分档，局内固定。 | 记录 offset 更新、上下行不对称、事件循环长帧和等待余量。仅有 RTT 不能证明迟到。确认后再修正时间映射或队列边界。 |
| P1 · 校正与镜头 | 位置误差超过 25% 时取消平滑，符合现行规格。因 main 直接调用渲染，核对 [WebGL](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/client/src/runner/view/index.mjs#L141-L173) 与 [Canvas](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/client/src/runner/view/light.mjs#L34-L72)。WebGL 在宽高比≤0.56 时横向跟随为 100%，与 35% 试调值有差异。 | 若逻辑 x 和道路相对位置都稳定，只有球靠近屏幕中央，归入取景问题。镜头跟随本身不能证明逻辑回拉。禁止通过改镜头掩盖丢输入。 |
| P1 · 指标盲区 | [apps/client/src/runner/net/index.mjs L227–255](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/client/src/runner/net/index.mjs#L227-L255) 按绘制时间覆盖输入时刻记 submitted，排除 rejected 后统计本地 P95。report.state 是权威基线。 | 同时记录预测与显示位置、相对跑道、首帧实际动作、拒绝及未呈现分母。不能用终态或提交耗时证明中间无回弹。 |

## 3　与正式规格的差异及复用范围

- 工程为独立 Node/ws 房间，见 [docs/07-testing/sprint-1/README.md L3–5](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/docs/07-testing/sprint-1/README.md#L3-L5)。TECH-002 §1 原拟复用 Colyseus。先保留当前传输用于故障隔离，不在热修中迁移。按 §2、§4 检验输入确认、两秒历史和校正。客户端保存 history，但 frame 从最新 base 重放，超过 2 秒请求同步；需验证恢复期间不会误判输入或卡死。
- [apps/server/src/runner/index.mjs L111–132](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/server/src/runner/index.mjs#L111-L132) 支持换角、布局摘要检查与同路线就绪。[apps/client/src/runner/net/index.mjs L78–96](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/apps/client/src/runner/net/index.mjs#L78-L96) 摘要失败直接退出，未覆盖 QA T10a 的权威布局恢复。换路候选版本及随机模块属后续 S1-C。保留现有固定路线，不把未完成项并入本次修复。
- [tests/runner/sim.test.mjs L31–52](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/tests/runner/sim.test.mjs#L31-L52) 覆盖模拟折返。[tests/runner/network.test.mjs L63–87](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/tests/runner/network.test.mjs#L63-L87) 检查曾收到左道快照，[tests/runner/browser.py L39–72](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/tests/runner/browser.py#L39-L72) 主要检查脚本与终态。缺少单按后双端逐帧持续保持的独立断言。
- 因 [原测试记录](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/docs/07-testing/sprint-1/README.md#L28-L42) 直接引用 [A.json](https://github.com/emeven/hamster-ball-mvp/blob/31696373a4b0b0eeb8018cd0415eb5e38841eea2/docs/07-testing/sprint-1/A.json)，复核该样本中 A 的 5 条输入均 executed，最终 x=1.25、target=1、拒绝 0。另有 B 首跳迟到及 B 提交 P95 51ms 的历史记录，不能推定为本次 A 的故障。未执行程序、网络注入或设备测试。

## 4　可直接复制给 Codex 的修复提示词

```text
Squeak Out｜BUG-001 仅修复 A 换道后非预期回中

仓库 https://github.com/emeven/hamster-ball-mvp
基于 sprint-1/web-runner-ab，审查点 31696373a4b0b0eeb8018cd0415eb5e38841eea2。
先核对分支、提交、工作树和后续差异，保留已有修改。获本任务研发授权后仅在独立本地修复分支工作，不推送、不合并、不部署、不启动其他 Agent。

限读 main 的 AGENTS.md、docs/00-project/PROD-004.md、docs/06-technical/TECH-004.md、TECH-002-V0.3.md §2/3.2/4/7、docs/01-game-design/GD-002-Controls.md 横移规则及 docs/07-testing/QA-002.md T01/T08/T10。两份 TECH 文件同目录。
工程分支仅查下列可写文件、packages/shared/src/runner/levels/、docs/07-testing/sprint-1/README.md。其他直接依赖注明理由再读，禁止全仓扫描。

优先可写 apps/client/src/runner/net/index.mjs、apps/server/src/runner/index.mjs、tests/runner/。
仅有直接证据或采集必要时可改 apps/client/src/runner/{input/index.mjs,main.mjs} 和 packages/shared/src/runner/{protocol,sim}/index.mjs。限定最小差异。
禁止修改关卡、玩法数值、镜头、UI、美术、历史版本、正式文档、依赖及部署配置。

先复现，再修复
1. 双客户端进入 drill。A 从中道单按左或右后松开，保持无新横向输入至少 3 秒。交换房主、加入顺序及角色，叠加 B 跳、蹲、快落。分开记录键盘与触控、Canvas 与 WebGL。
2. 用 round/role/seq 串联输入、发送、服务器收包、校时映射、waitMs、封存 tick/time、入队、转发、ACK 各阶段及拒绝原因、快照水位、pending 增删和重放过滤。记录同一游戏时刻的权威/预测/显示 x、target、lastLane、vx、校正残差及道路相对位置。仅在诊断模式有界采样，不记录 token。重开前保存双端日志与录像。
3. 定位首次分歧。检查是否多发反向输入、误拒 late/clock/order、快照提前越过 pending、重放丢失或重复、权威已稳定但显示错误。用相同输入和传输时序建立修复前失败的最小回归。无法复现时只交诊断、尝试条件和缺失证据，不猜改游戏逻辑。
4. 按证据修复。保持本地即时预测和单一服务器权威。收到、执行、缓冲、快照覆盖、明确拒绝分开追踪。单独 executed 回执不能提前清除仍需重放的输入。每条有效指令只执行一次。正确过期必须有原因并收敛，禁止改写已封存结果、无条件重发、永久锁道、扩大窗口掩盖误拒、关闭碰撞或仅调平滑。

回归与验收
- 真实 WebSocket 与浏览器逐帧断言。无障碍、无新横向输入时，有效单按在模拟时间 150ms 到达 ±1.25U，target=lastLane=±1、vx=0，保持 3 秒。权威和预测同时间比对，显示校正完成后误差≤0.01U 为本次建议阈值。记录最大反向位移，任何非预期回中均失败。
- QA T01a–e 双向镜像、跨步偏移、B 组合输入、同向跨道不停、边界无积压。注入快照与回执先后、合法截止输入、真实迟包、重复、乱序、旧代次、断线恢复。正确拒绝和有效输入误拒分开统计。
- RTT 50/120/150/200/250/300ms，含抖动、单端限速及 80/20、20/80。正常≤120ms 有效指令零丢失、零重复、无卡道。分别报告输入至实际动作首帧提交 P95（试调≤50ms）、到屏、队友可见、确认、迟到率及样本量。200–300ms 需实测分路、合流、续蹲和终点协作。真实双设备和 Even 验收缺失时标待测。
- 依工程 README 运行 pnpm test:runner、node packages/shared/src/runner/levels/verify.mjs、pnpm runner 配合 tests/runner/browser.py，并列出新增测试命令。复跑样段与四套固定脚本。保留失败记录，不删断言。旧测试通过不能替代专项验收。
- 交付首次分歧证据、同条件修复前后对照、修改文件、命令与逐档结果、未测风险和本地试玩步骤。明确区分历史记录、本次实测和推测。
```
