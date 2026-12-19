import { NextResponse } from "next/server";
import {
  getRequestId,
  logRequest,
  newRequestId,
  routeFromRequest,
} from "./log";

/** Clean JSON error response (never includes internal error details). */
export function jsonError(
  message: string,
  status: number,
  headers?: Record<string, string>,
): NextResponse {
  return NextResponse.json({ error: message }, { status, headers });
}

/** 429 response with a Retry-After header. */
export function rateLimitError(
  message: string,
  retryAfterSeconds: number,
): NextResponse {
  const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
  return jsonError(message, 429, { "Retry-After": String(seconds) });
}

function outcomeFor(status: number): "ok" | "client_error" | "server_error" {
  if (status >= 500) return "server_error";
  if (status >= 400) return "client_error";
  return "ok";
}

/**
 * Wrap a route handler so any unexpected throw or rejected promise becomes a
 * clean JSON 500 instead of an unhandled rejection / framework error page.
 * Details are logged server-side only as structured JSON (never secrets or
 * HTML). Every request gets a request id, an `x-request-id` response header,
 * and one structured request log line with route, latency and outcome.
 */
export function withApiErrors<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>,
): (...args: Args) => Promise<Response> {
  return async (...args: Args): Promise<Response> => {
    const maybeRequest = args[0];
    const request = maybeRequest instanceof Request ? maybeRequest : null;
    const requestId = request ? getRequestId(request) : newRequestId();
    const route = request ? routeFromRequest(request) : "unknown";
    const method = request?.method ?? "GET";
    const started = performance.now();

    let response: Response;
    let errorMessage: string | undefined;
    try {
      response = await handler(...args);
    } catch (error) {
      errorMessage =
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error);
      response = jsonError("Internal server error", 500);
    }

    try {
      if (!response.headers.has("x-request-id")) {
        response.headers.set("x-request-id", requestId);
      }
    } catch {
      // Immutable headers; the log still carries the request id.
    }

    logRequest({
      request_id: requestId,
      route,
      method,
      status: response.status,
      latency_ms: Math.round(performance.now() - started),
      outcome: outcomeFor(response.status),
      ...(errorMessage ? { error: errorMessage } : {}),
    });

    return response;
  };
}
