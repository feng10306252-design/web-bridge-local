# 网页适配协议（2.1 RC）

## 能力边界

通用协议不识别厂商品牌；与任意允许这种集成的厂商/模型之间是否兼容，取决于**实际页面有没有获授权的对话处理函数/事件接口**。只有页面自己集成客户端模块并主动连接、声明并实现能力后，才可以路由真实请求。不得把本模块注入未经授权的消费端网页、逆向网页登录接口、读取 Cookie/Token/历史记录、绕过站点权限/验证码/限额，也不支持任意 DOM 选择器自动提取。当前样例均为独立、自有、本地合成网页，未从任何真实第三方消费页面转接模型。

## 运行与下游配置

| 项 | 含义 |
|---|---|
| `WEB_BRIDGE_MODE=webpage` | 启用网页传输，默认仍是 api |
| `WEB_BRIDGE_API_KEY` | Agent/管理器专用，至少24个随机非空白字符 |
| `WEB_BRIDGE_PAGE_KEY` | 授权页面专用，与 API key 不同，不持久化 |
| `WEB_BRIDGE_PAGE_ORIGINS` | 允许的额外精确 Origin，逗号分隔；默认仅本桥自己的 origin（回环 HTTP 或明确的 HTTPS） |
| `WEB_BRIDGE_PORT` | 默认 3456，绑定127.0.0.1，不绑定公网 |
| `WEB_BRIDGE_MAX_CONCURRENT` | 默认2，全局同时执行的上限；每一页面连接仅1个 |
| `WEB_BRIDGE_MAX_PENDING` | 默认8，额外等待任务上限 |
| `WEB_BRIDGE_TIMEOUT_MS` | 默认120000，含等待与执行 |
| `WEB_BRIDGE_PAGE_HEARTBEAT_MS` | 默认12000；浏览器挂起/关闭时删除注册与失败在途任务 |
| `WEB_BRIDGE_MAX_BODY_BYTES` / `WEB_BRIDGE_MAX_RESPONSE_BYTES` | 默认2 MiB，各请求/响应 |
| `WEB_BRIDGE_MAX_PAGE_ADAPTERS` | 默认8，最多32 |
| `WEB_BRIDGE_ENABLE_PAGE_DEMO=1` | 显式开启离线示例，生产默认关闭 |

下游标准 Chat Completions 客户端配置：
- Base URL: `http://127.0.0.1:3456/v1`
- Bearer: 客户端专用 key
- `GET /v1/models`: 只列出活跃页面宣告的唯一模型 ID；`GET /v1/page-adapters` 提供能力声明。
- 可选 `X-Web-Bridge-Session`（1–128字母数字/点/下划线/冒号/连字符）。客户端每次要发送完整所需 messages；桥不持久化、补写或共享历史。页面处理器必须按 sessionId 隔离自己的业务上下文。
- `POST /v1/chat/completions`: `model` + text-only `messages`，可选 `stream`。固定单条完成（可省略 n 或 n=1），不提供伪造的 usage；只接受 stream_options.include_usage=false。函数工具必须为原生且模型声明 `tools: true`。允许显式宣告的参数由页面原生处理，不支持或未声明的请求字段返回 400，不静默丢弃。
- 所有模型精确路由唯一活跃适配器，不维护账户额度、不自动换账号、不隐藏 429、不切换到另一厂商作为“补量”。

## 页面集成

在你拥有/明确获授权的网页内引入同源发布的 ES module，或从自己本机桥接地址导入 `http://127.0.0.1:3456/page/adapter.mjs`。外部来源必须配置精确 `WEB_BRIDGE_PAGE_ORIGINS`，并经页面自身安全策略和浏览器本地网络许可；若浏览器拒绝访问，应按受支持的同源本机部署方式或站点批准的集成方案运行，不能规避安全限制。

页面必须提供让操作人明白用途的显式连接/断开按钮，随机页面密钥仅在内存中使用。下面说明适配器如何挂接到页面已有的**授权聊天处理函数**，而不是浏览器会话提取器；`authorizedPageChat` 由网页自身代码实现，适配时必须按实际接口完成。

```js
import { connectPageBridge, PageAdapterError } from "http://127.0.0.1:3456/page/adapter.mjs";

// 仅在页面操作人点击连接、明确授权之后执行。
const conn = await connectPageBridge({
  bridgeOrigin: "http://127.0.0.1:3456",
  pageKey: enteredPageKey,        // 由页面操作者输入；不落盘
  adapterId: "my-company-page",
  displayName: "My authorized chat webpage",
  models: [
    { id: "my-vendor/chat-v1", stream: true, tools: false, options: [] }
  ],
  async handle({ request, sessionId, signal, emitText, emitToolCall }) {
    // 实际页面负责把 request.model / request.messages / 允许的参数
    // 映射到该网页自己的合法对话逻辑；不使用第三方登录态提取。
    await authorizedPageChat({
      model: request.model, messages: request.messages, sessionId, signal,
      onTextDelta: async text => { await emitText(text); }
    });
    return { finishReason: "stop" };
  },
  onStatus: state => renderConnectionStatus(state)
});

// 本人主动断开：await conn.stop();
```

完整可运行例程：`examples/pages/provider-a.html` + `provider-a.mjs`、`provider-b.html` + `provider-b.mjs`。两种网页结构都在真实浏览器执行自身的合成聊天函数。模型名/厂商名是不透明字符串，由授权方准确声明；能力只有真正实现才可声明。

## 事件与工具

适配器模块将声明注册到 `POST /page/register`，之后使用绑定连接 ID 的 `/page/poll` 领取任务；每个任务有独立租约、会话标签和严格单调序号，`/page/event` 按事件类型回传真实变化，`/page/state` 感知取消，`/page/disconnect` 主动断开。客户端模块已经实现这些操作，页面通常不需要直接调用内部传输端点。

- `emitText(text)`: 每次真正收到的文本增量，须 await，保留顺序；SSE 模式即时传递，不是事后拆分完成文本。若网页本来只返回整段文本，应声明 `stream: false`。
- `emitToolCall({ id, name, arguments })`: 仅实际收到页面原生函数事件时调用（`arguments` 为 JSON 对象字符串）；函数必须与 Agent 请求中声明的工具匹配。结束返回 `{ finishReason: "tool_calls" }`。桥不执行工具。Agent 执行经授权的工具后，将 `assistant.tool_calls` + `tool` 消息作为下一轮，网页负责处理。
- `return { finishReason: "stop" | "length" | "tool_calls" }`：按真实结束原因。
- `throw new PageAdapterError("rate_limited", retryAfterSeconds)`：保留 429 和有限 Retry-After；支持 `adapter_error`、`unsupported_request`、`upstream_unavailable`。未知异常只返回通用错误，不把页面/上游敏感异常转发。
- 连接停滞、超时、取消：任务失败或中止；页面必须关注 `signal` 并停止自身处理。已被网页/服务接受的请求可能不可撤销，且不会被桥自动重复提交。

## 尚不支持

任意网站通用自动点击/网页会话逆向；非授权个人订阅转 API；Responses 接口在网页模式、图片/音频/视觉、代码执行、无原生使用量统计、未经授权的多账号额度池。要接入一个实际服务，请从其明确允许的页面集成/官方接口开始，与该服务方验证权限、能力、成本及使用限额。
