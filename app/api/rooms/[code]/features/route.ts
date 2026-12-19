import { NextResponse } from "next/server";
import { jsonError, withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import { runGate } from "@/lib/gate";
import {
  claimIdempotency,
  completeIdempotency,
  normalizeIdempotencyKey,
  releaseIdempotency,
  type IdempotencyDb,
} from "@/lib/idempotency";
import { getRequestId, logEvent } from "@/lib/log";
import { NexusConfigError } from "@/lib/nexus";
import {
  consumeRateLimit,
  SUGGESTION_RATE_LIMIT,
  type RateLimitDb,
} from "@/lib/ratelimit";
import { SEEDS } from "@/lib/seed-meta";
import {
  fallbackTitle,
  MAX_SUGGESTION_CHARS,
  NewFeatureBodySchema,
  type NewFeatureBody,
} from "@/lib/suggestions";
import { parseRoomCode } from "@/lib/validation";

export const dynamic = "force-dynamic";
// The gate can retry once, so worst case is two 15 s model calls.
export const maxDuration = 60;

const FEATURE_COLUMNS =
  "id, title, raw_text, author, status, votes, reason, version_n, created_at";

type FeatureRow = {
  id: string;
  title: string;
  raw_text: string;
  author: string | null;
  status: string;
  votes: number;
  reason: string | null;
  version_n: number | null;
  created_at: string;
};

type RoomRow = { id: string; title: string; seed: string };

type RouteResult = {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
};

async function processNewFeature(
  db: ReturnType<typeof getDb>,
  room: RoomRow,
  data: NewFeatureBody,
  requestId: string,
): Promise<RouteResult> {
  const { text, author, voterId } = data;

  // Rate limit backed by Postgres: max 3 suggestions per voter per 5 minutes.
  const rate = await consumeRateLimit(db as unknown as RateLimitDb, {
    scope: SUGGESTION_RATE_LIMIT.scope,
    subject: voterId,
    limit: SUGGESTION_RATE_LIMIT.limit,
    windowSeconds: SUGGESTION_RATE_LIMIT.windowSeconds,
  });
  if (!rate.ok) {
    return { status: 500, body: { error: "Database error" } };
  }
  if (!rate.allowed) {
    return {
      status: 429,
      body: { error: SUGGESTION_RATE_LIMIT.message },
      headers: { "Retry-After": String(rate.retryAfterSeconds) },
    };
  }

  // Insert as pending while the gate runs.
  const { data: featureData, error: insertError } = await db
    .from("features")
    .insert({
      room_id: room.id,
      title: fallbackTitle(text),
      raw_text: text,
      author,
      voter_id: voterId,
      status: "pending",
      votes: 1,
    })
    .select(FEATURE_COLUMNS)
    .single();
  if (insertError || !featureData) {
    return { status: 500, body: { error: "Could not save the suggestion" } };
  }
  const feature = featureData as FeatureRow;

  // Features already in the queue (merge candidates), highest voted first.
  const { data: queuedData, error: queuedError } = await db
    .from("features")
    .select("id, title")
    .eq("room_id", room.id)
    .eq("status", "queued")
    .order("votes", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(30);
  if (queuedError) {
    return { status: 500, body: { error: "Database error" } };
  }
  const queued = (queuedData ?? []) as { id: string; title: string }[];

  const seed = SEEDS.find((s) => s.id === room.seed);
  const seedDescription = seed
    ? `${seed.name}: ${seed.description}`
    : room.seed;

  let outcome;
  try {
    outcome = await runGate({
      roomId: room.id,
      featureId: feature.id,
      seedDescription,
      liveAppTitle: room.title,
      suggestion: text,
      queuedFeatures: queued,
      requestId,
    });
  } catch (error) {
    if (error instanceof NexusConfigError) {
      // Leave the suggestion pending for the host; surface the setup error.
      await db
        .from("features")
        .update({ reason: "review later" })
        .eq("id", feature.id);
      return {
        status: 503,
        body: {
          error: error.message,
          feature: { ...feature, reason: "review later" },
        },
      };
    }
    logEvent("error", "gate_failed", {
      request_id: requestId,
      room_id: room.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return { status: 500, body: { error: "Gate failed" } };
  }

  if (outcome.verdict === "pending") {
    const { data: updated } = await db
      .from("features")
      .update({ reason: outcome.reason })
      .eq("id", feature.id)
      .select(FEATURE_COLUMNS)
      .single();
    return {
      status: 201,
      body: { feature: (updated as FeatureRow | null) ?? feature },
    };
  }

  if (outcome.verdict === "merge" && outcome.mergeInto) {
    const target = queued.find((f) => f.id === outcome.mergeInto);
    if (target) {
      // Merge: the duplicate disappears and its author's vote moves to the
      // target. vote() ignores it if this device already voted the target.
      const { error: voteError } = await db.rpc("vote", {
        p_feature: target.id,
        p_voter: voterId,
      });
      if (voteError) {
        return { status: 500, body: { error: "Database error" } };
      }
      const { data: updated, error: updateError } = await db
        .from("features")
        .update({
          status: "merged",
          title: outcome.title,
          reason: outcome.reason,
        })
        .eq("id", feature.id)
        .select(FEATURE_COLUMNS)
        .single();
      if (updateError || !updated) {
        return { status: 500, body: { error: "Database error" } };
      }
      return { status: 201, body: { feature: updated } };
    }
    // The merge target left the queue (shipped, rejected) while we were
    // gating: keep the idea as its own queued feature instead of losing it.
  }

  const status = outcome.verdict === "reject" ? "rejected" : "queued";
  const { data: updated, error: updateError } = await db
    .from("features")
    .update({
      status,
      title: outcome.title,
      reason: outcome.reason,
    })
    .eq("id", feature.id)
    .select(FEATURE_COLUMNS)
    .single();
  if (updateError || !updated) {
    return { status: 500, body: { error: "Database error" } };
  }
  return { status: 201, body: { feature: updated } };
}

export const POST = withApiErrors(
  async (
    request: Request,
    { params }: { params: Promise<{ code: string }> },
  ) => {
    const { code: rawCode } = await params;
    const code = parseRoomCode(rawCode);
    if (!code) return jsonError("Invalid room code", 400);

    let parsed;
    try {
      parsed = NewFeatureBodySchema.safeParse(await request.json());
    } catch {
      return jsonError("Invalid JSON body", 400);
    }
    if (!parsed.success) {
      return jsonError(
        `Suggestion must be 1-${MAX_SUGGESTION_CHARS} characters (after cleaning), with a voterId`,
        400,
      );
    }

    const db = getDb();
    const requestId = getRequestId(request);

    const { data: roomData, error: roomError } = await db
      .from("rooms")
      .select("id, title, seed")
      .eq("code", code)
      .maybeSingle();
    if (roomError) {
      return jsonError("Database error", 500);
    }
    if (!roomData) {
      return jsonError("Room not found", 404);
    }
    const room = roomData as RoomRow;

    // Optional Idempotency-Key: repeated keys within 10 minutes replay the
    // first result instead of creating a second feature.
    const rawKey = request.headers.get("idempotency-key");
    let idempotencyKey: string | null = null;
    if (rawKey != null && rawKey.trim() !== "") {
      idempotencyKey = normalizeIdempotencyKey(rawKey);
      if (!idempotencyKey) {
        return jsonError("Invalid Idempotency-Key header", 400);
      }
    }
    const scope = `features:${code}`;
    let claimed = false;
    if (idempotencyKey) {
      const claim = await claimIdempotency(
        db as unknown as IdempotencyDb,
        scope,
        idempotencyKey,
      );
      if (claim.state === "error") {
        return jsonError("Database error", 500);
      }
      if (claim.state === "replay") {
        return NextResponse.json(claim.body, { status: claim.status });
      }
      if (claim.state === "pending") {
        return jsonError(
          "A request with this Idempotency-Key is still in progress",
          409,
        );
      }
      claimed = true;
    }

    let result: RouteResult;
    try {
      result = await processNewFeature(db, room, parsed.data, requestId);
    } catch (error) {
      if (idempotencyKey && claimed) {
        await releaseIdempotency(
          db as unknown as IdempotencyDb,
          scope,
          idempotencyKey,
        );
      }
      throw error;
    }

    if (idempotencyKey && claimed) {
      if (result.status >= 500) {
        await releaseIdempotency(
          db as unknown as IdempotencyDb,
          scope,
          idempotencyKey,
        );
      } else {
        await completeIdempotency(
          db as unknown as IdempotencyDb,
          scope,
          idempotencyKey,
          result.status,
          result.body,
        );
      }
    }

    return NextResponse.json(result.body, {
      status: result.status,
      headers: result.headers,
    });
  },
);
