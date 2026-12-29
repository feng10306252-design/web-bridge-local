# Client Connections

每个客户端仅通过公开标准 API 访问本地桥。客户端使用单独的 WEB_BRIDGE_API_KEY，不要把上游密钥填到客户端；不要使用浏览器 Cookie、登录会话或自动读取第三方网页的方式。

接入说明：`http://127.0.0.1:3456/v1` 为默认 Base URL。Chat Completions 和 Responses 分别要求上游原生实现对应接口；客户端不可因此获得自己账户没有的模型或额度。模型 ID 以实际 `GET /v1/models` 返回为准。
