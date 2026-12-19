import { describe, expect, it } from "vitest";
import {
  computeLiveTps,
  estimateTokensFromChars,
  formatDuration,
  formatLatency,
  formatTps,
  ideaToLiveSeconds,
  pickReceiptTurns,
  shipToLiveSeconds,
  voteBarPct,
} from "../lib/stage-format";

describe("pickReceiptTurns", () => {
  const turns = [
    { id: "g", kind: "gate", model: "m1", latency_ms: 100, output_tokens: 10, tps: 5, feature_id: "f1", version_n: null, created_at: "2026-01-01T00:00:00Z" },
    { id: "p", kind: "plan", model: "m1", latency_ms: 200, output_tokens: 20, tps: 10, feature_id: "f1", version_n: 3, created_at: "2026-01-01T00:00:10Z" },
    { id: "b", kind: "build", model: "m2", latency_ms: 300, output_tokens: 30, tps: 15, feature_id: "f1", version_n: 3, created_at: "2026-01-01T00:00:11Z" },
    { id: "r", kind: "repair", model: "m3", latency_ms: 400, output_tokens: 40, tps: 20, feature_id: "f1", version_n: 2, created_at: "2026-01-01T00:00:12Z" },
    { id: "o", kind: "build", model: "m2", latency_ms: 300, output_tokens: 30, tps: 15, feature_id: "f2", version_n: 4, created_at: "2026-01-01T00:00:13Z" },
  ];

  it("includes gate, plan, build and repair turns for the feature", () => {
    const picked = pickReceiptTurns(turns, { n: 3, feature_id: "f1" });
    expect(picked.map((t) => t.id)).toEqual(["g", "p", "b", "r"]);
  });

  it("excludes turns from other features", () => {
    const picked = pickReceiptTurns(turns, { n: 3, feature_id: "f1" });
    expect(picked.some((t) => t.id === "o")).toBe(false);
  });

  it("returns nothing for a null version (seed v0)", () => {
    expect(pickReceiptTurns(turns, null)).toEqual([]);
  });

  it("dedupes by id and sorts by created_at", () => {
    const picked = pickReceiptTurns([...turns, turns[1]], {
      n: 3,
      feature_id: "f1",
    });
    expect(picked).toHaveLength(4);
    expect(picked.map((t) => t.id)).toEqual(["g", "p", "b", "r"]);
  });
});

describe("ideaToLiveSeconds", () => {
  it("measures the gap in seconds", () => {
    expect(
      ideaToLiveSeconds("2026-01-01T00:00:00Z", "2026-01-01T00:00:18.400Z"),
    ).toBeCloseTo(18.4, 5);
  });

  it("returns null for missing, invalid or reversed dates", () => {
    expect(ideaToLiveSeconds(null, "2026-01-01T00:00:00Z")).toBeNull();
    expect(ideaToLiveSeconds("nope", "2026-01-01T00:00:00Z")).toBeNull();
    expect(
      ideaToLiveSeconds("2026-01-01T00:00:10Z", "2026-01-01T00:00:00Z"),
    ).toBeNull();
  });
});

describe("shipToLiveSeconds", () => {
  it("measures from the first plan turn to promotion", () => {
    expect(
      shipToLiveSeconds({
        firstPlanTurnAt: "2026-01-01T00:00:10.000Z",
        promotedAt: "2026-01-01T00:00:14.500Z",
        versionCreatedAt: "2026-01-01T00:00:12.000Z",
      }),
    ).toBeCloseTo(4.5, 5);
  });

  it("uses the earlier of the ship request time and the first plan turn", () => {
    expect(
      shipToLiveSeconds({
        shipStartedAt: "2026-01-01T00:00:09.000Z",
        firstPlanTurnAt: "2026-01-01T00:00:10.000Z",
        promotedAt: "2026-01-01T00:00:14.000Z",
      }),
    ).toBeCloseTo(5, 5);
  });

  it("falls back to the ship request time when there is no plan turn", () => {
    expect(
      shipToLiveSeconds({
        shipStartedAt: "2026-01-01T00:00:09.000Z",
        promotedAt: "2026-01-01T00:00:13.500Z",
      }),
    ).toBeCloseTo(4.5, 5);
  });

  it("falls back to the version creation time when promotion time is missing", () => {
    expect(
      shipToLiveSeconds({
        firstPlanTurnAt: "2026-01-01T00:00:10.000Z",
        versionCreatedAt: "2026-01-01T00:00:13.000Z",
      }),
    ).toBeCloseTo(3, 5);
  });

  it("returns null for missing, invalid or reversed timestamps", () => {
    expect(shipToLiveSeconds({})).toBeNull();
    expect(
      shipToLiveSeconds({
        firstPlanTurnAt: "nope",
        promotedAt: "2026-01-01T00:00:10.000Z",
      }),
    ).toBeNull();
    expect(
      shipToLiveSeconds({
        firstPlanTurnAt: "2026-01-01T00:00:10.000Z",
        promotedAt: "2026-01-01T00:00:05.000Z",
      }),
    ).toBeNull();
  });
});

describe("formatting", () => {
  it("formats durations", () => {
    expect(formatDuration(8.42)).toBe("8.4s");
    expect(formatDuration(59.9)).toBe("59.9s");
    expect(formatDuration(72.4)).toBe("1m 12s");
    expect(formatDuration(null)).toBe("·");
  });

  it("formats tps and latency", () => {
    expect(formatTps(142.34)).toBe("142.3");
    expect(formatTps("88.5")).toBe("88.5");
    expect(formatTps(null)).toBe("·");
    expect(formatTps(0)).toBe("·");
    expect(formatLatency(850)).toBe("850ms");
    expect(formatLatency(1250)).toBe("1.25s");
    expect(formatLatency(null)).toBe("·");
  });
});

describe("voteBarPct", () => {
  it("scales against the top vote count with a visible floor", () => {
    expect(voteBarPct(10, 10)).toBe(100);
    expect(voteBarPct(5, 10)).toBe(50);
    expect(voteBarPct(1, 100)).toBe(6);
    expect(voteBarPct(0, 10)).toBe(0);
    expect(voteBarPct(3, 0)).toBe(0);
  });
});

describe("live stream meters", () => {
  it("estimates tokens from characters", () => {
    expect(estimateTokensFromChars(0)).toBe(0);
    expect(estimateTokensFromChars(1)).toBe(1);
    expect(estimateTokensFromChars(400)).toBe(100);
  });

  it("waits for 400 ms of stream before reporting tps", () => {
    expect(computeLiveTps(10, 1000, 1100)).toBeNull();
    expect(computeLiveTps(10, null, null)).toBeNull();
    expect(computeLiveTps(100, 1000, 2000)).toBe(100);
    expect(computeLiveTps(50, 1000, 1500)).toBe(100);
  });
});
