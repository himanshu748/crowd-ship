import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { normalizeRoomCode } from "@/lib/roomcode";
import { stripControlChars } from "@/lib/prompts";

export const dynamic = "force-dynamic";

const FEATURE_COLUMNS =
  "id, title, raw_text, author, status, votes, reason, version_n, created_at";

/** Statuses a host can pull out of the pipeline. */
const REJECTABLE = ["pending", "queued", "shipping"];

export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string; id: string }> },
) {
  const { code: rawCode, id: featureId } = await params;
  const code = normalizeRoomCode(rawCode);

  const db = getDb();
  const auth = await requireHost(request, code);
  if (auth.error) return auth.error;

  // Optional one-line reason from the host.
  let reason = "Rejected by the host";
  try {
    const body = (await request.json()) as { reason?: unknown };
    if (typeof body?.reason === "string" && body.reason.trim() !== "") {
      reason = stripControlChars(body.reason).slice(0, 200);
    }
  } catch {
    // No body or not JSON: keep the default reason.
  }

  const { data: featureData, error: featureError } = await db
    .from("features")
    .select("id, status")
    .eq("id", featureId)
    .eq("room_id", auth.room.id)
    .maybeSingle();
  if (featureError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!featureData) {
    return NextResponse.json({ error: "Feature not found" }, { status: 404 });
  }
  const feature = featureData as { id: string; status: string };
  if (!REJECTABLE.includes(feature.status)) {
    return NextResponse.json(
      { error: `Feature is already ${feature.status}` },
      { status: 409 },
    );
  }

  const { data: updated, error: updateError } = await db
    .from("features")
    .update({ status: "rejected", reason })
    .eq("id", feature.id)
    .eq("room_id", auth.room.id)
    .select(FEATURE_COLUMNS)
    .single();
  if (updateError || !updated) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  return NextResponse.json({ feature: updated });
}
