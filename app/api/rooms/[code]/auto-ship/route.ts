import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { normalizeRoomCode } from "@/lib/roomcode";

export const dynamic = "force-dynamic";

const AutoShipBodySchema = z.object({
  enabled: z.boolean(),
});

/** Host-only: toggle auto-ship for the room (stored on rooms.auto_ship). */
export async function PATCH(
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
    parsed = AutoShipBodySchema.safeParse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Body must include enabled (boolean)" },
      { status: 400 },
    );
  }

  const { error } = await getDb()
    .from("rooms")
    .update({ auto_ship: parsed.data.enabled })
    .eq("id", room.id);
  if (error) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  return NextResponse.json({ auto_ship: parsed.data.enabled });
}
