import { NextResponse } from "next/server";
import { jsonError, withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { stripControlChars } from "@/lib/prompts";
import {
  parseFeatureId,
  parseRoomCode,
  RejectBodySchema,
} from "@/lib/validation";
import { logRouteError } from "@/lib/log";

export const dynamic = "force-dynamic";

const FEATURE_COLUMNS =
  "id, title, raw_text, author, status, votes, reason, version_n, created_at";

/** Statuses a host can pull out of the pipeline. */
const REJECTABLE = ["pending", "queued", "shipping"];

export const POST = withApiErrors(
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

    // Optional one-line reason from the host. An empty body keeps the default.
    let reason = "Rejected by the host";
    let rawBody = "";
    try {
      rawBody = await request.text();
    } catch {
      rawBody = "";
    }
    if (rawBody.trim() !== "") {
      let json: unknown;
      try {
        json = JSON.parse(rawBody);
      } catch {
        return jsonError("Invalid JSON body", 400);
      }
      const parsed = RejectBodySchema.safeParse(json);
      if (!parsed.success) {
        return jsonError(
          "Body must be an object with an optional reason string (max 500 chars)",
          400,
        );
      }
      const cleaned = parsed.data.reason
        ? stripControlChars(parsed.data.reason).slice(0, 200)
        : "";
      if (cleaned !== "") reason = cleaned;
    }

    const { data: featureData, error: featureError } = await db
      .from("features")
      .select("id, status")
      .eq("id", featureId)
      .eq("room_id", auth.room.id)
      .maybeSingle();
    if (featureError) {
      logRouteError(request, "could_not_load_feature_for_reject", { error: featureError.message });
      return jsonError("Database error", 500);
    }
    if (!featureData) {
      return jsonError("Feature not found", 404);
    }
    const feature = featureData as { id: string; status: string };
    if (!REJECTABLE.includes(feature.status)) {
      return jsonError(`Feature is already ${feature.status}`, 409);
    }

    const { data: updated, error: updateError } = await db
      .from("features")
      .update({ status: "rejected", reason, shipping_at: null })
      .eq("id", feature.id)
      .eq("room_id", auth.room.id)
      .select(FEATURE_COLUMNS)
      .single();
    if (updateError || !updated) {
      logRouteError(request, "could_not_reject_feature", { error: updateError?.message });
      return jsonError("Database error", 500);
    }

    return NextResponse.json({ feature: updated });
  },
);
