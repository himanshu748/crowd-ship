import { NextResponse } from "next/server";

/** Clean JSON error response (never includes internal error details). */
export function jsonError(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

/**
 * Wrap a route handler so any unexpected throw or rejected promise becomes a
 * clean JSON 500 instead of an unhandled rejection / framework error page.
 * Details are logged server-side only.
 */
export function withApiErrors<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>,
): (...args: Args) => Promise<Response> {
  return async (...args: Args): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (error) {
      console.error("API route error:", error);
      return jsonError("Internal server error", 500);
    }
  };
}
