/**
 * Structured JSON logging for API routes and server helpers.
 *
 * Every log line is one JSON object with a timestamp, level, event name and
 * arbitrary fields. Secrets, request headers, and HTML documents are redacted
 * so they can never reach the logs.
 */

export type LogLevel = "info" | "warn" | "error";

const SECRET_KEY_RE =
  /(authorization|api[-_]?key|secret|password|token|cookie|set-cookie|host[-_]?key)/i;
const HTML_KEY_RE = /^(html|srcdoc|body|page|document|content)$/i;
const HTML_VALUE_RE = /<\s*(!doctype\s+html|html|head|body|script)\b/i;
const SECRET_VALUE_RE = [
  /Bearer\s+[^\s"']+/gi,
  /\b(?:api[_-]?key|authorization|secret|password|token)\b\s*[:=]\s*[^\s,;"']+/gi,
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\bfw-[A-Za-z0-9_-]{8,}/g,
];

const MAX_STRING_LENGTH = 300;

const requestIds = new WeakMap<object, string>();

/** Generate a fresh request id. */
export function newRequestId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
      return crypto.randomUUID();
    }
  } catch {
    // fall through
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Request id for a Request: an incoming `x-request-id` header (if it is a safe
 * token) or a generated id cached per Request object so the route handler and
 * the withApiErrors wrapper see the same id.
 */
export function getRequestId(request: Request): string {
  const cached = requestIds.get(request);
  if (cached) return cached;
  const header = request.headers.get("x-request-id")?.trim();
  const id =
    header && /^[A-Za-z0-9._:-]{1,100}$/.test(header) ? header : newRequestId();
  requestIds.set(request, id);
  return id;
}

/** Pathname of a request (query string stripped so secrets never leak). */
export function routeFromRequest(request: Request): string {
  try {
    return new URL(request.url).pathname;
  } catch {
    return "unknown";
  }
}

/** Redact secrets and truncate a single string value. */
export function sanitizeString(value: string): string {
  if (HTML_VALUE_RE.test(value)) return "[redacted html]";
  let out = value;
  for (const re of SECRET_VALUE_RE) out = out.replace(re, "[redacted]");
  out = out
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return out.length > MAX_STRING_LENGTH
    ? `${out.slice(0, MAX_STRING_LENGTH)}…`
    : out;
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value == null) return value;
  if (typeof value === "string") return sanitizeString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) {
    return sanitizeString(`${value.name}: ${value.message}`);
  }
  if (Array.isArray(value)) {
    if (depth >= 3) return "[array]";
    return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    if (depth >= 3) return "[object]";
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (SECRET_KEY_RE.test(key) || HTML_KEY_RE.test(key)) {
        out[key] = "[redacted]";
      } else {
        out[key] = sanitizeValue(child, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

/** Sanitize a fields object before logging. */
export function sanitizeLogFields(
  fields: Record<string, unknown>,
): Record<string, unknown> {
  return sanitizeValue(fields, 0) as Record<string, unknown>;
}

/** Emit one structured JSON log line. Never throws. */
export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const record = {
    ts: new Date().toISOString(),
    level,
    event,
    ...sanitizeLogFields(fields),
  };
  let line: string;
  try {
    line = JSON.stringify(record);
  } catch {
    line = JSON.stringify({ ts: record.ts, level, event });
  }
  try {
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  } catch {
    // Logging must never break a request.
  }
}

export type RequestLogFields = {
  request_id: string;
  route: string;
  method: string;
  status: number;
  latency_ms: number;
  outcome: "ok" | "client_error" | "server_error";
  error?: string;
};

/** Log one API request with request id, route, latency and outcome. */
export function logRequest(fields: RequestLogFields): void {
  const level: LogLevel =
    fields.outcome === "server_error"
      ? "error"
      : fields.outcome === "client_error"
        ? "warn"
        : "info";
  logEvent(level, "request", fields);
}

/** Log a route-level error as structured JSON with the request id and route. */
export function logRouteError(
  request: Request,
  event: string,
  fields: Record<string, unknown> = {},
): void {
  logEvent("error", event, {
    request_id: getRequestId(request),
    route: routeFromRequest(request),
    ...fields,
  });
}
