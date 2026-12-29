# Web Bridge Local

Version 2.1.0-rc.1 is a vendor-neutral local bridge for **explicitly authorized webpage conversations** and standard OpenAI-compatible API endpoints.

In webpage mode, the webpage owner integrates the opt-in ES module, declares model IDs and capabilities, and supplies an allowed chat handler. The bridge then routes a local Chat Completions request to that exact connected page; the page emits content deltas, native function calls, completion, or structured errors. No scraping, browser-session extraction, arbitrary page injection, unofficial consumer-session reuse, rate-limit evasion, or automatic account rotation is implemented. Vendor neutrality is an integration contract, not compatibility with every website.

- **Webpage mode:** Models, Chat Completions (ordinary/SSE), and native tools when explicitly advertised. Full text message history is passed per request; a caller-provided session label is isolated in the target page. Responses, image APIs, and arbitrary multimodal features are not supported in webpage mode.
- **API mode (default):** The prior authorized standard API gateway remains, preserving Models, Chat Completions, SSE, Responses and image pass-through when the upstream natively supports them.
- Independent client, page and upstream credentials; exact allowed Origin, loopback-only listener, model/connection ownership, bounded queue, heartbeat, sequence validation, cancellation, timeouts, no automatic retries. No conversation data or credentials are persisted by the bridge.
- Node.js 22+, zero third-party runtime dependencies. Optional browser tests require Playwright/Chromium.

## Start an offline demo
```sh
npm test
npm run demo:webpage
```
Open the local status URL printed in the terminal. Connect demo pages A/B using the temporary page key, then use the separate client key to call the listed models through `/v1/chat/completions`. These are genuine synthetic browser chat handlers, not cloud AI models. `npm run demo` still starts the older standard API-only offline synthetic demo.

For production webpage integration use `WEB_BRIDGE_MODE=webpage`, separate random `WEB_BRIDGE_API_KEY` and `WEB_BRIDGE_PAGE_KEY`, explicit permitted origin(s) where necessary, and `npm start`. The [webpage adapter contract](docs/WEBPAGE_ADAPTER.md) documents model discovery, authorized handler integration, event semantics, limits and examples. A Responses-only client cannot use webpage mode directly. For API-only mode see the [Chinese README](README.md).

Only integrate pages you own or have explicit authority to integrate, respecting browser security and the provider's service/usage policies. The separately licensed private legacy code, browser extensions, private adapters and runtime data are excluded.

[MIT](LICENSE) · [Security](SECURITY.md) · [Testing](docs/TESTING.md).
