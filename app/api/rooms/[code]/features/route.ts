import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { runGate } from "@/lib/gate";
import { NexusConfigError } from "@/lib/nexus";
import { normalizeRoomCode } from "@/lib/roomcode";
import { SEEDS } from "@/lib/seed-meta";
import {
  fallbackTitle,
  MAX_SUGGESTION_CHARS,
  NewFeatureBodySchema,
} from "@/lib/suggestions";

export const dynamic = "force-dynamic";
// The gate can retry once, so worst case is two 15 s model calls.
export const maxDuration = 60;

const RATE_LIMIT = 3;
const RATE_WINDOW_MS = 5 * 60 * 1000;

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

export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code: rawCode } = await params;
  const code = normalizeRoomCode(rawCode);

  let parsed;
  try {
    parsed = NewFeatureBodySchema.safeParse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: `Suggestion must be 1-${MAX_SUGGESTION_CHARS} characters (after cleaning), with a voterId`,
      },
      { status: 400 },
    );
  }
  const { text, author, voterId } = parsed.data;

  const db = getDb();

  const { data: roomData, error: roomError } = await db
    .from("rooms")
    .select("id, title, seed")
    .eq("code", code)
    .maybeSingle();
  if (roomError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!roomData) {
    return NextResponse.json({ error: "Room not found" }, { status: 404 });
  }
  const room = roomData as { id: string; title: string; seed: string };

  // Rate limit: max 3 suggestions per voterId per 5 minutes.
  const cutoff = new Date(Date.now() - RATE_WINDOW_MS).toISOString();
  const { count, error: countError } = await db
    .from("features")
    .select("id", { count: "exact", head: true })
    .eq("voter_id", voterId)
    .gte("created_at", cutoff);
  if (countError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if ((count ?? 0) >= RATE_LIMIT) {
    return NextResponse.json(
      { error: "That's 3 ideas in 5 minutes — give the crowd a chance!" },
      { status: 429 },
    );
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
    return NextResponse.json(
      { error: "Could not save the suggestion" },
      { status: 500 },
    );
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
    return NextResponse.json({ error: "Database error" }, { status: 500 });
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
    });
  } catch (error) {
    if (error instanceof NexusConfigError) {
      // Leave the suggestion pending for the host; surface the setup error.
      await db
        .from("features")
        .update({ reason: "review later" })
        .eq("id", feature.id);
      return NextResponse.json(
        { error: error.message, feature: { ...feature, reason: "review later" } },
        { status: 503 },
      );
    }
    throw error;
  }

  if (outcome.verdict === "pending") {
    const { data: updated } = await db
      .from("features")
      .update({ reason: outcome.reason })
      .eq("id", feature.id)
      .select(FEATURE_COLUMNS)
      .single();
    return NextResponse.json(
      { feature: (updated as FeatureRow | null) ?? feature },
      { status: 201 },
    );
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
        return NextResponse.json({ error: "Database error" }, { status: 500 });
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
        return NextResponse.json({ error: "Database error" }, { status: 500 });
      }
      return NextResponse.json({ feature: updated }, { status: 201 });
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
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  return NextResponse.json({ feature: updated }, { status: 201 });
}
