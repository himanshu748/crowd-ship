import { describe, expect, it } from "vitest";
import {
  cleanAuthorName,
  cleanSuggestionText,
  cleanVoterId,
  fallbackTitle,
  MAX_AUTHOR_CHARS,
  MAX_SUGGESTION_CHARS,
  NewFeatureBodySchema,
  VoteBodySchema,
} from "../lib/suggestions";

describe("cleanSuggestionText", () => {
  it("trims and collapses whitespace", () => {
    expect(cleanSuggestionText("  make   the app \n\t faster  ")).toBe(
      "make the app faster",
    );
  });

  it("strips control characters", () => {
    expect(cleanSuggestionText("add\u0000 a\u0007 bell\u001b")).toBe(
      "add a bell",
    );
    expect(cleanSuggestionText("hello\u007fworld")).toBe("helloworld");
  });

  it("removes zero-width and bidi override characters", () => {
    expect(cleanSuggestionText("ad\u200bd\u202e text\uFEFF")).toBe("add text");
  });

  it("returns an empty string for whitespace-only input", () => {
    expect(cleanSuggestionText(" \n\t\r\u0000 ")).toBe("");
  });
});

describe("cleanAuthorName", () => {
  it("returns empty for null, undefined and blank names", () => {
    expect(cleanAuthorName(null)).toBe("");
    expect(cleanAuthorName(undefined)).toBe("");
    expect(cleanAuthorName("   ")).toBe("");
  });

  it("strips control characters and trims", () => {
    expect(cleanAuthorName("  Ada\u0000 Lovelace ")).toBe("Ada Lovelace");
  });

  it("caps the length", () => {
    expect(cleanAuthorName("a".repeat(MAX_AUTHOR_CHARS + 20))).toHaveLength(
      MAX_AUTHOR_CHARS,
    );
  });
});

describe("cleanVoterId", () => {
  it("trims whitespace", () => {
    expect(cleanVoterId("  abc-123  ")).toBe("abc-123");
  });
});

describe("NewFeatureBodySchema", () => {
  it("accepts a clean suggestion and cleans the fields", () => {
    const parsed = NewFeatureBodySchema.safeParse({
      text: "  Make  snacks\u0007 rain\nfaster ",
      author: "  Sam ",
      voterId: " voter-1 ",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        text: "Make snacks rain faster",
        author: "Sam",
        voterId: "voter-1",
      });
    }
  });

  it("stores null for a missing or blank author", () => {
    for (const author of [undefined, "", "   ", null]) {
      const parsed = NewFeatureBodySchema.safeParse({
        text: "Add a pause button",
        author,
        voterId: "voter-1",
      });
      expect(parsed.success).toBe(true);
      if (parsed.success) expect(parsed.data.author).toBeNull();
    }
  });

  it("rejects empty text and text over 140 chars after cleaning", () => {
    expect(
      NewFeatureBodySchema.safeParse({
        text: "  \n\t ",
        author: "",
        voterId: "voter-1",
      }).success,
    ).toBe(false);

    expect(
      NewFeatureBodySchema.safeParse({
        text: "a".repeat(MAX_SUGGESTION_CHARS + 1),
        author: "",
        voterId: "voter-1",
      }).success,
    ).toBe(false);
  });

  it("accepts exactly 140 chars and counts length after cleaning", () => {
    expect(
      NewFeatureBodySchema.safeParse({
        text: "a".repeat(MAX_SUGGESTION_CHARS),
        voterId: "voter-1",
      }).success,
    ).toBe(true);

    // Raw length 145, but 5 control chars are stripped: valid after cleaning.
    expect(
      NewFeatureBodySchema.safeParse({
        text: "a".repeat(140) + "\u0000\u0001\u0002\u0003\u0004",
        voterId: "voter-1",
      }).success,
    ).toBe(true);
  });

  it("rejects a missing or blank voterId", () => {
    expect(
      NewFeatureBodySchema.safeParse({ text: "Add a bell" }).success,
    ).toBe(false);
    expect(
      NewFeatureBodySchema.safeParse({
        text: "Add a bell",
        voterId: "   ",
      }).success,
    ).toBe(false);
  });
});

describe("VoteBodySchema", () => {
  it("requires a non-empty voterId", () => {
    expect(VoteBodySchema.safeParse({ voterId: " v1 " }).success).toBe(true);
    expect(VoteBodySchema.safeParse({ voterId: "" }).success).toBe(false);
    expect(VoteBodySchema.safeParse({}).success).toBe(false);
  });
});

describe("fallbackTitle", () => {
  it("keeps short text and truncates long text with an ellipsis", () => {
    expect(fallbackTitle("Add a bell")).toBe("Add a bell");
    const long = fallbackTitle("a".repeat(100));
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("…")).toBe(true);
  });
});
