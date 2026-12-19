import { NextResponse } from "next/server";
import { jsonError, withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { parseFeatureId, parseRoomCode } from "@/lib/validation";
import { logRouteError } from "@/lib/log";

export const dynamic = "force-dynamic";

/** Host-only removal: deletes the feature entirely (votes cascade, turns keep). */
export const DELETE = withApiErrors(
  async (
    request: Request,
    { params }: { params: Promise<{ code: string; id: string }> },
  ) => {
    const { code: rawCode, id: rawId } = await params;
    const code = parseRoomCode(rawCode);
    if (!code) return jsonError("Invalid room code", 400);
    const featureId = parseFeatureId(rawId);
    if (!featureId) return jsonError("Invalid feature id", 400);

    const db = getDb();
    const auth = await requireHost(request, code);
    if (auth.error) return auth.error;

    const { data, error } = await db
      .from("features")
      .delete()
      .eq("id", featureId)
      .eq("room_id", auth.room.id)
      .select("id")
      .maybeSingle();
    if (error) {
      logRouteError(request, "could_not_delete_feature", { error: error.message });
      return jsonError("Database error", 500);
    }
    if (!data) {
      return jsonError("Feature not found", 404);
    }

    return NextResponse.json({ ok: true });
  },
);
