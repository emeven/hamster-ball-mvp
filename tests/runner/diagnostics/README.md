# DEV-DIAG-001 试玩与离线分析

本地开发分支 `feat/runner-diagnostics`，基于 `sprint-1/web-runner-ab` 的 `dea64f04a8b252dfa4e3fa4faa0e274f37de2786`。此分支不更改换道、封存、碰撞、追赶或关卡规则。诊断是线索，看到自动记录不能直接判定根因。

## Even 怎么用

在工程根目录用 Node 24 和 pnpm 11 启动本地版本。

```sh
pnpm install --frozen-lockfile
pnpm runner
```

1. PC 打开 `http://localhost:2568/v3/`。另一台设备连同一局域网，打开 `http://主机局域网IP:2568/v3/`，填写六位房间号。选折返练习可隔离障碍影响，复测中后段应选 100 秒完整路线。
2. 在 [线上试玩版](https://squeak-out-s1.onrender.com/v3/) 进入房间，发生异常时点右上角声音开关旁的 **记录问题** 一次。继续玩至少 5 秒，等服务器收到各端记录。
3. 看到 **已上传 · 服务器 #XXXXXXXX · 3/3** 后，把 8 位数字发给 Codex 即可。错过提示可在右上角信号面板中点 **复制编号**。两端的服务器编号一致。显示已收到部分记录时也可以发编号，分析须标明缺失来源。只有“本机”编号、没有服务器编号时，请保留现有 JSON 导出作为兜底。自动告警不会挤占手动记录名额。
4. 刷新后用同一设备、浏览器和站点打开面板。可单条删除。IndexedDB 按最早创建顺序清理，最多 20 条或 50 MiB 压缩数据，先达到哪个就执行清理。无痕窗口、换域名、系统回收站点数据可能丢失记录。保存草稿和最终归档之间若刷新，记录可能显示“本端预存”，可导出已有片段。立即关闭页面可能只留下编号。
5. **导出本局记录** 仍提供原有本端 `report()` 的输入、事件、校正、指标和末状态，下载时去掉了房号与完整设备字符串。它没有三端逐帧数据。原 `window.squeakReport()` 和 `globalThis.squeakTrace` 继续供已有脚本使用，勿直接公开其原始数据。

默认常规画面采样上限 30 Hz，附加关键变化帧。用 `?diag=60` 取更密的画面样本，用 `?diag=off` 关闭该客户端诊断。已有查询参数时用 `&diag=off`。两端都关闭时服务器不建诊断缓冲。双方启动时显示共享说明。只有手动或自动标记才会汇集两端与服务器的游戏操作、同步数据、画面参数和故障类别。无录屏、音频、聊天内容、原始座位凭证、IP 或页面查询串。备注留在本地并写入导出文件，请勿填个人信息。局域网 HTTP 连接明文传输，限可信网络使用。

## 按服务器编号调取

每次手动记录沿用独立诊断通道发送，服务器在独立工作线程中校验来源与字段并压缩保存。编号为服务器随机分配的 8 位数字。每个来源写入后才发回确认，不把本机保存成功当成服务端确认。全服仅保留按标记时间排序的最近 3 条手动记录。第 4 条写入时覆盖最早的一条，延迟到达的旧分片不会重新占位。缓存位于单实例游戏服务的内存，休眠、重启、重新发布或归档线程重启后会清空。浏览器里显示的是历史回执，可能已经超过服务端保留范围。本机列表仍按 20 条或 50 MiB 管理。删除仅影响本机，个人备注和补填的问题类型不上传。

在已授权的开发工作区，使用 Ed25519 私钥按编号签名读取。公开服务只识别该部署绑定的公钥指纹。未授权、过期或重复请求会被拒绝。接口没有公开列表，编号本身没有访问权限。输出文件只有当前用户可读写，拒绝覆盖现有文件。

跨对话使用时，在可信的 Codex 项目环境中将已有私钥绑定为运行时密钥 `SQUEAK_READER_PEM`，保存供后续对话使用，并在新对话中选择该环境。仓库只提供工具和操作说明，不分发凭据。每个独立环境都需要授权。不要把私钥写进聊天、仓库、命令行参数、日志或环境快照。

1. 已设置 `SQUEAK_READER_PEM` 时直接在内存中读取 PEM，支持多行和字面量 `\n` 换行。空值、格式错误或密钥类型不符均报错，不尝试其他密钥。
2. 未设置该变量时，读取 `SQUEAK_READER_FILE` 指定的私钥文件。两者均未设置时读取仓库上一级的 `.squeak-reader.pem`。
3. 使用 `node tools/runner-diagnostics/fetch.mjs --fingerprint` 核对当前密钥对应的公钥指纹。403 表示签名未获授权，也要检查时钟。404 表示服务器当前没有对应报告。

```sh
ID=12345678  # 替换成实际 8 位服务器编号
OUT="$(mktemp -d)/incident.json"
node --use-env-proxy --use-system-ca tools/runner-diagnostics/fetch.mjs "$ID" "$OUT"
node tools/runner-diagnostics/index.mjs "$OUT" replay
```

运行 `node --test tests/runner/diagnostics/fetch.test.mjs` 可用临时密钥验证两种来源、签名读取和错误处理。下面的双浏览器测试也使用单独的临时测试密钥。先启动本地服务，在另一个终端使用相同的 SQUEAK_READER_FILE 路径执行 archive.py。两个终端都应取消设置 SQUEAK_READER_PEM。测试只向本机写入 4 条记录，验证两端编号、访问控制、离开房间后的读取和淘汰。未配置指纹的本地服务只做原有本机导出和临时汇集。

```sh
unset SQUEAK_READER_PEM
export SQUEAK_READER_FILE="$(mktemp -d)/reader.pem"
export RUNNER_DIAG_READER_SHA256="$(node tools/runner-diagnostics/fetch.mjs --init)"
RUNNER_PORT=2582 pnpm runner
# 另一个终端设置相同的 SQUEAK_READER_FILE 路径后
RUNNER_PORT=2582 PYTHONDONTWRITEBYTECODE=1 python3 tests/runner/diagnostics/archive.py
```

## 怎么查一个问题

从单条导出文件开始。下列命令里的 `FILE` 改成实际路径。全部导出是 JSON 数组，可加 `--number 2` 选择本机编号 2。

```sh
FILE=/tmp/incident.json
TOOL=tools/runner-diagnostics/index.mjs
node "$TOOL" "$FILE" summary
node "$TOOL" "$FILE" timeline > /tmp/events.jsonl
node "$TOOL" "$FILE" --seq A14
node "$TOOL" "$FILE" diff
node "$TOOL" "$FILE" network --speed 4 > /tmp/messages.jsonl
node "$TOOL" "$FILE" replay
node "$TOOL" "$FILE" slice --from=-1000 --to=500 --out /tmp/turn.json
node "$TOOL" /tmp/turn.json replay
```

- `summary` 先看标记前最后一条已发送输入、最终回执、标记前与随后约 250 ms 的显示值、同刻预测分歧和附近两秒最大校正。缺少的值不猜测。早期分歧可能是队友输入还在传输，需结合角色、序号和时间检索。
- `timeline` 按局内毫秒合并，省略大体积连续状态。`--seq 14` 查两个角色的序号 14，`--seq A14` 只查 A。`network` 依原采样时序输出网络记录，默认立即输出，加 `--speed 1` 按原速播放。不同机器的单调时钟不可互减。暂停期间局内时间会冻结，跨设备同毫秒的排序没有因果保证。
- `diff` 定位已采样的最早同刻分歧。`replay` 以服务器窗口内第一个完整 STEP 作为初始状态，从下一步起使用原批次有效输入和共享 `step`，逐字段对比每个权威检查点，包括碰撞历史、耐久和终局。缺少服务器、缺步、版本或关卡摘要不符时返回错误。发现差异会报告首个 tick 和字段，退出码 2。该命令验证物理轨迹，不能还原当时的公网拥塞、GPU 调度或屏幕扫描。
- `slice` 以标记为零点，单位毫秒，只创建新文件，保留来源标识和截取标记。范围按观察时间截取，权威 STEP 内的 `state.t` 受等待预算影响，通常比观察时间早。

## 数据字典

|位置|内容及判断方式|
|---|---|
|`schemaVersion / incident`|格式版本、匿名 ID、局次、标记者、手动或自动、线索、类型、备注。服务端 `tick` 是收到标记时的已模拟步，`requested` 为请求时刻，`t` 为对齐时刻。|
|`environment / gameConfig / clockMapping`|图形模式、视口、DPR、朝向、固定 seed、布局摘要、起始时钟、offset 和等待预算。来源的 `meta` 补充诊断会话、匿名房间、房主或加入者、构建与协议版本。SHA 取服务启动时的 Git HEAD 或 Render 提供的 SHA，不含未提交改动。|
|`clientA / clientB / server`|每端独立的 `meta / mark / coverage / rows`。行号 n 只在该端该局内有意义。`local` 为单调时间，`serverTime` 为估算服务器时间或服务端实测时间，`t` 为不倒退的局内记录时间，物理状态和事件另有 t 或 at。|
|`INPUT / IGNORED / PENDING / ACK / BUFFER`|仅游戏控制键、滑动方向、识别和发送时间、角色过滤、pending 增删、到达与封存、拒绝和缓冲消费。可用 round、role、seq 串联。`EFFECT` 和 `ACTION_FRAME` 分开记录首次观察到的动作事件和提交画面。`NO_FRAME` 是未观察到匹配画面。|
|`FRAME / SNAP / STEP`|位置单位 U，速度 U/s。包含横移、剩余距离、跳蹲和快落、碰撞体、受击保护、追赶距离、障碍游标。STEP 保存完整权威状态和本步有效输入。FRAME 的 projection 是球心 CSS 像素坐标，WebGL 另含相机位置和 FOV，Canvas 两项为空。|
|`CLOCK / RX / TX / LINK / PHASE`|RTT、抖动、偏移候选、样本年龄、连接阶段、恢复及积压。SNAP 保存水位、快照年龄和全量同步标识。|
|`COMPARE / REPLAY / CORRECTION`|只比较同一 tick 的先前预测和权威快照。重放区间、步数、指令、过期过滤和 A 投影分开记录。校正含同刻前后目标、方向、距离、原因与平滑时长。不能直接拿 FRAME 内不同时刻的 base 和预测相减。|
|`CONTACT / HIT / EXIT / EVENT`|障碍实例、横竖重叠、接触区间、免伤原因、实际扣血和事件号。接触结束按首次观测到离开的模拟子步记录。HIT 的速度与追赶距离读到该 tick 结束。|
|`PERF / LONG_FRAME / LONG_TASK / VISIBILITY / ERROR`|每 60 帧汇总 FPS、P95/P99。记录大于 33、50、100 ms 的长帧、重放、渲染、模拟步和支持时的 Long Task。错误仅记录类别，不记录异常正文和堆栈。|
|`timeline / anomalies / missingData / replay`|精简事件索引、异常线索、缺失端或覆盖不足、首尾检查点和检测阈值。各端 coverage 给出期望及实际范围、结束原因、采样频率、当局跳采帧数和容量丢弃标记。|

## 实现约束

- 每端独立事件与采样队列，分别最多 6144 和 2304 行。保留 30 秒并给标记传输留 2 秒余量。单端同时最多 5 个窗口，默认每类线索冷却 8 秒，同一秒的多条线索合并触发，每局最多 6 次自动触发机会。页面隐藏、断线恢复和换局隔离处理。阈值集中在共享 diagnostics 模块。
- 服务端最多 32 个诊断房间，每房 60 秒内最多 12 个待汇集问题，连接按在席的临时能力验证。每问题每来源仅收一次，独立 WebSocket 每片最多 4200 字节，最多 180 片，发送间隔 16 ms，解压上限 8 MiB。超限、版本不符、传输失败均可能仅有部分来源。本端预存和压缩使用 Worker。原始备注不经过服务器。
- 弱网可能影响估算时间和跨端排序。没有心跳响应、标签页冻结或快速离开会缩短观察窗口。设备不支持模块 Worker、CompressionStream 或 IndexedDB 时可能无法保存完整记录。观察到的首次动作依赖输入时刻和模拟事件匹配，多个同刻动作可能无法唯一归因。自动记录不是逐次故障计数器，统计拒绝率应查全部 ACK。

## 可重复测试

在工程根目录逐条运行，计时用例不并发。Python 需要 Playwright 和 Chromium。所有输出放仓库外。先在独立终端运行 `RUNNER_PORT=2582 pnpm runner`。下列命令使用本地服务器。已有脚本的 `RUNNER_URL` 可能改变代理路径，网络模拟前不要全局设置。

```sh
export CHROMIUM_BIN=/usr/bin/chromium RUNNER_PORT=2582 PYTHONDONTWRITEBYTECODE=1
export RUNNER_OUT="$(mktemp -d)"
pnpm test:runner
node packages/shared/src/runner/levels/verify.mjs
node --test tests/runner/diagnostics/*.test.mjs
python3 tests/runner/diagnostics/storage.py
python3 tests/runner/diagnostics/browser.py
python3 tests/runner/diagnostics/long.py
python3 tests/runner/diagnostics/performance.py
node tools/runner-diagnostics/index.mjs "$RUNNER_OUT/long.json" replay
node tools/runner-diagnostics/index.mjs "$RUNNER_OUT/partial.json" replay
```

最后一条应以非零状态退出并说明缺少服务器记录。专项用例不替换已有 runner 测试。浏览器用例的辅助脚本只在测试页拦截指定序号的发送。长路线用例要求脚本能按时运行到第 37 秒。环境负载过高时应保存失败现场并单独复测。

```sh
RUNNER_OUT="$(mktemp -d)" node tests/runner/drill.mjs
RTT=115 RUNNER_OUT="$(mktemp -d)" node tests/runner/drill.mjs
RUNNER_LOG="$(mktemp -d)/mid.json" node tests/runner/midgame.mjs
SWAP=1 RTT=240 RETURN_AT=73100 RUNNER_LOG="$(mktemp -d)/late.json" node tests/runner/midgame.mjs
SWAP=1 RUNNER_LOG="$(mktemp -d)/keys.json" python3 tests/runner/midgame_browser.py
RUNNER_OUT="$(mktemp -d)" python3 tests/runner/drill_browser.py
RUNNER_URL=http://127.0.0.1:2582/v3/ RUNNER_OUT="$(mktemp -d)" python3 tests/runner/browser.py
RUNNER_URL=http://127.0.0.1:2582/v3/ RUNNER_OUT="$(mktemp -d)" python3 tests/runner/frames.py
RUNNER_FULL=B RUNNER_LOG="$(mktemp -d)/full.json" node --test tests/runner/network.test.mjs
```

## 交给 06 部门的复发线索

本轮没有玩家原局 JSON。以下均来自本地可控链路。外部附件里的失败片段和诊断样本不进 Git。

1. **原有 Node 折返首轮确有回拉。** 标称 115 ms，A 加入，初始上行占 20% 后切换。第 3 个横向输入是继续向右，局内 3628.986 ms，服务器收到时为 3723.859 ms，已封存至 3633.333 ms，等待预算 83.333 ms。ACK 为 `rejected / late`，晚 4.347 ms。`reject:A3:late` 把同一时刻的 x 从 0.669 U 校正到 0，目标从 1 回到 0。该档首轮 54 次 A 操作有 1 次拒绝和 1 次大于 0.01 U 的横向校正。该用例不开新诊断，保留原断言的失败退出。单独重跑该档 54 次没有拒绝或回拉，重跑同一房型的等待预算为 133.333 ms，条件并非完全一致。
2. **原有浏览器折返首轮有一帧位置超差。** 标称 150 ms，A 加入，第 7 次输入向左，单次执行，未发生横向校正。发送后约 124 ms 与 218 ms 两次画面提交相隔约 94 ms。后一帧 x 为 −1.20 U，误差 0.05 U，违反 180–350 ms 保持断言，约 221 ms 已到 −1.25 U。原因待查。六档按原断言全部重跑通过。
3. **人为延迟的中后段回右样本。** 完整乙路线 A14 由原生左键触发，仅这条游戏消息在浏览器发送入口额外延迟 245 ms。样本中 `INPUT.at` 为 37112.599 ms，`REPLAY.rule` 从 replayed 变为 projected。服务端在 37365.341 ms 收到，已封存至 37300 ms，晚 187.401 ms，未执行。预测目标由 0 回到 1，最大同刻校正发生在 37356.199 ms 的预测状态，x 从 0.782 到 1.25 U。提交画面的 x 从约 0.504 跳至 1.25 U。期间权威目标一直为右。可确认受控样本中存在逻辑校正，不能据此断言玩家原局也是迟包，也未证明这次球已在中道稳定停留。该样本手动标记约 37.516 秒，三端完整，0 条容量丢弃，离线从 tick 448 重放到 2547，逐步比对 2099 次一致。

## 本地验收记录

Linux，Node 24.22.3，pnpm 11.25.0，Chromium 156，两个隔离浏览器上下文。没有修改原有用例或断言。

- 自动化通过 `pnpm test:runner` 28/28、专项 Node 11/11、关卡检查 4092 个分支和 2048 条胜利路线。完整乙路线网络测试 5/5 通过，B 的 RTT 约 250.6 ms，双端满耐久、零拒绝。已有 Node 中段 A14 和后段 A30 单次执行，双端终点 x 均为 0，无拒绝及横向校正。
- 浏览器通过 storage、browser、long、performance 四个专项脚本。验证 F8、390×844 触摸视口的标记与单条下载、滑动输入、换角、断线部分导出、同一编号关联、刷新保留、删除、23 次标记留下最新 20 条、中断草稿、诊断模块加载失败时游戏继续。50 MiB 字节阈值未做填满压力测试。
- 既有浏览器 midgame 脚本在 37.1 秒与 73.1 秒都执行成功，分别有 118 和 119 个保持帧，满耐久通关。该轮进行时发现早期 FRAME 采样错误，修复后单独用长路线和双浏览器专项验证了投影与实际导出。既有 browser、frames 脚本在本地诊断服务上通过。WebGL 截帧脚本是渲染冒烟检查，尚未逐像素校验 WebGL 投影。
- CLI 实测长路线样本重放 2099 步一致，截取标记前 1000 ms 到后 500 ms 小窗重放 89 步一致，时间线和 A14 检索可用，缺少服务器的文件明确拒绝物理重放。三端数据完整的长样本约 6.27 MB，导出已检查无房号字段、凭证字段、完整 URL、设备字符串或 IPv4。样本文件未提交 Git。

### BUG-001 档位记录

原有 WebSocket Node 脚本各档有 6 种房主与链路组合，每种 9 次 A 输入。除上面的额外 115 ms 首轮失败外，以下各档均 54/54、0 次拒绝与 0 次横向校正。原有浏览器脚本完整复跑每档两局，合计 A 16 次、B 12 次，均通过保持、唯一执行和无拒绝断言。表内时间取两种角色分配中较大的实际动作帧提交 P95。首轮 150 ms 的失败单列在上方，不计入复跑数值。

|标称 RTT ms|A 提交 P95 ms|B 提交 P95 ms|
|---:|---:|---:|
|50|12.3|14.7|
|120|11.9|13.2|
|150|11.8|14.2|
|200|12.6|15.3|
|250|15.5|14.9|
|300|14.3|13.4|

### 性能对照

同机 Canvas，A 为 800×540，B 为 390×844。每组 12 次方向键配对操作，随后触发 F8 并观察 6.8 秒。固定顺序各一次，表中斜线左为操作阶段，右为记录阶段。关闭组同样按键。只在测试页计时，在每帧累加 Observer 顶层调用耗时，另计整个游戏 render 回调。后者包含绘制调用、HUD 等，仍不包含 GPU 完成、屏幕扫描和独立 Worker。浏览器计时精度及系统负载会影响差值。

|采集|样本帧|诊断回调 P95 ms|render P95 ms|帧间隔 P95 ms|帧间隔 P99 ms|超过 50 ms|
|---|---:|---:|---:|---:|---:|---:|
|关闭|332 / 408|0 / 0|1.1 / 1.0|16.8 / 16.8|16.8 / 16.8|0 / 1|
|30 Hz|325 / 410|0.2 / 0.2|1.2 / 1.1|16.8 / 16.7|16.8 / 16.8|1 / 0|
|60 Hz|330 / 409|0.3 / 0.2|1.2 / 1.1|16.7 / 16.7|16.8 / 16.8|0 / 0|

本轮普通模式回调 P95 低于 0.5 ms，整个 render 的 P95 差约 0.1 ms。开发中前一轮普通模式录制阶段曾测到 render P95 3.3 ms，关闭时为 1.0 ms，诊断回调本身为 0.3 ms。不能由一次复测推断所有设备开销稳定达标。异步分片、存储、浏览器自身调度也会占用资源。

```sh
node --expose-gc tests/runner/diagnostics/memory.mjs "$RUNNER_OUT/long.json" clientA
node --expose-gc tests/runner/diagnostics/memory.mjs "$RUNNER_OUT/long.json" clientB
```

将实际客户端采样行重新装入 4 份独立队列，GC 后取平均 V8 堆增量。A 约 2.96 MB，B 约 2.95 MB。这个估计只覆盖重建的滚动队列，不包含游戏原有数组、冻结问题、压缩与渲染资源，也没有测浏览器峰值。真机触摸、移动浏览器下载兼容性、弱网大文件汇集、多人并发压力和生产服务均未验证。

## 变更索引

- `apps/client/src/runner/diagnostics/` 的 index 管理调试面板与异常事件，observe 观察输入、预测、帧与时钟，worker 处理 IndexedDB、压缩、传输和 JSON 下载。
- 同目录上层的 main、index.html、style.css 接入调试操作和导出，input 与 net 保留既有输入和重放路径并增加只读观察点。view 的 index 和 light 提供投影坐标。
- `apps/server/src/runner/index.mjs` 接入房间时间、ACK、仿真和独立连接，diagnostics 目录负责窗口、碰撞观测和限量汇集。
- `packages/shared/src/runner/diagnostics/` 包含队列、检测器、分片、同伴日志字段校验和导出结构。sim/index 只向可选观察器传递模拟子步的状态副本，不使用回调返回值。
- `tests/runner/diagnostics/` 包含本说明和专项测试。`tools/runner-diagnostics/index.mjs` 是离线入口。没有新增依赖、数据库、服务配置或外部遥测。
