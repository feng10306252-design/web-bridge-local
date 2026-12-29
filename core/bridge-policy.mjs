export const defaultExecutorStaleMs = 4000;

export function capabilityForMode(mode) {
  if (mode === "t2i") return "imageGeneration";
  if (mode === "text") return "text";
  return "";
}

export function isExecutorFresh(executorState = {}, nowMs = Date.now(), staleMs = defaultExecutorStaleMs) {
  if (!executorState?.lastSeenAt) return false;
  const lastSeenMs = new Date(executorState.lastSeenAt).getTime();
  if (!Number.isFinite(lastSeenMs)) return false;
  return nowMs >= lastSeenMs && nowMs - lastSeenMs <= staleMs;
}

export function isExecutorReadyForMode(
  executorState = {},
  mode,
  nowMs = Date.now(),
  staleMs = defaultExecutorStaleMs,
) {
  const capability = capabilityForMode(mode);
  if (!capability) return false;
  if (!isExecutorFresh(executorState, nowMs, staleMs)) return false;
  if (!executorState.ready) return false;
  if (executorState.mode !== mode) return false;
  return !!executorState.capabilities?.[capability];
}
