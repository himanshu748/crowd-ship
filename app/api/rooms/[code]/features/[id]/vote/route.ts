import { NextResponse } from "next/server";
import { jsonError, rateLimitError, withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import {
  consumeRateLimit,
  VOTE_RATE_LIMIT,
  type RateLimitDb,
} from "@/lib/ratelimit";
import { VoteBodySchema } from "@/lib/suggestions";
import { parseFeatureId, parseRoomCode } from "@/lib/validation";
import { logRouteError } from "@/lib/log";

export const dynamic = "force-dynamic";

/** Statuses a viewer can still vote on. */
const VOTABLE = ["pending", "queued", "shipping"];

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

    let parsed;
    try {
      parsed = VoteBodySchema.safeParse(await request.json());
    } catch {
      return jsonError("Invalid JSON body", 400);
    }
    if (!parsed.success) {
      return jsonError("Body must include a voterId", 400);
    }
    const { voterId } = parsed.data;

    const db = getDb();

    const { data: roomData, error: roomError } = await db
      .from("rooms")
      .select("id")
      .eq("code", code)
      .maybeSingle();
    if (roomError) {
      logRouteError(request, "could_not_load_room_for_vote", { error: roomError.message });
      return jsonError("Database error", 500);
    }
    if (!roomData) {
      return jsonError("Room not found", 404);
    }
    const room = roomData as { id: string };

    const { data: featureData, error: featureError } = await db
      .from("features")
      .select("id, status, votes")
      .eq("id", featureId)
      .eq("room_id", room.id)
      .maybeSingle();
    if (featureError) {
      logRouteError(request, "could_not_load_feature_for_vote", { error: featureError.message });
      return jsonError("Database error", 500);
    }
    if (!featureData) {
      return jsonError("Feature not found", 404);
    }
    const feature = featureData as { id: string; status: string; votes: number };
    if (!VOTABLE.includes(feature.status)) {
      return jsonError("Voting is closed for this feature", 409);
    }

    // Rate limit backed by Postgres: votes per voter per minute.
    const rate = await consumeRateLimit(db as unknown as RateLimitDb, {
      scope: VOTE_RATE_LIMIT.scope,
      subject: voterId,
      limit: VOTE_RATE_LIMIT.limit,
      windowSeconds: VOTE_RATE_LIMIT.windowSeconds,
    });
    if (!rate.ok) {
      return jsonError("Database error", 500);
    }
    if (!rate.allowed) {
      return rateLimitError(VOTE_RATE_LIMIT.message, rate.retryAfterSeconds);
    }

    // Atomic: inserts the vote and increments votes, ignoring duplicates.
    const { data: voted, error: voteError } = await db.rpc("vote", {
      p_feature: feature.id,
      p_voter: voterId,
    });
    if (voteError) {
      logRouteError(request, "could_not_record_vote", { error: voteError.message });
      return jsonError("Database error", 500);
    }

    const { data: fresh, error: freshError } = await db
      .from("features")
      .select("votes")
      .eq("id", feature.id)
      .single();
    if (freshError || !fresh) {
      logRouteError(request, "could_not_read_vote_count", { error: freshError?.message });
      return jsonError("Database error", 500);
    }

    return NextResponse.json({
      voted: voted === true,
      votes: (fresh as { votes: number }).votes,
    });
  },
);
