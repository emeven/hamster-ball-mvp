# BUG-003 F1 局中弱网恢复与重连验证

06 技术架构与研发部 · V0.3 Sprint 1 · 2026-12-16

**结论**　固定样段原先在 220→500/600 ms 的两局中连续拒绝了全部 16 次操作，双局被追上。引入运行期探测、统一升档和同步暂停后，双浏览器按相同方案首次复跑两局均执行全部操作，满耐久通关。两项旧重连测试适配后，runner 从 75/77 到 77/77，诊断 15/15。**50 ms 浏览器两次都只剩 4 点耐久，未通过满耐久断言。** 仍需 07 独立回归和双设备验证，未作版本放行。

|版本|作用|
|---|---|
|[4bb1b5d](https://github.com/emeven/hamster-ball-mvp/commit/4bb1b5dd8761797efc144e8fb3cb48feb6ec0ce5)|修复前运行基准。原 [QA-003 §02](../../07-testing/QA-003.md) 的 12 局、60 次迟拒与下述 06 复现分开计数|
|[1e3fd51](https://github.com/emeven/hamster-ball-mvp/commit/1e3fd5170f5e48a16f66fcd436b0b9f89939a6f0)|已部署的 V0.3 独立分支版本。部署与线上回读沿用原记录，本次未重新部署|
|[ee865f1](https://github.com/emeven/hamster-ball-mvp/commit/ee865f15b0fad8f2f68f04ed644ea3362d60bf3d)|从 1e3fd51 分出的 test/qa003-f1-reconnect。仅更新 tests/runner/network.test.mjs，未合并，游戏代码与部署版一致|

[完整自动化清单](tests.csv) 含 77 项 runner 和 15 项诊断，列出两个提交的逐项结果。[双浏览器逐局结果](browser.csv) 覆盖 30 局，含失败及重复场次。[双端时序摘要](timing.csv) 按同一场景拆分为 60 条角色记录。空白表示没有观测值。通关、满耐久与脚本通过是三个不同条件。

## 运行期改动与三组对照

[原方案](../QA-003-F1-F2.md) 和 [TECH-002 §2、4、8](../TECH-002-V0.3.md) 给出参数及原封存规则。开局等待 200 ms 时，对称 500/600 ms 链路仅上行就需约 250/300 ms。原实现仍按开局水位封存。F1 分端计数，首次 late 立即校时并升档，连续超预算按 P95 估算全房统一等待，局中只升不降，最高 400 ms。从首个未封存步生效。客户端显示弱网、同步暂停、等待队友与恢复倒计时。已迟拒的动作不补发，已封存的扣罚和终局保留。

固定 sample 样段，A 负责换道，B 负责跳跃。计划游戏时刻以 ms 计，A 右 3400、B 跳 4900、A 左 8300 和 8400、B 跳 8500、A 右 9500 和 10700、B 跳 10900。low 从 220 开局，约 750 ms 切换。high 从开局就给目标链路。stable 维持稳定链路。场景后缀依次表示标称 RTT、恶化角色和房主角色。

|服务端固定输入对照|覆盖|结果|
|---|---|---|
|low 低预算突变|500、600 × 仅 A、仅 B、双端 × A、B 房主|12/12 满耐久，96/96 执行，等待 200→350 或 400 ms|
|high 匹配高预算|同一组 12 种组合|12/12 满耐久，96/96 执行|
|stable 稳定链路|逐一对应 12 种组合，实际始终 220 ms|12/12 满耐久，96/96 执行|

这 36 组使用虚拟单调时钟，以 5 ms 调度真实 Room、探测和封存，均无暂停。精确 500 ms 的调档目标是 350 ms，真实 TCP 测得 P95 略高于 500 ms 时可取到 400 ms。双浏览器还受主线程调度及录屏影响。下表按历史批次分别统计，不与服务端矩阵相加。

|双浏览器场景|首轮观测|后续记录|
|---|---|---|
|low，双端，A 房主|baseline 两局均 8/8 late、耐久 1、被追上|first-fix 两局均 0 late、耐久 5，等待 200→400，500 和 600 分别从第 90、111 步生效|
|修复后 low 全组合|每种组合取第一局，12 局均通关，11 局满耐久，95/96 执行。600 双端 B 房主 A4 迟 1.52 ms，A5 有效，耐久 3|rerun 同场满耐久|
|high 双端|500 档 B 实测 RTT 最大 1188.8 ms，A4、B1、B3 迟拒，B2 正常，未触发连续阈值，耐久 2。600 档满耐久|supplement 500 档满耐久|
|稳定与长帧|110、250、300 ms 和 A 端约 330 ms 长帧均满耐久，未暂停。250 档 A 本地提交 P95 仍达 173.7 ms|50 档两局均无暂停。首次 A1 传输与排队合计 110.73 ms，迟 18.45 ms，第 209 步等待 83.33→150。复跑 8/8 执行，B2 到 8792.82 ms 才起跳，距接触仅 7.18 ms，两局均扣 1|
|重连 B|first-fix 脚本串行等待两端，错过 B 暂停，发出 0 条而失败。修正等待顺序后 browser 满耐久|rerun 在 K=216 对齐，8/8 执行，B2 在 8806.23 ms 起跳，晚于 8800 ms 接触，扣 1。reconnect-final 满耐久|
|1000 ms 双端|额外两次换道触发冻结，先恢复 A，4 秒后再恢复 B|共同恢复后计划内 8/8 执行，满耐久。重开等待 400→133.33 ms，代次回到 0|

baseline 是改动前记录。first-fix 和 browser 来自开发初版，rerun 和补测经过握手等加固，最终提交另处理了冻结时重复保存同一步历史。双浏览器为既有实测，本次只重跑自动化测试。未在最终提交逐项重跑 36 组双浏览器、100 秒完整路线、真实双设备、蜂窝与跨区链路，也未测物理屏幕呈现延迟。

## D1–D5 验收映射

序号对应 tests.csv 的 runner 行。以下为 06 已观测范围，保留上表中的未通过项。

|编号|覆盖与证据|结果及边界|
|---|---|---|
|D1|1–3、44、54–63，单尖峰、时钟矛盾、长帧、正常链路及探测超时|校时与限流通过。50 和 110 档无无故暂停。50 档仍有一次迟拒及两局扣罚|
|D2|8–43，三组矩阵，浏览器 low 12 种组合与 high 样本|退化时可恢复控制，含首次 late 后的有效动作。保留零散迟拒和终局延迟，浏览器 high 未覆盖全部组合|
|D3|1、4–7、44，窗口边界前 1 ms、等号和后 1 ms、断联、接触、保护、过线|同端 2 秒连续两次或 5 秒累计三次 late 触发。正常入队打断连续计数，角色不混算。已发探测连续 2 秒无有效往返同样暂停。冻结后半途换道、跳蹲及缓冲、保护、追赶、耐久、障碍和胜负不推进，已结算结果保留|
|D4|3、4、7、45、46、48、53，单端先恢复、倒计时中断、重连及旧代次|两端按同一 K 和水位恢复，撤销失效计划，旧 ACK、转发和事件不重放。首个新边沿仅执行一次。重连旧测试适配后均通过|
|D5|6、8–43、45，反复暂停、重开及双端计时|多次恢复无补跑，重开低档。1000 档浏览器一次冻结约 14.9 秒。见 timing.csv 的预算步、提示、双方提交、碰撞和终局时延|

恢复顺序为冻结完整步 K 并提升代次，逐条作废未封存旧输入并清除预测，双方重新校时并连续稳定 3 秒，双端确认全量基线和同一计划，最后由服务器唯一提交并从 K 续算。稳定期每端至少 6 个新样本，检查新鲜度、中点偏移、往返预算和最近 3 次校正上行。计划分发至少 1 秒，倒计时 3 秒。任一端缺确认、掉线或质量再次恶化都要作废计划。暂停墙钟不进入模拟。

## 脱敏时序摘录

以局、恢复代次、角色和序号对齐。运行中游戏时间约为本机单调时刻加偏移再减起跑锚点，冻结时取 K 的状态时间，恢复后用新锚点。两页本机时钟不能直接相减。到位取目标道中心 ±0.01 U 或跳起第一帧。提交时刻取绘制提交样本。下列时间单位均为 ms。

|局与动作|动作时刻 / 服务端收包游戏时刻 / 已封存水位|回执及显示|
|---|---|---|
|baseline 500 双端 A1|3497.05 / 3753.16 / 3533.33|late 36.28。事件 1 在 3900 碰撞，A 到达延迟 461.15，HUD 延迟 489.25|
|first-fix 同场 A1|3441.18 / 3691.53 / 3283.33|执行，A 本地提交延迟 24.9，B 观察提交延迟 523.81，A 到位 3604.98，首份到位权威快照 3600|
|browser 600 双端 B 房主 A4|9531.81 / 9949.99 / 9533.33|late 1.52，保留扣罚|
|rerun 1000 双端 A3|3413.63 / 3471.05 / 3066.67|恢复后新输入执行一次，到位 3567.33|

1000 档 A1、A2 分别迟 102.04、87.38。第 140 步升档，双方在 K=150、游戏时间 2500、状态摘要 e12268d1 冻结。A 弱网、暂停、倒计时本机时刻为 8057.1、8441.1、20296.6，B 为 7106、7492.1、19346.7。暂停时长 A 14928、B 14919。A 单独恢复期间无推进。500 档终局到达延迟由首败 A/B 471.43/478.66 变为首次修复后 658.04/657.42，600 档由 522.58/522.37 变为 704.49/703.12。增加等待改善接收机会，同时增加结算反馈延迟。

## 首败、重连适配与复跑

|证据文件|执行结果|定位|
|---|---|---|
|units-first.log、units-2.log|39/43、7/43|开发期夹具的等待与基线确认时机、终局事件名有误。第二轮误删矩阵时间推进导致 36 项失败。最终 F1 专项 46/46|
|runner.log、runner-final.log|74/76、75/77|两个版本的用例总数不同。均保留以下两项旧重连失败|
|first.log，1e3fd51|0/2，退出 1|T08d/T10b 在旧文件第 92 行等待 resume 超时。BUG-002 400 ms 在第 296 行未满足 `ack.receivedGameTime-at>=198+extra`|
|runner-1.log|77/77，退出 0|首次适配后 T08d/T10b 与 BUG-002 分别在 K=10、90 恢复|
|runner-2.log，ee865f1|77/77，跳过 0，退出 0，55.952 秒|改用计划绝对时刻等式核对倒计时，避免浮点相减。K=12、90，等待 150、350 ms。两项均为代次 1、计划版本 1、倒计时 3000 ms|
|diag.log，ee865f1|15/15，退出 0|诊断专项复跑。原版另有 build 通过、诊断双浏览器通过及 sample.json 离线 replay 327/327 步一致|

第一项的旧客户端没有应答应用探测，另一用例只原样回显，均未完成新协议的基线和计划确认。第一项以 6 秒等待直接恢复，短于稳定、分发和倒计时所需总时长。第二项在暂停中按旧代次发第三个动作，收到的回执不满足运行期传输时延断言。

测试客户端与服务端同进程，共用单调时钟，按真实收包时间应答编号探测。双方重算布局和基线摘要，核对同一局次、代次与 K，再发 baselineAck。核对稳定和分发时长、共同计划及倒计时后发 planAck。两端收到同版本提交、验证时间锚点、完整状态、事件和 ACK 水位后，才用新代次发动作。各阶段保留原等待限时。原文件 51 条断言全部保留，包含越权、重复、旧局、三次上行突发、真实封存迟拒和落道检查。

## 复现

原环境为 Linux x86_64、Node 24.22.3、pnpm 11.25.0、Python 3.12.14、Playwright 1.62.0、Chromium 156.0.8078.79。F1 录像使用两个独立无头进程，各为 420×640 Canvas。以下在仓库根目录执行，使用独立新目录，保留失败退出码。测试提交未并入 main。

```sh
git fetch origin sprint-1/web-runner-ab test/qa003-f1-reconnect
git worktree add --detach ../f1-old 4bb1b5dd8761797efc144e8fb3cb48feb6ec0ce5
git worktree add --detach ../f1-release 1e3fd5170f5e48a16f66fcd436b0b9f89939a6f0
git worktree add --detach ../f1-tests ee865f15b0fad8f2f68f04ed644ea3362d60bf3d
cd ../f1-release
pnpm install --frozen-lockfile
node --test --test-name-pattern='T08d/T10b|BUG-002 400 ms' tests/runner/network.test.mjs
```

预期上条命令两项失败。保留输出，另行执行下列命令。

```sh
cd ../f1-tests
pnpm install --frozen-lockfile
pnpm test:runner
node --test tests/runner/diagnostics/*.test.mjs
F1_OUT="$(mktemp -d)" node --test tests/runner/f1.test.mjs
```

在 f1-old 目录安装锁定依赖并执行 `RUNNER_PORT=2582 pnpm runner`，另在 f1-tests 执行 `RUNNER_PORT=2584 pnpm runner`。从 f1-tests 第三个终端运行脚本，按实际路径指定 Chromium。浏览器断言失败会返回非零，保留该批次目录再继续。CASE 名相同的复跑使用新目录。历史开发中间版的调度和故障无法保证逐帧重现。

```sh
python3 -m pip install playwright==1.62.0
python3 -m playwright install ffmpeg
export CHROMIUM_BIN=/usr/bin/chromium RUNNER_PORT=2584
out="$(mktemp -d)"
echo "$out"
BASELINE=1 RUNNER_PORT=2582 RUNNER_OUT="$out/base" python3 tests/runner/f1-browser.py
RUNNER_OUT="$out/fixed" python3 tests/runner/f1-browser.py
CASES='low-500-A-A low-500-A-B low-500-B-A low-500-B-B low-500-AB-B low-600-A-A low-600-A-B low-600-B-A low-600-B-B low-600-AB-B' RUNNER_OUT="$out/low" python3 tests/runner/f1-browser.py
CASES='high-500-AB-A high-600-AB-B stable-50-AB-B stable-110-AB-A stable-250-AB-B stable-300-AB-A frame-220-A-A' RUNNER_OUT="$out/controls" python3 tests/runner/f1-browser.py
CASES='freeze-1000-AB-A reconnect-220-B-B' RUNNER_OUT="$out/recovery" python3 tests/runner/f1-browser.py
RUNNER_OUT="$out/diag" python3 tests/runner/diagnostics/browser.py
node tools/runner-diagnostics/index.mjs "$out/diag/sample.json" replay
```

## 原始证据与完整性

[原包逐文件清单](manifest.csv) 列出 194 项原始归档成员及 11 项补充成员的路径、未压缩字节数和 SHA256。[录像分包清单](volumes.csv) 列出每包字节数、SHA256 和场景。原始日志与录像仅保存在 ChatGPT 个人文件库页面《BUG-003 F1 原始测试证据与双端录像》，入口随交付提供。跨账号访问未经验证。

|包名|内容|字节|SHA256|
|---|---|---:|---|
|F1-evidence.zip|134 项原记录|3821503|`81ff543296f7fdb415b82cfcd9be1d606dae5600c76d292a9378ddc3358d11b5`|
|F1-video.zip|30 局共 60 个 WebM|129106883|`38d7e1dffdf274fa7ab9ae3ef1ba43fafce52b5e08d4872786ae2f9afab29f47`|
|F1-reconnect.zip|11 项补充记录，含退出码、清单与还原脚本|20967|`0b4dcd8841381d967768f7b7a6d1fb2d72af2f0b8446ad93488c04383ed3cc0b`|

录像按场次分为 16 个可单独解压的 ZIP。把 16 包和补充包中的 restore.py 放入同一空目录，执行 `python3.12 restore.py` 还原并校验原包。已与原 ZIP 逐字节比对一致。下载文件名若附带标识，以 SHA256 为准。原记录的 results.csv 可定位局次，actions.csv 和 events.csv 再按角色、序号及事件号关联 A、B 记录和录像。
