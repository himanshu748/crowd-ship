import { NextResponse } from "next/server";
import { jsonError, withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import { getHostRoom } from "@/lib/host-auth";
import { verifyHostKey } from "@/lib/hostkey";
import { parseRoomCode, parseVersionParam } from "@/lib/validation";
import { logRouteError } from "@/lib/log";

export const dynamic = "force-dynamic";

/**
 * Fetch one version's HTML.
 *
 * Live/retired/failed versions are public so anyone can scrub the Time Machine.
 * Candidate versions can contain untested builds, so they stay host-only (the
 * stage's canary check reads them with x-host-key).
 */
export const GET = withApiErrors(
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

    const room = await getHostRoom(code);
    if (!room) {
      return jsonError("Room not found", 404);
    }

    const { data, error } = await getDb()
      .from("versions")
      .select("n, html, status, feature_id, created_at")
      .eq("room_id", room.id)
      .eq("n", n)
      .maybeSingle();
    if (error) {
      logRouteError(request, "could_not_load_version", { error: error.message });
      return jsonError("Database error", 500);
    }
    if (!data) {
      return jsonError("Version not found", 404);
    }

    const version = data as { n: number; status: string };
    if (version.status === "candidate") {
      const key = request.headers.get("x-host-key");
      if (!key || !verifyHostKey(key, room.host_key_hash)) {
        return jsonError("Invalid host key", 401);
      }
    }

    return NextResponse.json(data);
  },
);
