import { NextResponse } from "next/server";
import { z } from "zod";
import { checkHtml } from "@/lib/checks";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { chat, NexusConfigError } from "@/lib/nexus";
import {
  buildRepairMessages,
  REPAIR_MAX_TOKENS,
  REPAIR_TIMEOUT_MS,
} from "@/lib/prompts";
import { normalizeRoomCode } from "@/lib/roomcode";
import { failureReason, nextVersionN, sseStream } from "@/lib/ship";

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
  await db
    .from("versions")
    .update({ status: "failed" })
    .eq("id", input.versionId)
    .eq("room_id", input.roomId);
  await db
    .from("features")
    .update({ status: "failed", reason: input.reason })
    .eq("id", input.featureId)
    .eq("room_id", input.roomId);
}

/**
 * Host-only: one repair turn on a candidate using the runtime errors from the
 * canary, re-run static checks, and save the result as a new candidate version.
 * Repair is allowed only once per feature; any failure after that marks the
 * version and feature failed with a reason.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string; n: string }> },
) {
  const { code: rawCode, n: rawN } = await params;
  const code = normalizeRoomCode(rawCode);

  const auth = await requireHost(request, code);
  if (auth.error) return auth.error;
  const room = auth.room;

  const n = Number(rawN);
  if (!Number.isInteger(n) || n < 0) {
    return NextResponse.json({ error: "Invalid version number" }, { status: 400 });
  }

  let parsed;
  try {
    parsed = RepairBodySchema.safeParse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Body must include errors (1-20 non-empty strings)" },
      { status: 400 },
    );
  }
  const errors = parsed.data.errors;

  if (!process.env.FIREWORKS_API_KEY) {
    return NextResponse.json(
      { error: new NexusConfigError().message },
      { status: 503 },
    );
  }

  const db = getDb();

  const { data: versionData, error: versionError } = await db
    .from("versions")
    .select("id, n, html, status, feature_id")
    .eq("room_id", room.id)
    .eq("n", n)
    .maybeSingle();
  if (versionError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!versionData) {
    return NextResponse.json({ error: "Version not found" }, { status: 404 });
  }
  const version = versionData as VersionRow;
  if (version.status !== "candidate") {
    return NextResponse.json(
      { error: `Version v${n} is ${version.status}, not a candidate` },
      { status: 409 },
    );
  }
  if (!version.feature_id) {
    return NextResponse.json(
      { error: "Version is not tied to a feature" },
      { status: 409 },
    );
  }

  const { data: featureData, error: featureError } = await db
    .from("features")
    .select("id, title, raw_text, status")
    .eq("id", version.feature_id)
    .eq("room_id", room.id)
    .maybeSingle();
  if (featureError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!featureData) {
    return NextResponse.json({ error: "Feature not found" }, { status: 404 });
  }
  const feature = featureData as FeatureRow;
  if (feature.status !== "shipping") {
    return NextResponse.json(
      { error: `Feature is already ${feature.status}` },
      { status: 409 },
    );
  }

  // Only once per feature: a previous repair turn (static or runtime) blocks this.
  const { count: repairCount, error: countError } = await db
    .from("turns")
    .select("id", { count: "exact", head: true })
    .eq("room_id", room.id)
    .eq("feature_id", feature.id)
    .eq("kind", "repair");
  if (countError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if ((repairCount ?? 0) >= 1) {
    const reason = failureReason(errors, "Repair already used");
    await failCandidate({
      roomId: room.id,
      featureId: feature.id,
      versionId: version.id,
      reason,
    });
    return sseStream(async (send) => {
      send({ type: "failed", reason });
    });
  }

  let newN: number;
  try {
    newN = await nextVersionN(room.id);
  } catch {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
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
  });
}
