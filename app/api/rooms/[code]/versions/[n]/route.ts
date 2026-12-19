import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getHostRoom } from "@/lib/host-auth";
import { verifyHostKey } from "@/lib/hostkey";
import { normalizeRoomCode } from "@/lib/roomcode";

export const dynamic = "force-dynamic";

/**
 * Fetch one version's HTML.
 *
 * Live/retired/failed versions are public so anyone can scrub the Time Machine.
 * Candidate versions can contain untested builds, so they stay host-only (the
 * stage's canary check reads them with x-host-key).
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ code: string; n: string }> },
) {
  const { code: rawCode, n: rawN } = await params;
  const code = normalizeRoomCode(rawCode);

  const room = await getHostRoom(code);
  if (!room) {
    return NextResponse.json({ error: "Room not found" }, { status: 404 });
  }

  const n = Number(rawN);
  if (!Number.isInteger(n) || n < 0) {
    return NextResponse.json({ error: "Invalid version number" }, { status: 400 });
  }

  const { data, error } = await getDb()
    .from("versions")
    .select("n, html, status, feature_id, created_at")
    .eq("room_id", room.id)
    .eq("n", n)
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Version not found" }, { status: 404 });
  }

  const version = data as { n: number; status: string };
  if (version.status === "candidate") {
    const key = request.headers.get("x-host-key");
    if (!key || !verifyHostKey(key, room.host_key_hash)) {
      return NextResponse.json({ error: "Invalid host key" }, { status: 401 });
    }
  }

  return NextResponse.json(data);
}
