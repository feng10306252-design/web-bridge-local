# 回归测试记录

`npm test`：本机 Node.js 24.22.3，11/11 通过。

- 2 项：沿用的通用执行状态策略、过期/未来时间戳处理。
- 1 项：真实 `node core/server.mjs` CLI 子进程，健康检查、鉴权、模型查询、普通 Chat 请求。
- 1 项：等待队列取消，不会调用上游，空位释放。
- 7 项：真实隔离 HTTP 回环服务；Models、Chat、SSE、工具调用、Responses 和图像接口的 wire contract；错误 key、来源和 Host；HTTP 429 及 Retry-After、拒绝重定向；请求体限制；FIFO/队列饱和；超时不重提；配置防误用。

`npm run demo` 演示页实际执行 4 次本机合成调用（普通、流式、工具及模型清单），无真实账号、无云端调用。图像接口测试验证协议传递，不代表实际生成或解码图像。真实外部上游的模型、费用、速率与能力需自行依其官方入口验证。

## 独立网页端到端验证

`npm test` 包含原 API 模式测试及网页传输协议的 HTTP 测试。另提供可选 Python Playwright + Chromium 的真实页面测试（不属于产品运行依赖）：

```sh
python -m pip install playwright==1.62.0
python -m playwright install chromium --only-shell
python tests/browser_e2e.py
```

测试启动实际 `node core/server.mjs` 网页模式，加载示例A/B与另一独立本地 Origin 页面，测试4个模型ID、真实 DOM 对话更新、模型与会话隔离、实时 SSE、页面原生函数事件与下游工具结果、错误和取消；不会访问外部模型，也不读取用户浏览器配置。可选 `WEB_BRIDGE_CHROMIUM_PATH` 指定已安装兼容 Chromium；`WEB_BRIDGE_EVIDENCE_DIR` 将测试生成的真实截图保存至独立目录。
