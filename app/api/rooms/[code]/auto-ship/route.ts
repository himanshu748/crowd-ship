import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { parseRoomCode } from "@/lib/validation";
import { logRouteError } from "@/lib/log";

export const dynamic = "force-dynamic";

const AutoShipBodySchema = z.object({
  enabled: z.boolean(),
});

/** Host-only: toggle auto-ship for the room (stored on rooms.auto_ship). */
export const PATCH = withApiErrors(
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
      parsed = AutoShipBodySchema.safeParse(await request.json());
    } catch {
      return jsonError("Invalid JSON body", 400);
    }
    if (!parsed.success) {
      return jsonError("Body must include enabled (boolean)", 400);
    }

    const { error } = await getDb()
      .from("rooms")
      .update({ auto_ship: parsed.data.enabled })
      .eq("id", room.id);
    if (error) {
      logRouteError(request, "could_not_update_auto_ship", { error: error.message });
      return jsonError("Database error", 500);
    }

    return NextResponse.json({ auto_ship: parsed.data.enabled });
  },
);
