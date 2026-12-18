import { describe, expect, it } from "vitest";
import {
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from "../lib/roomcode";

describe("room code generation", () => {
  it("generates 5-letter codes from the unambiguous alphabet", () => {
    for (let i = 0; i < 500; i++) {
      const code = generateRoomCode();
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      expect(code).toMatch(/^[A-Z]{5}$/);
      for (const ch of code) {
        expect(ROOM_CODE_ALPHABET).toContain(ch);
      }
    }
  });

  it("never uses ambiguous letters I, L or O", () => {
    expect(ROOM_CODE_ALPHABET).not.toContain("I");
    expect(ROOM_CODE_ALPHABET).not.toContain("L");
    expect(ROOM_CODE_ALPHABET).not.toContain("O");
    for (let i = 0; i < 1000; i++) {
      expect(generateRoomCode()).not.toMatch(/[ILO]/);
    }
  });

  it("normalizes and validates codes", () => {
    expect(normalizeRoomCode("  ab3cd ")).toBe("AB3CD");
    expect(isValidRoomCode("abcde")).toBe(true);
    expect(isValidRoomCode("AB3CD")).toBe(false); // 3 not a letter
    expect(isValidRoomCode("ABIOE")).toBe(false); // ambiguous
    expect(isValidRoomCode("ABCD")).toBe(false);
    expect(isValidRoomCode("ABCDEF")).toBe(false);
  });
});
