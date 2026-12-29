# Web Bridge Local

A maintained release candidate for a local, authenticated gateway to explicitly authorized OpenAI-compatible API endpoints. It retains the earlier bridge's local HTTP routes, FIFO job queue and status page while replacing browser-session automation with supported API transport.

- Loopback-only listener, separate client and upstream credentials, origin/host checks, no redirects or retries.
- Native upstream Models, Chat Completions, SSE and tool calls; Responses and image routes require upstream-native support.
- Node.js 22+, no third-party runtime dependencies.
- `npm test` exercises isolated local synthetic services, with no real account or metered cloud request.
- `npm run demo` launches a local synthetic example and prints its health dashboard URL.
- Set WEB_BRIDGE_UPSTREAM_URL and a separate random WEB_BRIDGE_API_KEY in the local environment; set WEB_BRIDGE_UPSTREAM_API_KEY when required. Run `npm start`.

This does not turn ChatGPT Plus subscriptions into APIs. It does not read cookies or login sessions, supply extra quotas, or bypass restrictions. Only use endpoints you are authorized to call and relay; API usage can incur charges. See the Chinese README and SECURITY.md.

This repository does not include the earlier private adapters, browser extensions, third-party vendor components or runtime data.

## License

[MIT](LICENSE). The license covers this repository only and does not grant access to external services or unpublished components.
