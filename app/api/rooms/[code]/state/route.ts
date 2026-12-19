import { NextResponse } from "next/server";
import { jsonError, withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import { formatEtag, isNotModified } from "@/lib/realtime";
import { loadRoomState, parseVoterQuery } from "@/lib/room-state";
import { parseRoomCode } from "@/lib/validation";

export const dynamic = "force-dynamic";

export const GET = withApiErrors(
  async (
    request: Request,
    { params }: { params: Promise<{ code: string }> },
  ) => {
    const { code: rawCode } = await params;
    const code = parseRoomCode(rawCode);
    if (!code) return jsonError("Invalid room code", 400);

    const voterId = parseVoterQuery(
      new URL(request.url).searchParams.get("voter"),
    );

    const result = await loadRoomState(getDb(), code, { voterId });
    if (!result.ok) {
      return jsonError(result.error, result.status);
    }

    const etag = formatEtag(result.etag);
    const headers = { ETag: etag, "Cache-Control": "no-cache" };

    // Conditional GET: unchanged state returns 304 with no body.
    if (isNotModified(request.headers.get("if-none-match"), etag)) {
      return new NextResponse(null, { status: 304, headers });
    }

    return NextResponse.json(result.state, { headers });
  },
);
