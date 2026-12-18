import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { normalizeRoomCode } from "@/lib/roomcode";
import { VoteBodySchema } from "@/lib/suggestions";

export const dynamic = "force-dynamic";

/** Statuses a viewer can still vote on. */
const VOTABLE = ["pending", "queued", "shipping"];

export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string; id: string }> },
) {
  const { code: rawCode, id: featureId } = await params;
  const code = normalizeRoomCode(rawCode);

  let parsed;
  try {
    parsed = VoteBodySchema.safeParse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Body must include a voterId" },
      { status: 400 },
    );
  }
  const { voterId } = parsed.data;

  const db = getDb();

  const { data: roomData, error: roomError } = await db
    .from("rooms")
    .select("id")
    .eq("code", code)
    .maybeSingle();
  if (roomError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!roomData) {
    return NextResponse.json({ error: "Room not found" }, { status: 404 });
  }
  const room = roomData as { id: string };

  const { data: featureData, error: featureError } = await db
    .from("features")
    .select("id, status, votes")
    .eq("id", featureId)
    .eq("room_id", room.id)
    .maybeSingle();
  if (featureError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!featureData) {
    return NextResponse.json({ error: "Feature not found" }, { status: 404 });
  }
  const feature = featureData as { id: string; status: string; votes: number };
  if (!VOTABLE.includes(feature.status)) {
    return NextResponse.json(
      { error: "Voting is closed for this feature" },
      { status: 409 },
    );
  }

  // Atomic: inserts the vote and increments votes, ignoring duplicates.
  const { data: voted, error: voteError } = await db.rpc("vote", {
    p_feature: feature.id,
    p_voter: voterId,
  });
  if (voteError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  const { data: fresh, error: freshError } = await db
    .from("features")
    .select("votes")
    .eq("id", feature.id)
    .single();
  if (freshError || !fresh) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  return NextResponse.json({
    voted: voted === true,
    votes: (fresh as { votes: number }).votes,
  });
}
