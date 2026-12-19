import { NextResponse } from "next/server";
import { withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import { checkPingRateLimit, missingEnvVars } from "@/lib/health";
import { pingNexus, type NexusPingResult } from "@/lib/nexus";
import { logRouteError } from "@/lib/log";

export const dynamic = "force-dynamic";

/** Timestamp of the last health ping on this server instance. */
let lastPingAt = 0;

/**
 * GET /api/health → DB reachability, FIREWORKS_API_KEY presence and the names
 * of any missing env vars. Secret values and headers are never included.
 *
 * With ?ping=1, also makes one tiny Nexus Auto call (max 5 output tokens,
 * 15 s timeout) and reports {ok, status, model, latency_ms, error}. Pings are
 * rate limited to one per 10 seconds per instance.
 */
export const GET = withApiErrors(async (request: Request) => {
  const missing_env = missingEnvVars();
  const fireworksOk = Boolean(process.env.FIREWORKS_API_KEY?.trim());

  let database: { ok: boolean; error?: string };
  if (
    !process.env.SUPABASE_URL?.trim() ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  ) {
    database = { ok: false, error: "Supabase env vars are missing" };
  } else {
    try {
      const { error } = await getDb()
        .from("rooms")
        .select("id", { head: true, count: "exact" })
        .limit(1);
      if (error) {
        logRouteError(request, "health_db_check_failed", { error: error.message });
        database = { ok: false, error: "Database query failed" };
      } else {
        database = { ok: true };
      }
    } catch (error) {
      logRouteError(request, "health_db_check_failed", { error: error });
      database = { ok: false, error: "Database check failed" };
    }
  }

  const wantsPing =
    new URL(request.url).searchParams.get("ping") === "1";

  let ping: NexusPingResult | undefined;
  if (wantsPing) {
    const now = Date.now();
    const rate = checkPingRateLimit(lastPingAt, now);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: "Ping rate limited",
          retry_after_ms: rate.retryAfterMs,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(
              Math.max(1, Math.ceil(rate.retryAfterMs / 1000)),
            ),
          },
        },
      );
    }
    lastPingAt = now;
    ping = await pingNexus();
  }

  const ok = database.ok && fireworksOk && (!ping || ping.ok);
  return NextResponse.json(
    {
      ok,
      checks: {
        database,
        fireworks: { ok: fireworksOk, configured: fireworksOk },
      },
      ...(ping ? { ping } : {}),
      missing_env,
    },
    { status: ok ? 200 : 503 },
  );
});
