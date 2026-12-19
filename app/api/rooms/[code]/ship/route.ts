import { NextResponse } from "next/server";
import { checkHtml } from "@/lib/checks";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { chat, NexusConfigError } from "@/lib/nexus";
import {
  buildBuildMessages,
  buildPlanMessages,
  buildRepairMessages,
  BUILD_MAX_TOKENS,
  BUILD_TIMEOUT_MS,
  PLAN_MAX_TOKENS,
  PLAN_TIMEOUT_MS,
  REPAIR_MAX_TOKENS,
  REPAIR_TIMEOUT_MS,
} from "@/lib/prompts";
import { normalizeRoomCode } from "@/lib/roomcode";
import {
  failureReason,
  nextVersionN,
  recordShipFailure,
  sseStream,
} from "@/lib/ship";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type FeatureRow = { id: string; title: string; raw_text: string };

export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code: rawCode } = await params;
  const code = normalizeRoomCode(rawCode);

  const auth = await requireHost(request, code);
  if (auth.error) return auth.error;
  const room = auth.room;

  if (!process.env.FIREWORKS_API_KEY) {
    return NextResponse.json(
      { error: new NexusConfigError().message },
      { status: 503 },
    );
  }

  const db = getDb();

  // One ship per room at a time.
  const { data: shipping, error: shippingError } = await db
    .from("features")
    .select("id")
    .eq("room_id", room.id)
    .eq("status", "shipping")
    .limit(1);
  if (shippingError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if ((shipping ?? []).length > 0) {
    return NextResponse.json(
      { error: "A ship is already in progress" },
      { status: 409 },
    );
  }

  // Pick the top queued feature: most votes, ties broken by oldest.
  const { data: topData, error: topError } = await db
    .from("features")
    .select("id, title, raw_text, votes")
    .eq("room_id", room.id)
    .eq("status", "queued")
    .order("votes", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (topError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!topData) {
    return NextResponse.json(
      { error: "No queued feature to ship" },
      { status: 409 },
    );
  }
  const top = topData as FeatureRow;

  // Lock: only move queued -> shipping. If another request already took it or
  // another feature is shipping, bail out.
  const { data: lockedData, error: lockError } = await db
    .from("features")
    .update({ status: "shipping", reason: null })
    .eq("id", top.id)
    .eq("room_id", room.id)
    .eq("status", "queued")
    .select("id, title, raw_text")
    .maybeSingle();
  if (lockError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!lockedData) {
    return NextResponse.json(
      { error: "Could not lock the feature (already shipping?)" },
      { status: 409 },
    );
  }
  const feature = lockedData as FeatureRow;

  // Snapshot the live HTML and reserve the next version number.
  let liveHtml: string;
  let nextN: number;
  try {
    const { data: liveData, error: liveError } = await db
      .from("versions")
      .select("html")
      .eq("room_id", room.id)
      .eq("n", room.live_version)
      .maybeSingle();
    if (liveError) throw liveError;
    liveHtml = (liveData as { html: string } | null)?.html ?? "";
    nextN = await nextVersionN(room.id);
  } catch {
    await db
      .from("features")
      .update({ status: "queued" })
      .eq("id", feature.id)
      .eq("room_id", room.id);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  const spec = { title: feature.title, rawText: feature.raw_text };

  return sseStream(async (send) => {
    // --- Plan turn (non-streaming) ----------------------------------------
    send({ type: "stage", stage: "plan" });
    let plan = "";
    try {
      const planResult = await chat({
        kind: "plan",
        messages: buildPlanMessages({ html: liveHtml, feature: spec }),
        maxTokens: PLAN_MAX_TOKENS,
        timeoutMs: PLAN_TIMEOUT_MS,
        stream: false,
        roomId: room.id,
        featureId: feature.id,
        versionN: nextN,
      });
      plan = planResult.text;
      send({
        type: "turn",
        kind: "plan",
        model: planResult.model,
        latency_ms: planResult.latencyMs,
        output_tokens: planResult.outputTokens,
        tps: planResult.tps,
      });
    } catch (error) {
      const reason =
        error instanceof NexusConfigError
          ? error.message
          : "Plan turn failed";
      await recordShipFailure({
        roomId: room.id,
        featureId: feature.id,
        n: nextN,
        html: liveHtml,
        reason,
      });
      send({ type: "failed", reason });
      return;
    }

    // --- Build turn (streaming) -------------------------------------------
    send({ type: "stage", stage: "build" });
    let buildText = "";
    try {
      const buildResult = await chat({
        kind: "build",
        messages: buildBuildMessages({ html: liveHtml, plan, feature: spec }),
        maxTokens: BUILD_MAX_TOKENS,
        timeoutMs: BUILD_TIMEOUT_MS,
        stream: true,
        onToken: (text) => send({ type: "token", text }),
        roomId: room.id,
        featureId: feature.id,
        versionN: nextN,
      });
      buildText = buildResult.text;
      send({
        type: "turn",
        kind: "build",
        model: buildResult.model,
        latency_ms: buildResult.latencyMs,
        output_tokens: buildResult.outputTokens,
        tps: buildResult.tps,
      });
    } catch (error) {
      const reason =
        error instanceof NexusConfigError
          ? error.message
          : "Build turn failed";
      await recordShipFailure({
        roomId: room.id,
        featureId: feature.id,
        n: nextN,
        html: buildText,
        reason,
      });
      send({ type: "failed", reason });
      return;
    }

    // --- Static checks ----------------------------------------------------
    send({ type: "stage", stage: "check" });
    let check = checkHtml(buildText);

    if (!check.ok) {
      // --- One repair turn on static failure ------------------------------
      send({ type: "stage", stage: "repair" });
      let repairText = "";
      try {
        const repairResult = await chat({
          kind: "repair",
          messages: buildRepairMessages({
            html: check.html,
            errors: check.errors,
            feature: spec,
          }),
          maxTokens: REPAIR_MAX_TOKENS,
          timeoutMs: REPAIR_TIMEOUT_MS,
          stream: true,
          onToken: (text) => send({ type: "token", text }),
          roomId: room.id,
          featureId: feature.id,
          versionN: nextN,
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
        await recordShipFailure({
          roomId: room.id,
          featureId: feature.id,
          n: nextN,
          html: check.html,
          reason,
        });
        send({ type: "failed", reason });
        return;
      }

      send({ type: "stage", stage: "check" });
      check = checkHtml(repairText);
      if (!check.ok) {
        const reason = failureReason(
          check.errors,
          "Static checks failed after repair",
        );
        await recordShipFailure({
          roomId: room.id,
          featureId: feature.id,
          n: nextN,
          html: check.html,
          reason,
        });
        send({ type: "failed", reason });
        return;
      }
    }

    // --- Save candidate ---------------------------------------------------
    const { error: insertError } = await db.from("versions").insert({
      room_id: room.id,
      n: nextN,
      html: check.html,
      feature_id: feature.id,
      status: "candidate",
    });
    if (insertError) {
      const reason = "Could not save candidate version";
      await recordShipFailure({
        roomId: room.id,
        featureId: feature.id,
        n: nextN,
        html: check.html,
        reason,
      });
      send({ type: "failed", reason });
      return;
    }

    send({ type: "candidate", n: nextN });
  });
}
