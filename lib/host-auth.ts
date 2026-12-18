import { NextResponse } from "next/server";
import { getDb } from "./db";
import { verifyHostKey } from "./hostkey";

export type HostRoom = {
  id: string;
  code: string;
  title: string;
  seed: string;
  host_key_hash: string;
  live_version: number;
};

/** Fetch a room including its host key hash (server only). */
export async function getHostRoom(code: string): Promise<HostRoom | null> {
  const { data, error } = await getDb()
    .from("rooms")
    .select("id, code, title, seed, host_key_hash, live_version")
    .eq("code", code)
    .maybeSingle();
  if (error) throw error;
  return (data as HostRoom | null) ?? null;
}

export type HostAuth =
  | { room: HostRoom; error: null }
  | { room: null; error: NextResponse };

/**
 * Authenticate a host request: the room must exist and the x-host-key header
 * must match the stored hash. Returns a ready-to-send error response on
 * failure.
 */
export async function requireHost(
  request: Request,
  code: string,
): Promise<HostAuth> {
  const room = await getHostRoom(code);
  if (!room) {
    return {
      room: null,
      error: NextResponse.json({ error: "Room not found" }, { status: 404 }),
    };
  }
  const key = request.headers.get("x-host-key");
  if (!key || !verifyHostKey(key, room.host_key_hash)) {
    return {
      room: null,
      error: NextResponse.json({ error: "Invalid host key" }, { status: 401 }),
    };
  }
  return { room, error: null };
}
