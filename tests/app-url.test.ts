import { afterEach, describe, expect, it } from "vitest";
import {
  getBrowserAppUrl,
  getRequestAppUrl,
  normalizeAppUrl,
} from "../lib/app-url";

const originalEnv = process.env.NEXT_PUBLIC_APP_URL;

afterEach(() => {
  if (originalEnv === undefined) {
    delete process.env.NEXT_PUBLIC_APP_URL;
  } else {
    process.env.NEXT_PUBLIC_APP_URL = originalEnv;
  }
  delete (globalThis as { window?: unknown }).window;
});

describe("normalizeAppUrl", () => {
  it("trims and strips trailing slashes", () => {
    expect(normalizeAppUrl(" https://demo.example.com/// ")).toBe(
      "https://demo.example.com",
    );
  });

  it("returns null for unset or blank values", () => {
    expect(normalizeAppUrl(undefined)).toBeNull();
    expect(normalizeAppUrl("   ")).toBeNull();
  });
});

describe("getRequestAppUrl", () => {
  it("prefers NEXT_PUBLIC_APP_URL when set", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://public.example.com/";
    const request = new Request("http://internal:3000/api/health");
    expect(getRequestAppUrl(request)).toBe("https://public.example.com");
  });

  it("falls back to the request origin when the env var is unset", () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    const request = new Request("https://crowd.example.com/api/health");
    expect(getRequestAppUrl(request)).toBe("https://crowd.example.com");
  });

  it("honours proxy headers when present", () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    const request = new Request("http://localhost:3000/api/health", {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "crowd.vercel.app",
      },
    });
    expect(getRequestAppUrl(request)).toBe("https://crowd.vercel.app");
  });
});

describe("getBrowserAppUrl", () => {
  it("falls back to window.location.origin", () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    (globalThis as { window?: unknown }).window = {
      location: { origin: "https://stage.example.com" },
    };
    expect(getBrowserAppUrl()).toBe("https://stage.example.com");
  });

  it("prefers NEXT_PUBLIC_APP_URL when set", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://public.example.com";
    (globalThis as { window?: unknown }).window = {
      location: { origin: "https://stage.example.com" },
    };
    expect(getBrowserAppUrl()).toBe("https://public.example.com");
  });
});
