# 首版原型本地验证

- 客户端和服务端 TypeScript 检查、Vite 生产构建、Three 模块复制通过。旧版主包仍有体积警告。
- node tests/v2-physics.cjs 通过。覆盖同向、单人、反向、碰撞、压扁、掉落检查点、自动通关及重复运行一致性。测试输入约 11.85 秒完成，不能代表真人用时。
- node --experimental-eventsource tests/net.test.cjs 通过。两个客户端、满房、输入、重开及断开行为使用本地 Express 验证。
- 启动完整服务后，根路径、/health、/v2/、游戏脚本、Three 核心模块、SSE 订阅本地均返回 HTTP 200。
- 仍需真机确认触控、弱网延迟、玩家 B 操作感受、晕动感和无指导上手时间。
