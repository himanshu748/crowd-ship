/** Environment checks for /api/health. Never reads or returns secret values. */

/**
 * Env vars the app needs. Names only; values are never exposed.
 * NEXT_PUBLIC_APP_URL is optional: the app falls back to the request origin /
 * window.location.origin when it is unset.
 */
export const REQUIRED_ENV = [
  "FIREWORKS_API_KEY",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

export type RequiredEnvName = (typeof REQUIRED_ENV)[number];

/** Names of required env vars that are unset or blank. */
export function missingEnvVars(
  env: Record<string, string | undefined> = process.env,
): RequiredEnvName[] {
  return REQUIRED_ENV.filter((name) => !env[name]?.trim());
}

/** Minimum gap between health pings per server instance. */
export const PING_MIN_INTERVAL_MS = 10_000;

/**
 * Check whether a health ping is allowed given the previous ping timestamp
 * (0 means never pinged). Pure helper so the route can stay simple.
 */
export function checkPingRateLimit(
  lastPingAt: number,
  nowMs: number,
): { allowed: boolean; retryAfterMs: number } {
  if (lastPingAt <= 0) return { allowed: true, retryAfterMs: 0 };
  const elapsed = nowMs - lastPingAt;
  if (elapsed >= PING_MIN_INTERVAL_MS) return { allowed: true, retryAfterMs: 0 };
  return {
    allowed: false,
    retryAfterMs: Math.max(0, PING_MIN_INTERVAL_MS - elapsed),
  };
}
