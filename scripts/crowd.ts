/**
 * Crowd Ship simulator: simulates viewers joining a room, submitting feature
 * ideas from a list and upvoting each other with random delays.
 *
 * Run with:
 *   npx tsx scripts/crowd.ts --code ABCDE --viewers 10 --minutes 2
 *
 * Flags: --url (default http://localhost:3000), --code (required),
 *        --viewers (default 8), --minutes (default 2).
 */
import { pathToFileURL } from "node:url";
import { isValidRoomCode } from "../lib/roomcode";

export const DEFAULT_URL = "http://localhost:3000";
export const DEFAULT_VIEWERS = 8;
export const DEFAULT_MINUTES = 2;
export const MAX_VIEWERS = 200;
export const MAX_MINUTES = 120;

export type CrowdConfig = {
  url: string;
  code: string;
  viewers: number;
  minutes: number;
};

export type RequestSpec = {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
};

/** Fun, sandbox-safe feature ideas (all under the 140 character limit). */
export const FEATURE_IDEAS: readonly string[] = [
  "Make the snacks rain faster when the score is above 10",
  "Add a golden snack worth 5 points that appears rarely",
  "Give the paddle a little bounce animation when it catches a snack",
  "Add a pause button and a restart button to the game",
  "Show a combo counter when catching three snacks in a row",
  "Make the background change color every time the score hits 10",
  "Add a high score that stays saved while the page is open",
  "Spawn a rare bomb that costs one point if you catch it",
  "Add a start screen with the game title and a Play button",
  "Make the snacks fall in fun shapes like stars and hearts",
  "Add sound effects using the Web Audio API when catching snacks",
  "Add a speed boost button that doubles the fall speed for 5 seconds",
  "Show a big celebratory message when the player reaches 20 points",
  "Add keyboard controls with the left and right arrow keys",
  "Give the timer a calming color gradient that changes with time",
  "Add a session counter that tracks how many focus sessions finished",
  "Add a tiny confetti animation when the focus timer completes",
  "Add a reset confirmation so a click does not wipe the timer",
];

export function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  flag: string,
): number {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${flag} must be a positive integer`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${flag} must be a positive integer`);
  }
  return value;
}

export function parsePositiveNumber(
  raw: string | undefined,
  fallback: number,
  flag: string,
): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!raw.trim() || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${flag} must be a positive number`);
  }
  return value;
}

export function normalizeBaseUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("--url must be a valid http(s) URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("--url must start with http:// or https://");
  }
  return parsed.toString().replace(/\/+$/, "");
}

/** Parse CLI arguments into a validated simulator config. */
export function parseArgs(argv: string[]): CrowdConfig {
  const values: Record<string, string> = {};
  const allowed = new Set(["url", "code", "viewers", "minutes"]);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      throw new Error(`Unexpected argument: ${arg}`);
    }
    const eq = arg.indexOf("=");
    let name: string;
    let value: string;
    if (eq !== -1) {
      name = arg.slice(2, eq);
      value = arg.slice(eq + 1);
    } else {
      name = arg.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new Error(`Missing value for --${name}`);
      }
      value = next;
      i++;
    }
    if (!allowed.has(name)) {
      throw new Error(`Unknown flag: --${name}`);
    }
    values[name] = value;
  }

  const url = normalizeBaseUrl(values.url ?? DEFAULT_URL);
  const code = (values.code ?? "").trim().toUpperCase();
  if (!code) {
    throw new Error("--code is required (5-letter room code)");
  }
  if (!isValidRoomCode(code)) {
    throw new Error("--code must be a valid 5-letter room code");
  }
  const viewers = parsePositiveInt(values.viewers, DEFAULT_VIEWERS, "--viewers");
  if (viewers > MAX_VIEWERS) {
    throw new Error(`--viewers must be at most ${MAX_VIEWERS}`);
  }
  const minutes = parsePositiveNumber(
    values.minutes,
    DEFAULT_MINUTES,
    "--minutes",
  );
  if (minutes > MAX_MINUTES) {
    throw new Error(`--minutes must be at most ${MAX_MINUTES}`);
  }

  return { url, code, viewers, minutes };
}

export function buildFeatureRequest(
  baseUrl: string,
  code: string,
  input: { text: string; author: string; voterId: string },
): RequestSpec {
  return {
    url: `${normalizeBaseUrl(baseUrl)}/api/rooms/${encodeURIComponent(code)}/features`,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      text: input.text,
      author: input.author,
      voterId: input.voterId,
    }),
  };
}

export function buildVoteRequest(
  baseUrl: string,
  code: string,
  featureId: string,
  voterId: string,
): RequestSpec {
  return {
    url: `${normalizeBaseUrl(baseUrl)}/api/rooms/${encodeURIComponent(code)}/features/${encodeURIComponent(featureId)}/vote`,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ voterId }),
  };
}

export function buildStateRequest(
  baseUrl: string,
  code: string,
  voterId?: string,
): RequestSpec {
  const query = voterId ? `?voter=${encodeURIComponent(voterId)}` : "";
  return {
    url: `${normalizeBaseUrl(baseUrl)}/api/rooms/${encodeURIComponent(code)}/state${query}`,
    method: "GET",
    headers: {},
  };
}

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------

type QueueFeature = { id: string; status?: string };

export type SimStats = {
  suggestionsSent: number;
  suggestionsAccepted: number;
  votesCast: number;
  errors: number;
};

export type RunOptions = {
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  signal?: AbortSignal;
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomInt(random: () => number, min: number, max: number): number {
  return Math.floor(random() * (max - min + 1)) + min;
}

function pickIdeas(
  random: () => number,
  count: number,
  offset: number,
): string[] {
  const ideas: string[] = [];
  for (let i = 0; i < count; i++) {
    ideas.push(FEATURE_IDEAS[(offset + i * 3) % FEATURE_IDEAS.length]);
  }
  return ideas;
}

async function sendRequest(
  fetchImpl: typeof fetch,
  spec: RequestSpec,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onOuterAbort = () => controller.abort();
  outerSignal?.addEventListener("abort", onOuterAbort, { once: true });
  try {
    const res = await fetchImpl(spec.url, {
      method: spec.method,
      headers: spec.headers,
      body: spec.body,
      signal: controller.signal,
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { ok: res.ok, status: res.status, body };
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener("abort", onOuterAbort);
  }
}

/** Run the simulated crowd until the configured duration elapses. */
export async function runCrowd(
  config: CrowdConfig,
  options: RunOptions = {},
): Promise<SimStats> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const log = options.log ?? ((message: string) => console.log(message));
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const outerSignal = options.signal;

  const deadline = Date.now() + config.minutes * 60_000;
  const runId = Math.floor(random() * 0xffffff).toString(36).padStart(4, "0");
  const stats: SimStats = {
    suggestionsSent: 0,
    suggestionsAccepted: 0,
    votesCast: 0,
    errors: 0,
  };
  const submittedByViewer = new Map<string, Set<string>>();

  const remaining = () => deadline - Date.now();
  const wait = async (ms: number) => {
    const capped = Math.max(0, Math.min(ms, remaining()));
    if (capped > 0) await sleep(capped);
  };

  async function simulateViewer(index: number): Promise<void> {
    const voterId = `crowd-${runId}-${index + 1}`;
    const author = `Viewer ${index + 1}`;
    const own = new Set<string>();
    submittedByViewer.set(voterId, own);

    // Stagger arrivals across the first ~20% of the run (at most 12 s).
    const arrivalSpread = Math.min(12_000, Math.max(0, config.minutes * 60_000 * 0.2));
    await wait(randomInt(random, 0, arrivalSpread));
    if (outerSignal?.aborted || remaining() <= 0) return;

    const ideas = pickIdeas(random, randomInt(random, 1, 3), index * 2);
    for (const text of ideas) {
      if (outerSignal?.aborted || remaining() <= 0) return;
      const spec = buildFeatureRequest(config.url, config.code, {
        text,
        author,
        voterId,
      });
      try {
        const res = await sendRequest(fetchImpl, spec, 45_000, outerSignal);
        stats.suggestionsSent++;
        const body = res.body as {
          feature?: { id?: string; status?: string };
          error?: string;
        } | null;
        if (res.ok && body?.feature?.id) {
          own.add(body.feature.id);
          stats.suggestionsAccepted++;
          log(
            `[${voterId}] idea -> ${body.feature.status ?? "saved"} (${body.feature.id.slice(0, 8)})`,
          );
        } else {
          stats.errors++;
          log(
            `[${voterId}] idea rejected (${res.status}${body?.error ? `: ${body.error}` : ""})`,
          );
        }
      } catch (error) {
        stats.errors++;
        log(
          `[${voterId}] idea failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await wait(randomInt(random, 400, 3000));
    }

    const voted = new Set<string>();
    while (!outerSignal?.aborted && remaining() > 500) {
      await wait(randomInt(random, 1200, 4500));
      if (outerSignal?.aborted || remaining() <= 0) break;
      try {
        const stateRes = await sendRequest(
          fetchImpl,
          buildStateRequest(config.url, config.code, voterId),
          10_000,
          outerSignal,
        );
        if (!stateRes.ok) {
          stats.errors++;
          continue;
        }
        const queue =
          ((stateRes.body as { queue?: QueueFeature[] } | null)?.queue ?? []);
        const candidates = queue.filter(
          (f) => typeof f.id === "string" && !own.has(f.id) && !voted.has(f.id),
        );
        if (candidates.length === 0) continue;
        const target = candidates[randomInt(random, 0, candidates.length - 1)];
        const voteRes = await sendRequest(
          fetchImpl,
          buildVoteRequest(config.url, config.code, target.id, voterId),
          10_000,
          outerSignal,
        );
        if (voteRes.ok) {
          voted.add(target.id);
          stats.votesCast++;
          log(`[${voterId}] upvoted ${target.id.slice(0, 8)}`);
        } else {
          stats.errors++;
        }
      } catch (error) {
        if (outerSignal?.aborted) break;
        stats.errors++;
        log(
          `[${voterId}] vote failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  log(
    `Crowd of ${config.viewers} viewers -> ${config.url} room ${config.code} for ${config.minutes} min`,
  );
  await Promise.all(
    Array.from({ length: config.viewers }, (_, i) => simulateViewer(i)),
  );
  log(
    `Done: ${stats.suggestionsSent} ideas sent (${stats.suggestionsAccepted} saved), ${stats.votesCast} votes, ${stats.errors} errors`,
  );
  return stats;
}

async function main(): Promise<void> {
  let config: CrowdConfig;
  try {
    config = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(
      `crowd: ${error instanceof Error ? error.message : String(error)}`,
    );
    console.error(
      "Usage: npx tsx scripts/crowd.ts --code ABCDE [--url http://localhost:3000] [--viewers 8] [--minutes 2]",
    );
    process.exitCode = 1;
    return;
  }

  const controller = new AbortController();
  process.once("SIGINT", () => {
    console.log("\ncrowd: stopping...");
    controller.abort();
  });

  await runCrowd(config, { signal: controller.signal });
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  main().catch((error) => {
    console.error("crowd: fatal:", error);
    process.exitCode = 1;
  });
}
