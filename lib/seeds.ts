import "server-only";
import { readFile } from "fs/promises";
import path from "path";
import { SEED_IDS, type SeedId } from "./seed-meta";

export function isSeedId(value: string): value is SeedId {
  return (SEED_IDS as readonly string[]).includes(value);
}

export async function readSeedHtml(seed: SeedId): Promise<string> {
  const file = path.join(process.cwd(), "seeds", `${seed}.html`);
  return readFile(file, "utf8");
}
