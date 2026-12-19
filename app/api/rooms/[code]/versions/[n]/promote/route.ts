import { NextResponse } from "next/server";
import { jsonError, withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { parseRoomCode, parseVersionParam } from "@/lib/validation";
import { logRouteError } from "@/lib/log";

export const dynamic = "force-dynamic";

type VersionRow = {
  id: string;
  n: number;
  status: string;
  feature_id: string | null;
};

/** Host-only: candidate -> live, previous live -> retired, feature -> shipped. */
export const POST = withApiErrors(
  async (
    request: Request,
    { params }: { params: Promise<{ code: string; n: string }> },
  ) => {
    const { code: rawCode, n: rawN } = await params;
    const code = parseRoomCode(rawCode);
    if (!code) return jsonError("Invalid room code", 400);

    const n = parseVersionParam(rawN);
    if (n === null) {
      return jsonError("Invalid version number", 400);
    }

    const auth = await requireHost(request, code);
    if (auth.error) return auth.error;
    const room = auth.room;

    const db = getDb();
    const { data: versionData, error: versionError } = await db
      .from("versions")
      .select("id, n, status, feature_id")
      .eq("room_id", room.id)
      .eq("n", n)
      .maybeSingle();
    if (versionError) {
      logRouteError(request, "could_not_load_candidate_version", { error: versionError.message });
      return jsonError("Database error", 500);
    }
    if (!versionData) {
      return jsonError("Version not found", 404);
    }
    const version = versionData as VersionRow;
    if (version.status !== "candidate") {
      return jsonError(`Version v${n} is ${version.status}, not a candidate`, 409);
    }

    // Retire the currently live version (and any other live row).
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
      .update({ status: "live", promoted_at: new Date().toISOString() })
      .eq("id", version.id);
    if (liveError) {
      logRouteError(request, "could_not_promote_version", { error: liveError.message });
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

    if (version.feature_id) {
      const { error: featureError } = await db
        .from("features")
        .update({
          status: "shipped",
          version_n: n,
          reason: null,
        })
        .eq("id", version.feature_id)
        .eq("room_id", room.id);
      if (featureError) {
        logRouteError(request, "could_not_mark_feature_shipped", { error: featureError.message });
        return jsonError("Database error", 500);
      }
    }

    return NextResponse.json({
      ok: true,
      live_version: n,
      feature_id: version.feature_id,
    });
  },
);
