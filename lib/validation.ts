import { z } from "zod";
import { isValidRoomCode, normalizeRoomCode } from "./roomcode";

/** 5-letter room code path segment, normalized to uppercase. */
export const RoomCodeSchema = z
  .string()
  .transform(normalizeRoomCode)
  .refine(isValidRoomCode, "Invalid room code");

/** Feature id path segment (Postgres uuid). */
export const FeatureIdSchema = z.uuid();

/** Version number path segment: a non-negative integer, digits only. */
export const VersionParamSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,8})$/)
  .transform(Number);

/** Optional body of POST /api/rooms/[code]/features/[id]/reject. */
export const RejectBodySchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export function parseRoomCode(raw: string): string | null {
  const parsed = RoomCodeSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function parseFeatureId(raw: string): string | null {
  const parsed = FeatureIdSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function parseVersionParam(raw: string): number | null {
  const parsed = VersionParamSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
