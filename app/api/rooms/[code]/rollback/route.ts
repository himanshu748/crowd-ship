import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { normalizeRoomCode } from "@/lib/roomcode";

export const dynamic = "force-dynamic";

const RollbackBodySchema = z.object({
  n: z.number().int().min(0),
});

/** Host-only: make an existing live/retired version live again. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code: rawCode } = await params;
  const code = normalizeRoomCode(rawCode);

  const auth = await requireHost(request, code);
  if (auth.error) return auth.error;
  const room = auth.room;

  let parsed;
  try {
    parsed = RollbackBodySchema.safeParse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Body must include n (integer version number)" },
      { status: 400 },
    );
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
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!versionData) {
    return NextResponse.json({ error: "Version not found" }, { status: 404 });
  }
  const version = versionData as { id: string; n: number; status: string };
  if (version.status !== "live" && version.status !== "retired") {
    return NextResponse.json(
      { error: `Version v${n} is ${version.status} and cannot be made live` },
      { status: 409 },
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
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  const { error: liveError } = await db
    .from("versions")
    .update({ status: "live" })
    .eq("id", version.id);
  if (liveError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  const { error: roomError } = await db
    .from("rooms")
    .update({ live_version: n })
    .eq("id", room.id);
  if (roomError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, live_version: n });
}
