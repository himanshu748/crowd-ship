import { describe, expect, it } from "vitest";
import {
  buildFeatureRequest,
  buildStateRequest,
  buildVoteRequest,
  DEFAULT_MINUTES,
  DEFAULT_URL,
  DEFAULT_VIEWERS,
  FEATURE_IDEAS,
  normalizeBaseUrl,
  parseArgs,
} from "../scripts/crowd";

describe("crowd parseArgs", () => {
  it("uses defaults and requires --code", () => {
    const config = parseArgs(["--code", "abcde"]);
    expect(config).toEqual({
      url: DEFAULT_URL,
      code: "ABCDE",
      viewers: DEFAULT_VIEWERS,
      minutes: DEFAULT_MINUTES,
    });
  });

  it("parses all flags in both --flag value and --flag=value forms", () => {
    expect(
      parseArgs([
        "--url",
        "http://localhost:4000/",
        "--code=KZMNP",
        "--viewers",
        "12",
        "--minutes=1.5",
      ]),
    ).toEqual({
      url: "http://localhost:4000",
      code: "KZMNP",
      viewers: 12,
      minutes: 1.5,
    });

    expect(
      parseArgs([
        "--url=https://demo.example.com/",
        "--code",
        "qrstu",
        "--viewers=3",
        "--minutes",
        "0.25",
      ]),
    ).toEqual({
      url: "https://demo.example.com",
      code: "QRSTU",
      viewers: 3,
      minutes: 0.25,
    });
  });

  it("rejects missing or invalid room codes", () => {
    expect(() => parseArgs([])).toThrow(/--code is required/);
    expect(() => parseArgs(["--code", "ABC"])).toThrow(/valid 5-letter/);
    expect(() => parseArgs(["--code", "ABCD1"])).toThrow(/valid 5-letter/);
  });

  it("rejects unknown flags and missing values", () => {
    expect(() => parseArgs(["--code", "ABCDE", "--nope", "1"])).toThrow(
      /Unknown flag/,
    );
    expect(() => parseArgs(["--code"])).toThrow(/Missing value/);
    expect(() => parseArgs(["ABCDE"])).toThrow(/Unexpected argument/);
  });

  it("validates --viewers and --minutes", () => {
    expect(() => parseArgs(["--code", "ABCDE", "--viewers", "0"])).toThrow(
      /positive integer/,
    );
    expect(() => parseArgs(["--code", "ABCDE", "--viewers", "2.5"])).toThrow(
      /positive integer/,
    );
    expect(() => parseArgs(["--code", "ABCDE", "--viewers", "500"])).toThrow(
      /at most 200/,
    );
    expect(() => parseArgs(["--code", "ABCDE", "--minutes", "0"])).toThrow(
      /positive number/,
    );
    expect(() => parseArgs(["--code", "ABCDE", "--minutes", "abc"])).toThrow(
      /positive number/,
    );
    expect(() => parseArgs(["--code", "ABCDE", "--minutes", "999"])).toThrow(
      /at most 120/,
    );
  });

  it("validates and normalizes --url", () => {
    expect(normalizeBaseUrl("http://localhost:3000///")).toBe(
      "http://localhost:3000",
    );
    expect(() => parseArgs(["--code", "ABCDE", "--url", "not a url"])).toThrow(
      /valid http/,
    );
    expect(
      () => parseArgs(["--code", "ABCDE", "--url", "ftp://example.com"]),
    ).toThrow(/http:\/\/ or https:\/\//);
  });
});

describe("crowd request building", () => {
  it("builds a feature suggestion POST request", () => {
    const spec = buildFeatureRequest("http://localhost:3000/", "ABCDE", {
      text: "Add a golden snack",
      author: "Viewer 1",
      voterId: "crowd-abc-1",
    });
    expect(spec.url).toBe("http://localhost:3000/api/rooms/ABCDE/features");
    expect(spec.method).toBe("POST");
    expect(spec.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.parse(spec.body ?? "{}")).toEqual({
      text: "Add a golden snack",
      author: "Viewer 1",
      voterId: "crowd-abc-1",
    });
  });

  it("builds a vote POST request with the voterId body", () => {
    const spec = buildVoteRequest(
      "https://crowd.example.com",
      "ABCDE",
      "feature-id-1",
      "crowd-abc-2",
    );
    expect(spec.url).toBe(
      "https://crowd.example.com/api/rooms/ABCDE/features/feature-id-1/vote",
    );
    expect(spec.method).toBe("POST");
    expect(spec.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.parse(spec.body ?? "{}")).toEqual({ voterId: "crowd-abc-2" });
  });

  it("builds a state GET request with optional voter heartbeat query", () => {
    expect(buildStateRequest("http://localhost:3000", "ABCDE")).toEqual({
      url: "http://localhost:3000/api/rooms/ABCDE/state",
      method: "GET",
      headers: {},
    });
    expect(
      buildStateRequest("http://localhost:3000", "ABCDE", "crowd a/b"),
    ).toEqual({
      url: "http://localhost:3000/api/rooms/ABCDE/state?voter=crowd%20a%2Fb",
      method: "GET",
      headers: {},
    });
  });

  it("has a list of ideas within the 140 character suggestion limit", () => {
    expect(FEATURE_IDEAS.length).toBeGreaterThanOrEqual(10);
    for (const idea of FEATURE_IDEAS) {
      expect(idea.length).toBeGreaterThan(0);
      expect(idea.length).toBeLessThanOrEqual(140);
    }
  });
});
