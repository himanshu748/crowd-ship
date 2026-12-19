import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonError, rateLimitError, withApiErrors } from "../lib/api";
import {
  getRequestId,
  logEvent,
  sanitizeLogFields,
  sanitizeString,
} from "../lib/log";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("structured JSON logging", () => {
  it("emits one JSON line with timestamp, level, event and fields", () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => {
      lines.push(line);
    });
    logEvent("info", "request", {
      request_id: "req-1",
      route: "/api/rooms/ABCDE/state",
      status: 200,
      latency_ms: 12,
      outcome: "ok",
    });
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]);
    expect(parsed).toMatchObject({
      level: "info",
      event: "request",
      request_id: "req-1",
      route: "/api/rooms/ABCDE/state",
      status: 200,
      latency_ms: 12,
      outcome: "ok",
    });
    expect(typeof parsed.ts).toBe("string");
    expect(Number.isNaN(Date.parse(parsed.ts))).toBe(false);
  });

  it("redacts secrets and HTML documents from fields", () => {
    const html = "<!doctype html><html><body><script>alert(1)</script></body></html>";
    const sanitized = sanitizeLogFields({
      authorization: "Bearer sk-live-secret",
      apiKey: "fw-secret",
      html,
      body: "some body",
      nested: {
        note: "token=abc123 and Bearer xyz",
        html: html,
      },
      message: `failed with key sk-abcdefgh12345678`,
    });
    expect(sanitized.authorization).toBe("[redacted]");
    expect(sanitized.apiKey).toBe("[redacted]");
    expect(sanitized.html).toBe("[redacted]");
    expect(sanitized.body).toBe("[redacted]");
    const nested = sanitized.nested as Record<string, unknown>;
    expect(nested.html).toBe("[redacted]");
    expect(String(nested.note)).not.toContain("abc123");
    expect(String(nested.note)).not.toContain("xyz");
    expect(String(sanitized.message)).not.toContain("sk-abcdefgh12345678");
    expect(JSON.stringify(sanitized)).not.toContain("<script>");
  });

  it("redacts HTML-looking string values and truncates long strings", () => {
    expect(sanitizeString("<!doctype html><html>...</html>")).toBe(
      "[redacted html]",
    );
    const long = "x".repeat(1000);
    expect(sanitizeString(long).length).toBeLessThanOrEqual(301);
  });

  it("uses the incoming x-request-id header when it is a safe token", () => {
    const request = new Request("http://localhost/api/health", {
      headers: { "x-request-id": "req-from-client" },
    });
    expect(getRequestId(request)).toBe("req-from-client");
    // Cached per request object.
    expect(getRequestId(request)).toBe("req-from-client");

    const unsafe = new Request("http://localhost/api/health", {
      headers: { "x-request-id": "bad id with spaces" },
    });
    expect(getRequestId(unsafe)).not.toContain(" ");
  });
});

describe("withApiErrors observability", () => {
  it("logs request id, route, latency and outcome and sets x-request-id", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => {
      lines.push(line);
    });
    vi.spyOn(console, "warn").mockImplementation((line: string) => {
      lines.push(line);
    });
    const handler = withApiErrors(
      async (request: Request, ctx: { params: Promise<Record<string, string>> }) => {
        void request;
        void ctx;
        return jsonError("Nope", 400);
      },
    );
    const request = new Request("http://localhost/api/rooms/ABCDE/state?voter=x", {
      method: "GET",
      headers: { "x-request-id": "req-log-1" },
    });
    const response = await handler(request, { params: Promise.resolve({}) });
    expect(response.status).toBe(400);
    expect(response.headers.get("x-request-id")).toBe("req-log-1");

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]);
    expect(entry).toMatchObject({
      level: "warn",
      event: "request",
      request_id: "req-log-1",
      route: "/api/rooms/ABCDE/state",
      method: "GET",
      status: 400,
      outcome: "client_error",
    });
    expect(typeof entry.latency_ms).toBe("number");
    expect(entry.latency_ms).toBeGreaterThanOrEqual(0);
    // Query string is not logged.
    expect(JSON.stringify(entry)).not.toContain("voter");
  });

  it("turns unexpected throws into a clean 500 and logs server_error", async () => {
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => {
      errors.push(line);
    });
    const handler = withApiErrors(async (request: Request) => {
      void request;
      throw new Error("boom with Bearer secret-token");
    });
    const request = new Request("http://localhost/api/boom", { method: "POST" });
    const response = await handler(request);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
    expect(errors).toHaveLength(1);
    const entry = JSON.parse(errors[0]);
    expect(entry).toMatchObject({
      level: "error",
      event: "request",
      route: "/api/boom",
      method: "POST",
      status: 500,
      outcome: "server_error",
    });
    expect(entry.request_id).toBeTruthy();
    expect(JSON.stringify(entry)).not.toContain("secret-token");
  });

  it("builds 429 responses with a Retry-After header", async () => {
    const response = rateLimitError("Slow down", 42.2);
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("43");
    expect(await response.json()).toEqual({ error: "Slow down" });
  });
});
