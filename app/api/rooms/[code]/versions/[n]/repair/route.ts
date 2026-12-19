import { z } from "zod";
import { jsonError, withApiErrors } from "@/lib/api";
import { checkHtml } from "@/lib/checks";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { getRequestId } from "@/lib/log";
import { chat, NexusConfigError } from "@/lib/nexus";
import {
  buildRepairMessages,
  REPAIR_MAX_TOKENS,
  REPAIR_TIMEOUT_MS,
} from "@/lib/prompts";
import { failureReason, nextVersionN, sseStream } from "@/lib/ship";
import { parseRoomCode, parseVersionParam } from "@/lib/validation";
import { logEvent, logRouteError } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const RepairBodySchema = z.object({
  errors: z
    .array(z.string().trim().min(1).max(500))
    .min(1)
    .max(20),
});

type VersionRow = {
  id: string;
  n: number;
  html: string;
  status: string;
  feature_id: string | null;
};

type FeatureRow = {
  id: string;
  title: string;
  raw_text: string;
  status: string;
};

async function failCandidate(input: {
  roomId: string;
  featureId: string;
  versionId: string;
  reason: string;
}): Promise<void> {
  const db = getDb();
  const { error: versionError } = await db
    .from("versions")
    .update({ status: "failed" })
    .eq("id", input.versionId)
    .eq("room_id", input.roomId);
  if (versionError) {
    logEvent("error", "could_not_mark_candidate_failed", {
      room_id: input.roomId,
      error: versionError.message,
    });
  }
  const { error: featureError } = await db
    .from("features")
    .update({ status: "failed", reason: input.reason, shipping_at: null })
    .eq("id", input.featureId)
    .eq("room_id", input.roomId);
  if (featureError) {
    logEvent("error", "could_not_mark_feature_failed", {
      room_id: input.roomId,
      error: featureError.message,
    });
  }
}

/**
 * Host-only: one repair turn on a candidate using the runtime errors from the
 * canary, re-run static checks, and save the result as a new candidate version.
 * Repair is allowed only once per feature; any failure after that marks the
 * version and feature failed with a reason.
 */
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
    const requestId = getRequestId(request);
    const route = `/api/rooms/${code}/versions/${n}/repair`;

    let parsed;
    try {
      parsed = RepairBodySchema.safeParse(await request.json());
    } catch {
      return jsonError("Invalid JSON body", 400);
    }
    if (!parsed.success) {
      return jsonError(
        "Body must include errors (1-20 non-empty strings)",
        400,
      );
    }
    const errors = parsed.data.errors;

    if (!process.env.FIREWORKS_API_KEY) {
      return jsonError(new NexusConfigError().message, 503);
    }

    const db = getDb();

    const { data: versionData, error: versionError } = await db
      .from("versions")
      .select("id, n, html, status, feature_id")
      .eq("room_id", room.id)
      .eq("n", n)
      .maybeSingle();
    if (versionError) {
      logRouteError(request, "could_not_load_candidate_for_repair", { error: versionError.message });
      return jsonError("Database error", 500);
    }
    if (!versionData) {
      return jsonError("Version not found", 404);
    }
    const version = versionData as VersionRow;
    if (version.status !== "candidate") {
      return jsonError(
        `Version v${n} is ${version.status}, not a candidate`,
        409,
      );
    }
    if (!version.feature_id) {
      return jsonError("Version is not tied to a feature", 409);
    }

    const { data: featureData, error: featureError } = await db
      .from("features")
      .select("id, title, raw_text, status")
      .eq("id", version.feature_id)
      .eq("room_id", room.id)
      .maybeSingle();
    if (featureError) {
      logRouteError(request, "could_not_load_feature_for_repair", { error: featureError.message });
      return jsonError("Database error", 500);
    }
    if (!featureData) {
      return jsonError("Feature not found", 404);
    }
    const feature = featureData as FeatureRow;
    if (feature.status !== "shipping") {
      return jsonError(`Feature is already ${feature.status}`, 409);
    }

    // Only once per feature: a previous repair turn (static or runtime) blocks this.
    const { count: repairCount, error: countError } = await db
      .from("turns")
      .select("id", { count: "exact", head: true })
      .eq("room_id", room.id)
      .eq("feature_id", feature.id)
      .eq("kind", "repair");
    if (countError) {
      logRouteError(request, "could_not_count_repair_turns", { error: countError.message });
      return jsonError("Database error", 500);
    }
    if ((repairCount ?? 0) >= 1) {
      const reason = failureReason(errors, "Repair already used");
      await failCandidate({
        roomId: room.id,
        featureId: feature.id,
        versionId: version.id,
        reason,
      });
      return sseStream(
        async (send) => {
          send({ type: "failed", reason });
        },
        { requestId, route },
      );
    }

    let newN: number;
    try {
      newN = await nextVersionN(room.id);
    } catch (error) {
      logRouteError(request, "could_not_reserve_version_number", { error: error });
      return jsonError("Database error", 500);
    }

    const spec = { title: feature.title, rawText: feature.raw_text };

    return sseStream(async (send) => {
      send({ type: "stage", stage: "repair" });

      let repairText = "";
      try {
        const repairResult = await chat({
          kind: "repair",
          messages: buildRepairMessages({
            html: version.html,
            errors,
            feature: spec,
          }),
          maxTokens: REPAIR_MAX_TOKENS,
          timeoutMs: REPAIR_TIMEOUT_MS,
          stream: true,
          onToken: (text) => send({ type: "token", text }),
          roomId: room.id,
          featureId: feature.id,
          versionN: n,
          requestId,
        });
        repairText = repairResult.text;
        send({
          type: "turn",
          kind: "repair",
          model: repairResult.model,
          latency_ms: repairResult.latencyMs,
          output_tokens: repairResult.outputTokens,
          tps: repairResult.tps,
        });
      } catch (error) {
        const reason =
          error instanceof NexusConfigError
            ? error.message
            : "Repair turn failed";
        await failCandidate({
          roomId: room.id,
          featureId: feature.id,
          versionId: version.id,
          reason,
        });
        send({ type: "failed", reason });
        return;
      }

      send({ type: "stage", stage: "check" });
      const check = checkHtml(repairText);
      if (!check.ok) {
        const reason = failureReason(
          check.errors,
          "Static checks failed after repair",
        );
        await failCandidate({
          roomId: room.id,
          featureId: feature.id,
          versionId: version.id,
          reason,
        });
        send({ type: "failed", reason });
        return;
      }

      // The repaired build replaces the broken candidate.
      const { error: retireError } = await db
        .from("versions")
        .update({ status: "failed" })
        .eq("id", version.id)
        .eq("room_id", room.id);
      const { error: insertError } = await db.from("versions").insert({
        room_id: room.id,
        n: newN,
        html: check.html,
        feature_id: feature.id,
        status: "candidate",
      });
      if (retireError || insertError) {
        logRouteError(request, "could_not_save_repaired_candidate", { error: retireError?.message ?? insertError?.message, });
        const reason = "Could not save repaired candidate";
        await failCandidate({
          roomId: room.id,
          featureId: feature.id,
          versionId: version.id,
          reason,
        });
        send({ type: "failed", reason });
        return;
      }

      send({ type: "candidate", n: newN });
    }, { requestId, route });
  },
);
