import {timingSafeEqual} from "node:crypto";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const webSessionHosts = /(^|\.)chatgpt\.com$|(^|\.)chat\.openai\.com$/i;
class ConfigError extends Error {}
function integer(value, fallback, min, max, name) {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new ConfigError("Invalid " + name);
  return n;
}
export function readConfig(env = process.env) {
  let upstream;
  try { upstream = new URL(env.WEB_BRIDGE_UPSTREAM_URL || ""); } catch { throw new ConfigError("Set WEB_BRIDGE_UPSTREAM_URL to an authorized API base URL"); }
  let decodedPath; try { decodedPath=decodeURIComponent(upstream.pathname); } catch { throw new ConfigError("Invalid upstream URL path"); }
  if (webSessionHosts.test(upstream.hostname.replace(/\.$/,"")) || /(?:^|\/)backend-api(?:\/|$)/i.test(decodedPath)) throw new ConfigError("Browser login/session endpoints are not supported");
  if (upstream.username || upstream.password || upstream.search || upstream.hash) throw new ConfigError("Upstream URL cannot contain credentials, query or fragment");
  if (upstream.protocol !== "https:" && !(upstream.protocol === "http:" && loopback.has(upstream.hostname))) {
    throw new ConfigError("Use HTTPS upstream or local loopback HTTP");
  }
  const clientKey = env.WEB_BRIDGE_API_KEY || "";
  const upstreamKey = env.WEB_BRIDGE_UPSTREAM_API_KEY || "";
  if (clientKey.length < 24 || /[\r\n\s]/.test(clientKey)) throw new ConfigError("Set a separate random WEB_BRIDGE_API_KEY (at least 24 non-whitespace characters)");
  if (upstreamKey && (upstreamKey === clientKey || /[\r\n]/.test(upstreamKey))) throw new ConfigError("Upstream key must be separate from local client key");
  if (upstream.protocol === "https:" && !upstreamKey) throw new ConfigError("Set the authorized upstream API key");
  const port = integer(env.WEB_BRIDGE_PORT, 3456, 0, 65535, "WEB_BRIDGE_PORT");
  const maxConcurrent = integer(env.WEB_BRIDGE_MAX_CONCURRENT, 1, 1, 16, "WEB_BRIDGE_MAX_CONCURRENT");
  const maxPending = integer(env.WEB_BRIDGE_MAX_PENDING, 8, 0, 128, "WEB_BRIDGE_MAX_PENDING");
  const timeoutMs = integer(env.WEB_BRIDGE_TIMEOUT_MS, 120000, 500, 600000, "WEB_BRIDGE_TIMEOUT_MS");
  const maxBodyBytes = integer(env.WEB_BRIDGE_MAX_BODY_BYTES, 16*1024*1024, 1024, 100*1024*1024, "WEB_BRIDGE_MAX_BODY_BYTES");
  return {upstream: upstream.toString().replace(/\/$/, ""), clientKey, upstreamKey, port, maxConcurrent, maxPending, timeoutMs, maxBodyBytes};
}
export function validClientKey(header, expected) {
  const prefix="Bearer ";
  if (typeof header!=="string" || !header.startsWith(prefix)) return false;
  const a=Buffer.from(header.slice(prefix.length)), b=Buffer.from(expected);
  return a.length===b.length && timingSafeEqual(a,b);
}
export function isTrustedHost(req, address) {
  const allowed = new Set(["127.0.0.1:"+address.port, "localhost:"+address.port]);
  if(address.port===80){allowed.add("127.0.0.1");allowed.add("localhost");}
  if (!allowed.has(req.headers.host)) return false;
  const origin=req.headers.origin;
  if (origin && origin !== "http://"+req.headers.host) return false;
  return true;
}
