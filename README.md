# Web Bridge Local · 本地授权网页对话桥

[English](README.en.md) · 2.1.0-rc.1（预发布）

一个厂商无关的网页对话 → 本地 API → Agent / 合规额度管理器的桥接框架。由原本的 Web Bridge 核心演进：保留安全本地 HTTP、任务队列、实时状态页及标准 API 传输，同时新增**页面主动授权接入**的真实网页对话传输。

```text
Agent / 合规的调用管理器
        │ 本地 OpenAI-compatible Chat Completions
        ▼
Web Bridge Local（模型发现、会话标识、独立鉴权、FIFO）
        │ 按注册的模型 ID 精确路由，流式事件
        ▼
用户自有或明确授权集成的网页 A、B、……
        │ 网页自身的聊天逻辑 / 获授权模型 / 原生事件
        └── 文本增量、原生函数调用、完成或明确错误
```

**厂商无关不等于任意网站即插即用。** 页面的所有者或服务提供方必须明确允许该集成，并提供可调用的聊天处理器或事件接口；网页主动接入本桥。本项目不抓取 ChatGPT 等消费端网页版登录态、不读取 Cookie、不注入任意网站、不绕过验证码、限额、订阅或服务规则；尚未适配任何第三方真实消费网页。不会自动轮换账号或把请求发给另一模型来规避 429。

## 两种独立工作模式

| 功能 | 网页模式 `WEB_BRIDGE_MODE=webpage` | API 模式（默认） |
|---|---|---|
| 上游 | 显式接入的网页处理器 | 已授权标准 API |
| 模型发现 | 活跃页面注册的模型 ID / 能力 | 上游原生 Models |
| 普通/流式 Chat Completions | 网页实时事件 | 原样转发 |
| 函数工具调用 | 仅声明且实际返回原生调用的模型 | 上游原生支持 |
| Responses、图片生成和编辑 | 本版不提供，明确返回 404 | 上游原生支持 |
| 鉴权 | 客户端密钥 + 独立页面密钥 + 精确 Origin | 客户端密钥 + 独立上游密钥 |

两种模式共用同一 CLI，零第三方运行依赖，Node.js 22+（Windows/Linux/macOS）；每个桥实例只启用一种模式。网页模型当前支持文本消息和声明过的函数工具、参数，不模拟视觉、推理、用量或网站权限。

## 1. 立即体验真实网页模式（无云端费用）

```sh
npm test
npm run demo:webpage
```

控制台打印只对此次离线演示有效的随机页面密钥和客户端密钥。打开本机状态页 `http://127.0.0.1:3456/`，进入示例页面 A 和 B，分别输入**页面密钥**并点击「连接网页桥」。两个示例具有不同页面结构、共三个注册模型；网页内的合成聊天处理器真实收到请求并回传文本/工具事件。不是外部 AI 模型，也不会请求任何第三方云端服务。不要分享控制台上的密钥。

用客户端密钥调用本地 API。PowerShell（在引号内填刚才终端打印的**客户端密钥**，不是页面密钥）：

```powershell
$headers = @{ Authorization = 'Bearer <CLIENT_KEY>'; 'X-Web-Bridge-Session' = 'demo-session-a' }
Invoke-RestMethod -Uri 'http://127.0.0.1:3456/v1/models' -Headers $headers
$body = @{ model='demo-a-text'; messages=@(@{role='user';content='你好，网页桥'});stream=$false } | ConvertTo-Json -Depth 10
Invoke-RestMethod -Uri 'http://127.0.0.1:3456/v1/chat/completions' -Method Post -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $body
```

示例页面会实际显示这条请求和自身生成的回复。支持流式的客户端设置 `stream: true`，本桥转发页面每段真实增量；工具调用由页面原生返回，桥不自动运行工具。更多接入方法见 [页面适配协议](docs/WEBPAGE_ADAPTER.md)。

## 2. 配置真实授权网页

生产使用默认关闭演示页。自有/授权网页集成 `webpage/adapter.mjs`，提供自己的对话处理器和能力声明（详见协议文档）。必须主动授权连接；没有连接的网页不会被列为模型。

```powershell
$env:WEB_BRIDGE_MODE='webpage'
$env:WEB_BRIDGE_API_KEY = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
$env:WEB_BRIDGE_PAGE_KEY = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
# 只有你有权接入的页面，才可设置精确 Origin；多个 Origin 逗号分隔
# $env:WEB_BRIDGE_PAGE_ORIGINS='https://你的授权网页域名'
npm start
```

下游 Agent/合规调用管理器：Base URL `http://127.0.0.1:3456/v1`，使用 `WEB_BRIDGE_API_KEY`，模型从 `GET /v1/models` 发现；网页能力详见鉴权的 `GET /v1/page-adapters`。客户端必须支持 Chat Completions 协议。仅支持 Responses 的客户端不能直接使用本版网页模式。通过调用管理器使用多个合法模型，不得共享不允许共享的账户、凭据或额度；429 按页面上游返回处理。

浏览器跨来源访问本地桥必须符合浏览器安全与本地网络权限；不可绕过浏览器拒绝。页面令牌仅在该可信页面内存使用，勿写浏览器存储、截图或提交。保持运行中的页面开放，断开/休眠导致心跳失效时模型从列表移除；不会自动重放请求。

## 3. 保留旧版标准 API 模式

```sh
npm run demo
```

原标准 API 模式仍默认使用。配置真实 API 上游（PowerShell）：

```powershell
$env:WEB_BRIDGE_MODE='api'
$env:WEB_BRIDGE_UPSTREAM_URL='http://127.0.0.1:1234/v1'
$env:WEB_BRIDGE_API_KEY = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
# 若上游需要 API Key，由本人在本机设置 WEB_BRIDGE_UPSTREAM_API_KEY。
npm start
```

支持原生 Models、Chat Completions、Responses 和图像路由；对应功能须上游提供。标准 API 可能有独立费用、用量与速率限制。默认端口 3456，可通过 WEB_BRIDGE_PORT 更改；两个模式或旧版本不能同时占用相同端口。

## 安全与验证

- 仅监听回环地址，独立客户端/页面/上游密钥，授权 Origin 检查、任务租约与顺序校验、连接心跳及取消/超时、有界队列与请求/响应大小。
- 页面拥有自己的业务逻辑；不读取第三方页面内容或个人账户凭据，不自动重试、轮换身份或制造不存在的能力/用量统计。
- 状态页/健康接口只展示计数；注册模型与适配器信息需客户端授权。请求/回复仅在处理链路或页面本身内存存在，桥不落盘对话。
- `npm test` 运行真实 HTTP 协议与原有 API 模式回归；`python tests/browser_e2e.py` 在独立 Chromium 中加载不同网页，真实客户端请求、UI/DOM、并发、流式、工具与取消测试。安装测试依赖方法见 [测试说明](docs/TESTING.md)。

原私有项目、旧版 browser-session/CDP/扩展、第三方 vendor、个人配置、运行缓存、私有 Git 历史不包含在公开版中。详见 [迁移说明](docs/MIGRATION.md) 和 [安全说明](SECURITY.md)。

本仓库以 [MIT](LICENSE) 开源；许可证不授予外部服务权限。
