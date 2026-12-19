import { describe, expect, it } from "vitest";
import {
  checkPingRateLimit,
  missingEnvVars,
  PING_MIN_INTERVAL_MS,
  REQUIRED_ENV,
} from "../lib/health";

describe("missingEnvVars", () => {
  it("lists every required env var when the environment is empty", () => {
    expect(missingEnvVars({})).toEqual([...REQUIRED_ENV]);
  });

  it("treats blank values as missing", () => {
    expect(
      missingEnvVars({
        FIREWORKS_API_KEY: "   ",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "",
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      }),
    ).toEqual(["FIREWORKS_API_KEY", "SUPABASE_SERVICE_ROLE_KEY"]);
  });

  it("returns an empty list when everything is configured", () => {
    const env = Object.fromEntries(REQUIRED_ENV.map((name) => [name, "set"]));
    expect(missingEnvVars(env)).toEqual([]);
  });

  it("does not require NEXT_PUBLIC_APP_URL", () => {
    expect(REQUIRED_ENV).not.toContain("NEXT_PUBLIC_APP_URL");
    expect(
      missingEnvVars({
        FIREWORKS_API_KEY: "set",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "set",
      }),
    ).toEqual([]);
  });
});

describe("checkPingRateLimit", () => {
  it("allows the first ping", () => {
    expect(checkPingRateLimit(0, 1_000)).toEqual({
      allowed: true,
      retryAfterMs: 0,
    });
  });

  it("blocks pings within 10 seconds and reports the remaining wait", () => {
    const now = 100_000;
    expect(checkPingRateLimit(now - 1_000, now)).toEqual({
      allowed: false,
      retryAfterMs: PING_MIN_INTERVAL_MS - 1_000,
    });
  });

  it("allows a ping again after 10 seconds", () => {
    const now = 100_000;
    expect(checkPingRateLimit(now - PING_MIN_INTERVAL_MS, now)).toEqual({
      allowed: true,
      retryAfterMs: 0,
    });
  });
});
