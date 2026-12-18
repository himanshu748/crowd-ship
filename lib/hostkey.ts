import { createHash, randomBytes, timingSafeEqual } from "crypto";

/** 24 random bytes, base64url encoded (32 characters). */
export function generateHostKey(): string {
  return randomBytes(24).toString("base64url");
}

/** SHA-256 hex digest of a host key, as stored in the database. */
export function hashHostKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

/** Constant-time comparison of a host key against a stored SHA-256 hex hash. */
export function verifyHostKey(key: string, storedHash: string): boolean {
  if (!key || !storedHash) return false;
  const a = Buffer.from(hashHostKey(key), "hex");
  let b: Buffer;
  try {
    b = Buffer.from(storedHash, "hex");
  } catch {
    return false;
  }
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
