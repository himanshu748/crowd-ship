import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { normalizeRoomCode } from "@/lib/roomcode";

export const dynamic = "force-dynamic";

/** Host-only removal: deletes the feature entirely (votes cascade, turns keep). */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ code: string; id: string }> },
) {
  const { code: rawCode, id: featureId } = await params;
  const code = normalizeRoomCode(rawCode);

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
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Feature not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
