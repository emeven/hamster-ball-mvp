# TECH-006｜Sprint 2 双人试玩与 ART-003 双鼠

06 技术架构与研发部 · 2026-12-16 · V0.3 · 研发验证，待 07 独立回归和制作人真机验收

[测试服](https://squeak-out-s1.onrender.com/v3/) · [PC 设计](https://www.figma.com/design/TqKpqKMXe8yvNZ0q6rCr1q/?node-id=2-8) · [手机设计](https://www.figma.com/design/TqKpqKMXe8yvNZ0q6rCr1q/?node-id=2-9) · [UI-001](../../05-ui-ux/UI-001.md) · [操作规格](../../01-game-design/GD-002-Controls.md) · [方案 D 与 GD-004](../QA-003-F1-F2.md) · [BUG-003 原始失败与复跑记录](../QA-003-F1/README.md)

## 同号组队与分享链接 · 2026-12-16

[实现 PR #63](https://github.com/emeven/hamster-ball-mvp/pull/63) · [工程提交 028ef70](https://github.com/emeven/hamster-ball-mvp/commit/028ef70c896f391784275aaafc54eab3f880d8c3) · [CI](https://github.com/emeven/hamster-ball-mvp/actions/runs/49834362150)

制作人已更新入房规则。本节取代阶段一和 UI-003 中“空号报错、旧邀请失效”的行为，保留原记录供回溯。

- 手输六位数字（可含前导零）和打开分享链接共用同一入房流程。新链接使用 roomId 参数，兼容旧版 room。两者同时提供时以 roomId 为准。链接不含座位凭证。
- 房号不存在或无人在线时，新加入者用原号创建新房，进度与准备清零。即使旧局冻结，双方均离线时也按此规则处理。旧令牌不能进入新房。若原玩家在新建前持有效令牌重连，仍按原协议恢复。
- 按服务器收到有效请求的顺序分配座位，第一位为 A，第二位为 B，满两人拒绝第三人。大厅仍可补位，准备锁定和双方换角规则不变。进行中的对局只有一人掉线时，继续保护原队友的重连资格。
- 首页随机建房保留防撞号校验。输错但有效的空号也会创建房间，双方都在等待时先对照六位数字。

回归覆盖并发三人、单人掉线、两人掉线后重建、旧凭证、前导零、复制新链接、新旧链接混合组队及倒数开跑。复现命令为 node --test tests/runner/network.test.mjs 和 python3 tests/runner/lobby-browser.py，后者需启动隔离的 runner。旧版两项新增场景均未通过，修订版房间专项 7/7。

## 阶段一 · 邀请至开跑

[PR #51](https://github.com/emeven/hamster-ball-mvp/pull/51) · [测试提交 e65d23f](https://github.com/emeven/hamster-ball-mvp/commit/e65d23f0864c9da437afa0245582d9723ba1093b) · [主线合并 07ca0e7](https://github.com/emeven/hamster-ball-mvp/commit/07ca0e7f957c2c26f12eb4a6487092c472250201)

首次集成 1e3fd51 与 ee865f1。测试服手动部署，旧版服务不发布。六位房间号或邀请链接加入。该阶段曾对空号报错，现按上方同号组队规则自动建房。右上角性能入口保留测试路线、记录导出及诊断功能。远程联机优先，单人和 PC 同机双人共用原模拟，本地模式不产生三端诊断。同机双人使用 A/D 和 ↑/↓。

BUG-004 的旧实现允许交换清空准备位，前端也无法取消本人准备。新增协议测试在旧服务端三轮均首先触发缺人准备断言。修复后房间操作绑定局次、布局摘要、座位版本及单连接递增请求号。服务端只按连接所属座位处理。双方在线且均未准备才允许交换，交换或接入更新分配版本。准备后两端禁换，本人可取消。另一方同时准备可以生效。双方就绪进入倒计时后忽略个人撤销。默认原路重试，未增加换路入口。旧版客户端应重新加载后再加入。

本地 Chromium 用独立上下文覆盖 1440×810 与 390×844。首轮软件图形环境在开跑截图超时，轻量模式关闭 GPU 合成后完成三轮房主轮换、交换、准备、双端锁定、取消、再交换与倒数开跑。样段按脚本双端满耐久并原路重开。首阶段 runner 80/80，诊断 15/15。截图为本地实测，保留本次测试房间号，已结束。

[双端首页](home.jpg) · [邀请与加入](invite.jpg) · [锁定与取消](locked.jpg)

## 阶段二 · 局内表现与同步恢复

[PR #52](https://github.com/emeven/hamster-ball-mvp/pull/52) · [测试提交 e17cf49](https://github.com/emeven/hamster-ball-mvp/commit/e17cf49a9824aa978b21ea55fd46b65b5f2d2113)

- 04 提供的双鼠 D2 静态 GLB 经离线减面后合计约 2.93 MB。加载器统一交错属性，保留材质色与顶点色，按躯干、手和脚合批。局内根据模拟姿态驱动奔跑、倾斜、跳跃、下蹲及受击。无骨骼动画。场景插槽使用本地文件、位置和缩放，不参加碰撞或胜负计算。正式商场场景尚未导入。WebGL 加载失败时回退程序模型，无 WebGL 2 时使用轻量画面。
- 局内显示角色、进度、耐久与追赶距离。沿用 BUG-003 最高 400 ms 等待及原封存规则。暂停快照附不稳定角色标识，用于区分自己和队友。UI 提示试调为弱网横幅约 3 秒，暂停 8 秒后显示退出及适用的手动重连。退出需二次确认。自动重试耗尽仍保留本局重连入口，座位有效性由服务器判定。恢复依赖权威计划和双方确认，禁止本地自行续跑。以上显示时长不改变网络判定。
- 断开加入者连接后，独立浏览器验证冻结、等待、取消退出、手动重连、恢复倒计时、双端继续且耐久一致。WebGL 初测网格合批失败，随后发现顶点色丢失，均已修复。首次截图等待错过运行窗口，改为模型就绪后直接验证操作，正式模型和阻断两份 GLB 的回退路径均成功换至左道。

[WebGL 双鼠与横移](d2.jpg) · [双端恢复过程](recovery.jpg)

## 阶段三 · ART-003 正式双鼠

[资产与约定](../../04-art/ART-003.md) · [资产 PR #50](https://github.com/emeven/hamster-ball-mvp/pull/50) · [接入 PR #56](https://github.com/emeven/hamster-ball-mvp/pull/56) · [测试服 c3c9c01](https://github.com/emeven/hamster-ball-mvp/commit/c3c9c018e0684819d979a464ff1bbb1880bc4d30) · [主线 7006d18](https://github.com/emeven/hamster-ball-mvp/commit/7006d1854b6fac55bcb4f1deae30057002aabd0a) · [CI](https://github.com/emeven/hamster-ball-mvp/actions/runs/49808159399)

已删除阶段二两份过渡模型。测试服部署 dep-dch95m6k1f9s739m1of0 已上线。从 /v3/assets/characters/ 下载 Hamster.glb 和 Mouse.glb，合计 1,516,256 字节，两份 SHA-256 均与构建产物一致。每只 14 根骨骼，分别为 26,634 和 22,222 个三角形。动画使用模拟时间，跑步相差四分之一周期，常规动作过渡 70 ms，快落直接切换。暂停不推进动作时间。没有修改权威碰撞、关卡或联机补偿。正常加载和拦截两份 GLB 的本地实玩均完成左移，拦截时使用回退模型。

- 球内检查覆盖 Idle 75 帧、Run 89 帧、Jump 90 帧、FastFall 7 帧、Crouch 107 帧和 Hit 27 帧，含快落接蹲、跳跃打断、连续下蹲与模拟受击。首次快落顶点越过中线 0.030 U，不能据此认定两鼠相撞。共同缩放调至 0.163，横向位置 ±0.226 U。复测 395 帧逐顶点检查，未压缩局部坐标下距球壳最小约 0.0162 U，距中线最小约 0.0064 U。压缩时球和双鼠共用变换。未穷举所有动作相位、配饰自穿插及镜头遮挡。
- 后追镜头在 390×844 竖屏起跳时过于贴边，纵深从约 1.95 调到 2.12 U，保留原视角。PC 960×540 下蹲时球底接近画面下缘，需确认实机遮挡。两组拼图均为本地 WebGL 渲染器注入姿态，依次为待机、跑、跳、快落、蹲、受击、左、右。
- 软件渲染 SwiftShader 预热 6 帧后取 30 个帧间隔，诊断用同步像素读取强制 GPU 完成。手机视口 DPR 2 实际缓冲 487×1055，P50/P95 为 133.3/216.7 ms。PC 为 100.0/299.9 ms。早期异步采样波动很大，不能与同步结果直接比较。此处不能推导实体设备帧率或输入到显示时延。07 应以真机同时测双人网络、长帧、热态持续运行和动作可读性。

[开跑实测](ART003-run.jpg) · [PC 后追镜头](ART003-PC.jpg) · [移动后追镜头](ART003-mobile.jpg)

## 回归记录

[07 阶段一独立验证](../../07-testing/QA-004/S2-e65d23f/README.md) 覆盖 BUG-004 核心流程，范围限 e65d23f。阶段二 Node 24 本地四轮分别为 78、79、78、78 项通过（共 80）。T02 出现等待预算升至 350/400 ms，另有 T08d/T10b 和 BUG-002 恢复超时。曾观察到恢复计划撤销后重新等待确认，测试辅助流程仅确认首份计划，尚不能据此认定每次失败原因。Node 22 串行一次 80/80，无法归因于 Node 版本。

阶段三构建和诊断 15/15 通过。Node 22.24.0 串行首轮 79/80，T08d/T10b 在等待双方恢复时超时。保持原断言独立复跑 3/3，全量再跑 80/80。仍待独立回归确认重连稳定性。

## 阶段一至三的边界和复现

两端设计通过 Figma 网页查看，接口配额已用尽。首页、邀请和准备使用已验收 UI-001 画面切片和独立 DOM 控件，非 Figma 原图层逐项导出。大厅角色仍是静态画面，缺少击掌、准备姿态和环绕转场。字号、背景接缝、房间码输入格、HUD 与弱网提示仍有差异。尚未实测实体手机键盘、触屏手势、跨区网络、最终 100 秒全程、完整弱网矩阵和端到端手感。BUG-005 及 QA-004 独立跟踪，不凭通关或 CI 关闭。

在仓库根目录装好锁定依赖，执行以下命令。浏览器用例依赖 Python Playwright 和 Chromium，必要时用 CHROMIUM_BIN 指定路径。另开终端运行 pnpm runner 后执行浏览器用例，计时类测试和软件 WebGL 分开运行。

~~~sh
pnpm install --frozen-lockfile
pnpm build
pnpm test:runner
node --test --test-concurrency=1 tests/runner/*.test.mjs
node tests/runner/actors.mjs
node --test tests/runner/diagnostics/*.test.mjs
python3 tests/runner/f2-browser.py
python3 tests/runner/protection-browser.py
python3 tests/runner/d2-browser.py
python3 tests/runner/art003-browser.py
~~~

## UI-003 补充交付与大厅座位释放

[05 走查基线](../../05-ui-ux/UI-003.md) · [资源 PR #58](https://github.com/emeven/hamster-ball-mvp/pull/58) · [修复 PR #61](https://github.com/emeven/hamster-ball-mvp/pull/61) · [测试版本 24fc1f2](https://github.com/emeven/hamster-ball-mvp/commit/24fc1f26bb4c135d256a0af9ecc4b3ec58b4bf29) · [CI](https://github.com/emeven/hamster-ball-mvp/actions/runs/49821074837)

### 房间退出和补位

旧版按在线连接数显示人数，按包含离线座位的数组长度判断满员。未收到 leave 时，关页、倒计时掉线和空房可残留座位 60 秒。旧版 WebSocket 对照 4 项中 3 项失败，正常送达 leave 的用例通过。无法仅凭这一组复现认定制作人当次的断开原因。

- 主动退出先发 leave，等待服务器关闭连接，最多等 1.2 秒再返回首页。该等待不能保证断网时消息送达。
- 大厅、结算及因掉线取消的倒计时允许补位。原玩家在补位前仍可凭令牌恢复，补位时撤销该离线令牌，重置准备和局次。房主离开不影响剩余在线玩家继续使用原邀请码。最后一个连接离开非对局房间时立即销毁房间，本阶段旧邀请曾提示不存在，现打开链接可按原号重建。正常满员仍拒绝第三人。
- 进行中或同步暂停时保留 BUG-003 恢复机制。纯断线保留原队友重连资格，暂停时有离线队友则明确告知新玩家正在等待原队友。未收到明确退出且无人在线的冻结对局仍受原 60 秒超时保护。网络丢失到服务端检测断线之间也可能有短暂延迟。

### 视觉与交互

核验 #58 的 21 个 SVG 和透明 Logo。另从 Figma [PC 85:72](https://www.figma.com/design/TqKpqKMXe8yvNZ0q6rCr1q/?node-id=85-72) 与 [手机 85:35](https://www.figma.com/design/TqKpqKMXe8yvNZ0q6rCr1q/?node-id=85-35) 导出无字画板并转 WebP。准备页移除旧字底图和横向遮挡，白字、绿勾和下划线随服务端状态更新。手机首页、邀请、加入、准备共用连续背景，使用透明标题。接入独立票券、锁定、图标、六格输入及弱网木牌。N15 默认聚焦「继续等待」，过滤按键长按重复触发。

[PC 准备](UI003-desktop-ready.jpg) · [手机首页、加入和准备](UI003-mobile.jpg) · [退出确认](UI003-confirm.jpg)

以上为本地 Chromium 实测，手机为模拟视口。准备角色仍共用 F05 静态表情，手机首页与邀请也沿用该场景。未完成逐状态表情切换、环绕转场、N16 独立提示页、真机软键盘及跨区验收。未改关卡、球内模型、判定或补偿预算。

### 复核范围

- 新增 5 项网络检查均通过。多浏览器实测前导零、退格、关页补位、主客退出及失效邀请通过。三轮双浏览器锁角与开跑通过。模拟断线、确认焦点、取消退出、重新连接、恢复倒计时和继续游戏通过。
- 构建和诊断 15/15 通过。早期关闭监听与测试替身不兼容，已处理。Node 22 串行首轮 83/85，T08d/T10b 和 BUG-002 400 ms 恢复超时，保持原断言全量复跑 85/85。历史计时风险仍跟踪，未据此放行弱网。
- 复现沿用上一节命令，另运行 python3 tests/runner/lobby-browser.py。仅在隔离的测试房间执行。

[返回文档目录](../../README.md)
