import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { missingEnvVars } from "@/lib/health";

export const dynamic = "force-dynamic";

/**
 * GET /api/health → DB reachability, FIREWORKS_API_KEY presence and the names
 * of any missing env vars. Secret values are never included in the response.
 */
export async function GET() {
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
        console.error("Health DB check failed:", error.message);
        database = { ok: false, error: "Database query failed" };
      } else {
        database = { ok: true };
      }
    } catch (error) {
      console.error("Health DB check failed:", error);
      database = { ok: false, error: "Database check failed" };
    }
  }

  const ok = database.ok && fireworksOk;
  return NextResponse.json(
    {
      ok,
      checks: {
        database,
        fireworks: { ok: fireworksOk, configured: fireworksOk },
      },
      missing_env,
    },
    { status: ok ? 200 : 503 },
  );
}
