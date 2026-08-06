export const LOG_PREFIX = {
  UI: "[CROWS_UI]",
  HUD: "[CROWS_HUD]",
  PING: "[CROWS_PING]",
  NOTIFICATION: "[CROWS_NOTIFICATION]",
} as const;

export const PING_INTERVAL_MS = 5_000;
export const PING_MAX_PENDING = 3;
export const PING_TIMEOUT_MS = 8_000;
export const PING_MOVING_AVERAGE_SIZE = 5;

export const BRIDGE_QUEUE_MAX = 100;
export const BRIDGE_QUEUE_TTL_MS = 30_000;

export const HEALTH_POLL_MS = 200; // 5 Hz max

export const UI_SCALE_DEFAULT = 1.0;
export const UI_SCALE_MIN = 0.75;
export const UI_SCALE_MAX = 1.5;

export const SAFE_AREA_DEFAULT_PX = 24;

/** Classificação de latência → connectionStatus (parcial; timeouts separados). */
export function classifyLatency(latencyMs: number): "online" | "degraded" {
  if (latencyMs <= 180) return "online";
  return "degraded";
}
