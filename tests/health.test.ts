import { describe, expect, it } from "vitest";
import { missingEnvVars, REQUIRED_ENV } from "../lib/health";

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
});
