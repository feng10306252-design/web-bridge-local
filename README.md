# Web Bridge Local · 本地 API 网页桥

[English](README.en.md) · 2.0.0-rc.1（公开预发布）。由原本的本地 Web Bridge 核心演进而来：保留本机 HTTP 路由、排队执行、请求生命周期和实时健康页，重构为**显式授权的 API 上游**。这不是 ChatGPT Plus 转 API；不使用浏览器登录态、Cookie、网页内容抓取或调试接口。

## 功能
- 本地 `GET /health`、浏览器状态页，展示队列及请求计数，不展示请求内容或密钥。
- `GET /v1/models`、`POST /v1/chat/completions` 原样转发上游响应，包括 SSE 和工具调用。
- `POST /v1/responses`、图像生成和编辑路由：需要上游原生支持。不模拟不存在的功能。
- 本地 Bearer Key 与上游密钥分离；只监听 127.0.0.1；校验 Host/Origin；不跟随重定向，不转发 Cookie。请求体、并发、队列、超时均有界。
- 零 Node 运行时依赖，Node.js 22+（Windows/Linux/macOS）。

## 本地无费用演示
```sh
npm test
npm run demo
```
演示仅访问自建合成测试上游，不接触任何真实账号或云端。控制台会打印本机状态页地址。按 Ctrl+C 停止。

## 配置真实授权 API（PowerShell）
用户应在本机安全设置环境变量。标准 API 可能有独立费用、速率限制和服务条款；在确认自己账户许可/费用后使用。
```powershell
$env:WEB_BRIDGE_UPSTREAM_URL = 'http://127.0.0.1:1234/v1'
$env:WEB_BRIDGE_API_KEY = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
# 若上游需要 API Key，由本人在本地设置 WEB_BRIDGE_UPSTREAM_API_KEY；勿写入公开文件。
npm start
```
默认端口 3456，可通过 WEB_BRIDGE_PORT 更改。请不要和旧版本同时占用同一端口。打开 `http://127.0.0.1:3456/` 查看运行状态，客户端 Base URL 为 `http://127.0.0.1:3456/v1`，使用 WEB_BRIDGE_API_KEY 鉴权。默认上游示例是本机 LM Studio 地址，须由本人预先运行并授权。真实接口的能力与模型列表以账号实际可用为准。云端 HTTPS 上游要求自己的授权 API Key；不会创建账号、轮换密钥、重复提交或绕过用量限制。

## 验证
`npm test` 会启动隔离的桥和自建合成 API，测试真实 HTTP 入口、普通/流式/工具调用、原生 Responses、图像路由、队列、访问控制以及异常返回。演示数据和测试上游不含个人信息。

## 维护范围
这是原本 Web Bridge 的安全公开版本，未包含旧版浏览器登录态适配、调试权限、第三方 vendored 代码、运行缓存、私人配置或 Git 历史。详见 `docs/MIGRATION.md`。

## 许可证

本仓库以 [MIT 许可证](LICENSE) 开源。此许可仅涵盖本仓库所含代码和文档，不涵盖未发布的原项目或第三方服务。
