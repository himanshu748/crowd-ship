import { NextResponse } from "next/server";
import { jsonError, rateLimitError, withApiErrors } from "@/lib/api";
import { checkHtml } from "@/lib/checks";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import {
  claimIdempotency,
  completeIdempotency,
  normalizeIdempotencyKey,
  releaseIdempotency,
  type IdempotencyDb,
} from "@/lib/idempotency";
import { getRequestId } from "@/lib/log";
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
import {
  consumeRateLimit,
  SHIP_RATE_LIMIT,
  type RateLimitDb,
} from "@/lib/ratelimit";
import {
  failureReason,
  nextVersionN,
  recordShipFailure,
  replaySseStream,
  sseStream,
  type ShipStreamEvent,
} from "@/lib/ship";
import {
  acquireShipLock,
  type ShipLockDb,
} from "@/lib/ship-state";
import { parseRoomCode } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type FeatureRow = { id: string; title: string; raw_text: string };

export const POST = withApiErrors(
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

    if (!process.env.FIREWORKS_API_KEY) {
      return jsonError(new NexusConfigError().message, 503);
    }

    const db = getDb();
    const requestId = getRequestId(request);
    const route = `/api/rooms/${code}/ship`;

    // Optional Idempotency-Key: repeated keys within 10 minutes replay the
    // first result (the full SSE event stream or the first error response).
    const rawKey = request.headers.get("idempotency-key");
    let idempotencyKey: string | null = null;
    if (rawKey != null && rawKey.trim() !== "") {
      idempotencyKey = normalizeIdempotencyKey(rawKey);
      if (!idempotencyKey) {
        return jsonError("Invalid Idempotency-Key header", 400);
      }
    }
    const scope = `ship:${code}`;
    let claimed = false;

    const releaseClaim = async () => {
      if (idempotencyKey && claimed) {
        await releaseIdempotency(
          db as unknown as IdempotencyDb,
          scope,
          idempotencyKey,
        );
      }
    };

    const finishJson = async (
      status: number,
      body: Record<string, unknown>,
    ): Promise<Response> => {
      if (idempotencyKey && claimed) {
        if (status >= 500) {
          await releaseClaim();
        } else {
          await completeIdempotency(
            db as unknown as IdempotencyDb,
            scope,
            idempotencyKey,
            status,
            { kind: "json", body },
          );
        }
      }
      return NextResponse.json(body, { status });
    };

    if (idempotencyKey) {
      const claim = await claimIdempotency(
        db as unknown as IdempotencyDb,
        scope,
        idempotencyKey,
      );
      if (claim.state === "error") {
        return jsonError("Database error", 500);
      }
      if (claim.state === "pending") {
        return jsonError(
          "A ship with this Idempotency-Key is already in progress",
          409,
        );
      }
      if (claim.state === "replay") {
        const stored = claim.body as
          | { kind?: string; events?: ShipStreamEvent[]; body?: unknown }
          | null;
        if (stored?.kind === "sse" && Array.isArray(stored.events)) {
          return replaySseStream(stored.events);
        }
        return NextResponse.json(stored?.body ?? claim.body, {
          status: claim.status,
        });
      }
      claimed = true;
    }

    // Rate limit backed by Postgres: ships per room per minute.
    const rate = await consumeRateLimit(db as unknown as RateLimitDb, {
      scope: SHIP_RATE_LIMIT.scope,
      subject: room.id,
      limit: SHIP_RATE_LIMIT.limit,
      windowSeconds: SHIP_RATE_LIMIT.windowSeconds,
    });
    if (!rate.ok) {
      await releaseClaim();
      return jsonError("Database error", 500);
    }
    if (!rate.allowed) {
      await releaseClaim();
      return rateLimitError(SHIP_RATE_LIMIT.message, rate.retryAfterSeconds);
    }

    // One ship per room at a time.
    const { data: shipping, error: shippingError } = await db
      .from("features")
      .select("id")
      .eq("room_id", room.id)
      .eq("status", "shipping")
      .limit(1);
    if (shippingError) {
      return finishJson(500, { error: "Database error" });
    }
    if ((shipping ?? []).length > 0) {
      return finishJson(409, { error: "A ship is already in progress" });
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
      return finishJson(500, { error: "Database error" });
    }
    if (!topData) {
      return finishJson(409, { error: "No queued feature to ship" });
    }
    const top = topData as FeatureRow;

    // Lock: conditional queued -> shipping update, plus the DB partial unique
    // index (one shipping feature per room) so two Ship presses racing on
    // different features can never both start a ship.
    const lock = await acquireShipLock(db as unknown as ShipLockDb, {
      roomId: room.id,
      featureId: top.id,
    });
    if (!lock.ok) {
      if (lock.reason === "error") {
        return finishJson(500, { error: "Database error" });
      }
      return finishJson(409, { error: "A ship is already in progress" });
    }
    const feature: FeatureRow = lock.feature;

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
        .update({ status: "queued", shipping_at: null, reason: null })
        .eq("id", feature.id)
        .eq("room_id", room.id);
      return finishJson(500, { error: "Database error" });
    }

    const spec = { title: feature.title, rawText: feature.raw_text };

    // Collect events so a repeated Idempotency-Key replays the first stream.
    const collected: ShipStreamEvent[] = [];
    const stream = sseStream(
      async (send) => {
        const emit = (event: ShipStreamEvent) => {
          collected.push(event);
          send(event);
        };
        try {
          await runShipPipeline({
            db,
            roomId: room.id,
            feature,
            spec,
            liveHtml,
            nextN,
            requestId,
            send: emit,
          });
        } finally {
          if (idempotencyKey && claimed) {
            await completeIdempotency(
              db as unknown as IdempotencyDb,
              scope,
              idempotencyKey,
              200,
              { kind: "sse", events: collected },
            );
          }
        }
      },
      { requestId, route },
    );

    return stream;
  },
);

async function runShipPipeline(input: {
  db: ReturnType<typeof getDb>;
  roomId: string;
  feature: FeatureRow;
  spec: { title: string; rawText: string };
  liveHtml: string;
  nextN: number;
  requestId: string;
  send: (event: ShipStreamEvent) => void;
}): Promise<void> {
  const { db, roomId, feature, spec, liveHtml, nextN, requestId, send } = input;

  // --- Plan turn (non-streaming) ------------------------------------------
  send({ type: "stage", stage: "plan" });
  let plan = "";
  try {
    const planResult = await chat({
      kind: "plan",
      messages: buildPlanMessages({ html: liveHtml, feature: spec }),
      maxTokens: PLAN_MAX_TOKENS,
      timeoutMs: PLAN_TIMEOUT_MS,
      stream: false,
      roomId,
      featureId: feature.id,
      versionN: nextN,
      requestId,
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
      error instanceof NexusConfigError ? error.message : "Plan turn failed";
    await recordShipFailure({
      roomId,
      featureId: feature.id,
      n: nextN,
      html: liveHtml,
      reason,
    });
    send({ type: "failed", reason });
    return;
  }

  // --- Build turn (streaming) ---------------------------------------------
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
      roomId,
      featureId: feature.id,
      versionN: nextN,
      requestId,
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
      error instanceof NexusConfigError ? error.message : "Build turn failed";
    await recordShipFailure({
      roomId,
      featureId: feature.id,
      n: nextN,
      html: buildText,
      reason,
    });
    send({ type: "failed", reason });
    return;
  }

  // --- Static checks ------------------------------------------------------
  send({ type: "stage", stage: "check" });
  let check = checkHtml(buildText);

  if (!check.ok) {
    // --- One repair turn on static failure --------------------------------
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
        roomId,
        featureId: feature.id,
        versionN: nextN,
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
      await recordShipFailure({
        roomId,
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
        roomId,
        featureId: feature.id,
        n: nextN,
        html: check.html,
        reason,
      });
      send({ type: "failed", reason });
      return;
    }
  }

  // --- Save candidate -----------------------------------------------------
  const { error: insertError } = await db.from("versions").insert({
    room_id: roomId,
    n: nextN,
    html: check.html,
    feature_id: feature.id,
    status: "candidate",
  });
  if (insertError) {
    const reason = "Could not save candidate version";
    await recordShipFailure({
      roomId,
      featureId: feature.id,
      n: nextN,
      html: check.html,
      reason,
    });
    send({ type: "failed", reason });
    return;
  }

  send({ type: "candidate", n: nextN });
}
