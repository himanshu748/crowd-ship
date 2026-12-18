import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { generateHostKey, hashHostKey } from "@/lib/hostkey";
import { generateRoomCode } from "@/lib/roomcode";
import { SEED_IDS, type SeedId } from "@/lib/seed-meta";
import { readSeedHtml } from "@/lib/seeds";

const CreateRoomBody = z.object({
  title: z.string().trim().min(1).max(80),
  seed: z.enum(SEED_IDS),
});

export async function POST(request: Request) {
  let parsed;
  try {
    parsed = CreateRoomBody.safeParse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Body must include title (1-80 chars) and a valid seed" },
      { status: 400 },
    );
  }

  const { title, seed } = parsed.data;
  const html = await readSeedHtml(seed as SeedId);
  const hostKey = generateHostKey();
  const hostKeyHash = hashHostKey(hostKey);
  const db = getDb();

  let roomId: string | null = null;
  let code = "";
  for (let attempt = 0; attempt < 8; attempt++) {
    code = generateRoomCode();
    const { data, error } = await db
      .from("rooms")
      .insert({
        code,
        title,
        seed,
        host_key_hash: hostKeyHash,
        auto_ship: false,
        live_version: 0,
      })
      .select("id")
      .single();

    if (!error && data) {
      roomId = (data as { id: string }).id;
      break;
    }
    // 23505 = unique_violation on code; retry with a new code.
    if (error && error.code !== "23505") {
      return NextResponse.json(
        { error: "Could not create room" },
        { status: 500 },
      );
    }
  }

  if (!roomId) {
    return NextResponse.json(
      { error: "Could not allocate a room code" },
      { status: 500 },
    );
  }

  const { error: versionError } = await db.from("versions").insert({
    room_id: roomId,
    n: 0,
    html,
    feature_id: null,
    status: "live",
  });

  if (versionError) {
    await db.from("rooms").delete().eq("id", roomId);
    return NextResponse.json(
      { error: "Could not create seed version" },
      { status: 500 },
    );
  }

  return NextResponse.json({ code, hostKey }, { status: 201 });
}
