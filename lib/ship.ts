import "server-only";
import { getDb } from "./db";
import { stripControlChars } from "./prompts";

/** Events streamed by the ship and repair endpoints (Server-Sent Events). */
export type ShipStreamEvent =
  | { type: "stage"; stage: "plan" | "build" | "check" | "repair" }
  | { type: "token"; text: string }
  | {
      type: "turn";
      kind: "plan" | "build" | "repair";
      model: string;
      latency_ms: number;
      output_tokens: number;
      tps: number;
    }
  | { type: "candidate"; n: number }
  | { type: "failed"; reason: string };

export type SendEvent = (event: ShipStreamEvent) => void;

/** Build a Server-Sent Events response that runs `handler` and closes when it finishes. */
export function sseStream(
  handler: (send: SendEvent) => Promise<void>,
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send: SendEvent = (event) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };
      try {
        await handler(send);
      } catch (error) {
        console.error("Ship stream error:", error);
        send({ type: "failed", reason: "Unexpected server error" });
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          // Client already disconnected.
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

/** Next version number for a room: max existing n + 1 (version 0 is the seed). */
export async function nextVersionN(roomId: string): Promise<number> {
  const { data, error } = await getDb()
    .from("versions")
    .select("n")
    .eq("room_id", roomId)
    .order("n", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return ((data as { n: number } | null)?.n ?? 0) + 1;
}

/** Turn a list of errors into a short one-line failure reason for the DB/UI. */
export function failureReason(errors: string[], fallback: string): string {
  const first = errors.find((e) => e.trim().length > 0) ?? fallback;
  return stripControlChars(first).slice(0, 200);
}

/**
 * Mark a ship as finally failed: insert a failed version row (best effort) and
 * mark the feature failed with a one-line reason. The live version is untouched.
 */
export async function recordShipFailure(input: {
  roomId: string;
  featureId: string;
  n: number;
  html: string;
  reason: string;
}): Promise<void> {
  const db = getDb();
  const { error: versionError } = await db.from("versions").insert({
    room_id: input.roomId,
    n: input.n,
    html: input.html,
    feature_id: input.featureId,
    status: "failed",
  });
  if (versionError && versionError.code !== "23505") {
    console.error("Could not insert failed version:", versionError);
  }
  const { error: featureError } = await db
    .from("features")
    .update({ status: "failed", reason: input.reason, shipping_at: null })
    .eq("id", input.featureId)
    .eq("room_id", input.roomId);
  if (featureError) {
    console.error("Could not mark feature failed:", featureError);
  }
}
