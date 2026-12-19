import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { parseRoomCode } from "@/lib/validation";
import { logRouteError } from "@/lib/log";

export const dynamic = "force-dynamic";

const RollbackBodySchema = z.object({
  n: z.number().int().min(0),
});

/** Host-only: make an existing live/retired version live again. */
export const POST = withApiErrors(
  async (
    request: Request,
    { params }: { params: Promise<{ code: string }> },
  ) => {
    const { code: rawCode } = await params;
    const code = parseRoomCode(rawCode);
    if (!code) return jsonError("Invalid room code", 400);

    const auth = await requireHost(request, code);
    if (auth.error) return auth.error;
    const room = auth.room;

    let parsed;
    try {
      parsed = RollbackBodySchema.safeParse(await request.json());
    } catch {
      return jsonError("Invalid JSON body", 400);
    }
    if (!parsed.success) {
      return jsonError("Body must include n (integer version number)", 400);
    }
    const { n } = parsed.data;

    const db = getDb();
    const { data: versionData, error: versionError } = await db
      .from("versions")
      .select("id, n, status")
      .eq("room_id", room.id)
      .eq("n", n)
      .maybeSingle();
    if (versionError) {
      logRouteError(request, "could_not_load_version_for_rollback", { error: versionError.message });
      return jsonError("Database error", 500);
    }
    if (!versionData) {
      return jsonError("Version not found", 404);
    }
    const version = versionData as { id: string; n: number; status: string };
    if (version.status !== "live" && version.status !== "retired") {
      return jsonError(
        `Version v${n} is ${version.status} and cannot be made live`,
        409,
      );
    }

    if (version.status === "live" && room.live_version === n) {
      return NextResponse.json({ ok: true, live_version: n });
    }

    const { error: retireError } = await db
      .from("versions")
      .update({ status: "retired" })
      .eq("room_id", room.id)
      .eq("status", "live");
    if (retireError) {
      logRouteError(request, "could_not_retire_live_version", { error: retireError.message });
      return jsonError("Database error", 500);
    }

    const { error: liveError } = await db
      .from("versions")
      .update({ status: "live" })
      .eq("id", version.id);
    if (liveError) {
      logRouteError(request, "could_not_promote_rollback_version", { error: liveError.message });
      return jsonError("Database error", 500);
    }

    const { error: roomError } = await db
      .from("rooms")
      .update({ live_version: n })
      .eq("id", room.id);
    if (roomError) {
      logRouteError(request, "could_not_update_live_version", { error: roomError.message });
      return jsonError("Database error", 500);
    }

    return NextResponse.json({ ok: true, live_version: n });
  },
);
