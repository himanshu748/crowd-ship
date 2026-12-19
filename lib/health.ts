/** Environment checks for /api/health. Never reads or returns secret values. */

/** Env vars the app needs. Names only; values are never exposed. */
export const REQUIRED_ENV = [
  "FIREWORKS_API_KEY",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_APP_URL",
] as const;

export type RequiredEnvName = (typeof REQUIRED_ENV)[number];

/** Names of required env vars that are unset or blank. */
export function missingEnvVars(
  env: Record<string, string | undefined> = process.env,
): RequiredEnvName[] {
  return REQUIRED_ENV.filter((name) => !env[name]?.trim());
}
