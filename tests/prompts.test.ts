import { describe, expect, it } from "vitest";
import {
  buildBuildMessages,
  buildGateMessages,
  buildPlanMessages,
  buildRepairMessages,
  cleanReason,
  cleanTitle,
  GateResultSchema,
  parseGateResponse,
  MAX_TITLE_CHARS,
  PLAN_MAX_TOKENS,
  BUILD_TIMEOUT_MS,
  REPAIR_TIMEOUT_MS,
} from "../lib/prompts";

const TARGET_ID = "11111111-1111-4111-8111-111111111111";

function json(value: unknown): string {
  return JSON.stringify(value);
}

describe("parseGateResponse", () => {
  it("parses a valid accept verdict", () => {
    const result = parseGateResponse(
      json({
        verdict: "accept",
        title: "Make snacks fall faster above score 10",
        reason: "Small scoring tweak, fully offline.",
        merge_into: null,
      }),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        verdict: "accept",
        title: "Make snacks fall faster above score 10",
        reason: "Small scoring tweak, fully offline.",
        mergeInto: null,
      },
    });
  });

  it("parses a valid reject verdict", () => {
    const result = parseGateResponse(
      json({
        verdict: "reject",
        title: "Add a leaderboard",
        reason: "Needs a backend and network access.",
        merge_into: null,
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.verdict).toBe("reject");
      expect(result.value.mergeInto).toBeNull();
    }
  });

  it("parses a valid merge verdict against a queued feature", () => {
    const result = parseGateResponse(
      json({
        verdict: "merge",
        title: "Make snacks fall faster",
        reason: "Duplicate of an existing idea.",
        merge_into: TARGET_ID,
      }),
      [TARGET_ID],
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.verdict).toBe("merge");
      expect(result.value.mergeInto).toBe(TARGET_ID);
    }
  });

  it("rejects a merge whose target is not in the queue", () => {
    const result = parseGateResponse(
      json({
        verdict: "merge",
        title: "Make snacks fall faster",
        reason: "Duplicate.",
        merge_into: TARGET_ID,
      }),
      ["22222222-2222-4222-8222-222222222222"],
    );
    expect(result.ok).toBe(false);
  });

  it("rejects a merge without merge_into", () => {
    const result = parseGateResponse(
      json({
        verdict: "merge",
        title: "Make snacks fall faster",
        reason: "Duplicate.",
        merge_into: null,
      }),
      [TARGET_ID],
    );
    expect(result.ok).toBe(false);
  });

  it("ignores merge_into on non-merge verdicts", () => {
    const result = parseGateResponse(
      json({
        verdict: "accept",
        title: "Add a pause button",
        reason: "Easy offline change.",
        merge_into: TARGET_ID,
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.mergeInto).toBeNull();
  });

  it("accepts JSON wrapped in a markdown code fence", () => {
    const fenced =
      "```json\n" +
      json({
        verdict: "accept",
        title: "Add sound effects",
        reason: "WebAudio works offline.",
        merge_into: null,
      }) +
      "\n```";
    const result = parseGateResponse(fenced);
    expect(result.ok).toBe(true);
  });

  it("extracts the JSON object from surrounding prose", () => {
    const chatty =
      'Sure! Here is my decision:\n{"verdict":"reject","title":"Change the host page","reason":"Requests changing Crowd Ship itself.","merge_into":null}\nHope that helps.';
    const result = parseGateResponse(chatty);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.verdict).toBe("reject");
  });

  it("fails on invalid JSON", () => {
    expect(parseGateResponse("not json at all").ok).toBe(false);
    expect(parseGateResponse('{"verdict": "accept",}').ok).toBe(false);
    expect(parseGateResponse("").ok).toBe(false);
  });

  it("fails on an unknown verdict", () => {
    const result = parseGateResponse(
      json({
        verdict: "maybe",
        title: "Something",
        reason: "Unsure.",
        merge_into: null,
      }),
    );
    expect(result.ok).toBe(false);
  });

  it("fails when required fields are missing or wrong type", () => {
    expect(
      parseGateResponse(
        json({ verdict: "accept", title: "Add a pause button" }),
      ).ok,
    ).toBe(false);
    expect(
      parseGateResponse(
        json({
          verdict: "accept",
          title: 42,
          reason: "Number title.",
          merge_into: null,
        }),
      ).ok,
    ).toBe(false);
  });

  it("fails when the title is empty or too long", () => {
    expect(
      parseGateResponse(
        json({
          verdict: "accept",
          title: "   ",
          reason: "Empty title.",
          merge_into: null,
        }),
      ).ok,
    ).toBe(false);

    const longTitle = "A".repeat(MAX_TITLE_CHARS + 1);
    expect(
      parseGateResponse(
        json({
          verdict: "accept",
          title: longTitle,
          reason: "Too long.",
          merge_into: null,
        }),
      ).ok,
    ).toBe(false);
  });

  it("cleans control characters and whitespace in title and reason", () => {
    const result = parseGateResponse(
      json({
        verdict: "accept",
        title: '  "Make   snacks\n\train\u0007 faster"  ',
        reason: "  Good\nidea  ",
        merge_into: null,
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.title).toBe("Make snacks rain faster");
      expect(result.value.reason).toBe("Good idea");
    }
  });
});

describe("gate helpers", () => {
  it("cleanTitle strips wrapping quotes and control characters", () => {
    expect(cleanTitle('  "Add\u0000 a pause button" ')).toBe(
      "Add a pause button",
    );
    expect(cleanTitle("`Make it rain`")).toBe("Make it rain");
  });

  it("cleanReason collapses whitespace", () => {
    expect(cleanReason("Needs\n network\taccess")).toBe("Needs network access");
  });

  it("schema enforces the 60 character title limit", () => {
    expect(
      GateResultSchema.safeParse({
        verdict: "accept",
        title: "A".repeat(MAX_TITLE_CHARS),
        reason: "ok",
        merge_into: null,
      }).success,
    ).toBe(true);
    expect(
      GateResultSchema.safeParse({
        verdict: "accept",
        title: "A".repeat(MAX_TITLE_CHARS + 1),
        reason: "ok",
        merge_into: null,
      }).success,
    ).toBe(false);
  });

  it("buildGateMessages includes the seed, app title, suggestion and queue", () => {
    const messages = buildGateMessages({
      seedDescription: "Snack Catcher: catch falling snacks.",
      liveAppTitle: "Snack Catcher",
      suggestion: "make snacks rain faster",
      queuedFeatures: [{ id: TARGET_ID, title: "Add a pause button" }],
    });
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain("reject");
    expect(messages[0].content).toContain("merge_into");
    const user = messages[1].content;
    expect(user).toContain("Snack Catcher: catch falling snacks.");
    expect(user).toContain("make snacks rain faster");
    expect(user).toContain(TARGET_ID);
    expect(user).toContain("Add a pause button");
  });
});

describe("ship prompts", () => {
  const html = "<!doctype html><html><body><p>old</p></body></html>";
  const feature = {
    title: "Make snacks fall faster",
    rawText: "make the snacks fall faster when score is above 10",
  };

  it("exposes the spec timeouts and plan token limit", () => {
    expect(PLAN_MAX_TOKENS).toBe(300);
    expect(BUILD_TIMEOUT_MS).toBe(90_000);
    expect(REPAIR_TIMEOUT_MS).toBe(90_000);
  });

  it("plan prompt asks for a short numbered plan under 120 words", () => {
    const messages = buildPlanMessages({ html, feature });
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toMatch(/numbered/i);
    expect(messages[0].content).toContain("120 words");
    const user = messages[1].content;
    expect(user).toContain(feature.title);
    expect(user).toContain(feature.rawText);
    expect(user).toContain(html);
  });

  it("build prompt demands only the complete HTML with the key constraints", () => {
    const plan = "1. Lower the spawn interval.";
    const messages = buildBuildMessages({ html, plan, feature });
    expect(messages).toHaveLength(2);
    const system = messages[0].content;
    expect(system).toContain("ONLY the complete updated HTML file");
    expect(system).toContain("60 KB");
    expect(system).toContain("touch");
    expect(system).toContain("http://");
    expect(system).toContain("Keep all existing features working");
    expect(system).toContain("Never ship a blank canvas");
    expect(system).toContain("visible start screen");
    const user = messages[1].content;
    expect(user).toContain(plan);
    expect(user).toContain(html);
    expect(user).toContain(feature.title);
  });

  it("repair prompt includes the candidate HTML and every error", () => {
    const errors = [
      "Inline script 1 does not parse: Unexpected token",
      "Runtime error: undefined is not a function",
    ];
    const messages = buildRepairMessages({ html, errors, feature });
    expect(messages).toHaveLength(2);
    expect(messages[0].content).toContain("fixed HTML");
    const user = messages[1].content;
    expect(user).toContain(html);
    expect(user).toContain(errors[0]);
    expect(user).toContain(errors[1]);
    expect(user).toContain("1. ");
    expect(user).toContain("2. ");
    expect(user).toContain(feature.title);
  });
});
