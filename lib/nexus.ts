import "server-only";
import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { checkRoomTokenBudget, type TokenBudgetDb } from "./budget";
import {
  recordNexusFailure,
  recordNexusSuccess,
  type CircuitDb,
} from "./circuit";
import { getDb } from "./db";
import { logEvent, newRequestId } from "./log";

/** Nexus Auto: Fireworks' OpenAI-compatible endpoint that routes each call to the best model. */
export const NEXUS_BASE_URL = "https://api.fireworks.ai/inference/v1";
export const NEXUS_MODEL = "auto";

/** Health ping limits: tiny output budget and a 15 s deadline. */
export const PING_MAX_TOKENS = 5;
export const PING_TIMEOUT_MS = 15_000;

/** Thrown when FIREWORKS_API_KEY is not configured. */
export class NexusConfigError extends Error {
  constructor() {
    super(
      "FIREWORKS_API_KEY is not configured. Add it to the environment (see .env.example).",
    );
    this.name = "NexusConfigError";
  }
}

/** Thrown when a room has used its hourly output-token budget. */
export class NexusBudgetError extends Error {
  used: number;
  budget: number;
  constructor(used = 0, budget = 0) {
    super(
      `Hourly Nexus token budget reached for this room (${used}/${budget} tokens). Try again later.`,
    );
    this.name = "NexusBudgetError";
    this.used = used;
    this.budget = budget;
  }
}

/** Retry policy for Nexus calls: max 2 retries on 429 and 5xx only. */
export const MAX_NEXUS_RETRIES = 2;
export const RETRY_BASE_MS = 250;
export const RETRY_MAX_MS = 4_000;

/** True only for HTTP 429 and 5xx responses (never other 4xx). */
export function isRetryableStatus(status: number | null): boolean {
  return status === 429 || (status !== null && status >= 500 && status <= 599);
}

/** Exponential backoff with jitter (50%-100% of the exponential step). */
export function retryDelayMs(
  attempt: number,
  random: () => number = Math.random,
  baseMs: number = RETRY_BASE_MS,
): number {
  const exponential = baseMs * 2 ** attempt;
  const jitter = 0.5 + random() * 0.5;
  return Math.min(RETRY_MAX_MS, Math.round(exponential * jitter));
}

let client: OpenAI | null = null;

/** The shared Nexus Auto client. Throws NexusConfigError if the key is missing. */
export function getNexus(): OpenAI {
  const apiKey = process.env.FIREWORKS_API_KEY?.trim();
  if (!apiKey) throw new NexusConfigError();
  if (!client) {
    client = new OpenAI({
      apiKey,
      baseURL: NEXUS_BASE_URL,
      // Retries are handled by callers (the gate retries once) so timeouts stay honest.
      maxRetries: 0,
    });
  }
  return client;
}

export type TurnKind = "gate" | "plan" | "build" | "repair";

export type NexusMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type ChatOptions = {
  kind: TurnKind;
  messages: NexusMessage[];
  maxTokens?: number;
  timeoutMs?: number;
  stream?: boolean;
  /** Called with each streamed delta (only when stream is true). */
  onToken?: (text: string) => void;
  /** Required to record the turn row. */
  roomId: string;
  featureId?: string | null;
  versionN?: number | null;
  /** Request id propagated into the turns row (generated when absent). */
  requestId?: string | null;
};

export type ChatResult = {
  text: string;
  /** The model Nexus Auto actually served, from the response's model field. */
  model: string;
  latencyMs: number;
  firstTokenMs: number;
  outputTokens: number;
  /** Output tokens per second from first token to last token. */
  tps: number;
  streamed: boolean;
};

export type TurnRecordFields = {
  model: string | null;
  latencyMs: number;
  outputTokens: number;
  tps: number;
  ok: boolean;
  /** Short, secret-free error description on failed turns; null on success. */
  error: string | null;
  /** Request id that caused this turn. */
  requestId?: string | null;
};

// ---------------------------------------------------------------------------
// Minimal client interface so tests can pass a fake client
// ---------------------------------------------------------------------------

export type NexusCreateParams = {
  model: string;
  messages: ChatCompletionMessageParam[];
  max_tokens?: number;
  stream?: boolean;
  stream_options?: { include_usage: boolean };
};

export type NexusRequestOptions = {
  maxRetries: number;
  timeout?: number;
  signal?: AbortSignal;
};

export type NexusCompletion = {
  model?: string | null;
  choices?: Array<{ message?: { content?: string | null } | null }>;
  usage?: { completion_tokens?: number | null } | null;
};

export type NexusStreamChunk = {
  model?: string | null;
  choices?: Array<{ delta?: { content?: string | null } | null }>;
  usage?: { completion_tokens?: number | null } | null;
};

export type NexusClient = {
  chat: {
    completions: {
      create(
        body: NexusCreateParams,
        options?: NexusRequestOptions,
      ): Promise<NexusCompletion | AsyncIterable<NexusStreamChunk>>;
    };
  };
};

// ---------------------------------------------------------------------------
// Request construction
// ---------------------------------------------------------------------------

function toParams(messages: NexusMessage[]): ChatCompletionMessageParam[] {
  return messages.map((m) => {
    switch (m.role) {
      case "assistant":
        return { role: "assistant" as const, content: m.content };
      case "user":
        return { role: "user" as const, content: m.content };
      default:
        return { role: "system" as const, content: m.content };
    }
  });
}

/**
 * Build the chat completion body. `stream_options` is only sent for streaming
 * requests; Fireworks rejects it on non-streaming calls.
 */
export function buildChatParams(
  options: Pick<ChatOptions, "messages" | "maxTokens" | "stream">,
): NexusCreateParams {
  const params: NexusCreateParams = {
    model: NEXUS_MODEL,
    messages: toParams(options.messages),
  };
  if (options.maxTokens !== undefined) {
    params.max_tokens = options.maxTokens;
  }
  if (options.stream) {
    params.stream = true;
    params.stream_options = { include_usage: true };
  }
  return params;
}

/**
 * Create an AbortSignal that fires after `timeoutMs` milliseconds. Returns
 * undefined for missing/non-positive values so a timeout can never fire
 * instantly. AbortSignal.timeout takes milliseconds: 15_000 = 15 seconds.
 */
export function timeoutSignal(timeoutMs?: number): AbortSignal | undefined {
  if (
    typeof timeoutMs !== "number" ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0
  ) {
    return undefined;
  }
  return AbortSignal.timeout(timeoutMs);
}

/**
 * Per-request options for the OpenAI SDK: no retries, plus an AbortSignal
 * deadline that also covers streaming response bodies (the SDK's numeric
 * timeout only covers headers for streams).
 */
export function buildRequestOptions(timeoutMs?: number): NexusRequestOptions {
  const options: NexusRequestOptions = { maxRetries: 0 };
  if (
    typeof timeoutMs === "number" &&
    Number.isFinite(timeoutMs) &&
    timeoutMs > 0
  ) {
    options.timeout = timeoutMs;
    options.signal = timeoutSignal(timeoutMs);
  }
  return options;
}

// ---------------------------------------------------------------------------
// Error descriptions (secret-free)
// ---------------------------------------------------------------------------

function getHttpStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const e = error as { status?: unknown; response?: { status?: unknown } };
  if (typeof e.status === "number") return e.status;
  if (typeof e.response?.status === "number") return e.response.status;
  return null;
}

function getErrorClassName(error: unknown): string {
  if (error && typeof error === "object") {
    const ctor = (error as { constructor?: { name?: unknown } }).constructor;
    if (
      ctor &&
      typeof ctor.name === "string" &&
      ctor.name &&
      ctor.name !== "Object"
    ) {
      return ctor.name;
    }
    const name = (error as { name?: unknown }).name;
    if (typeof name === "string" && name) return name;
  }
  return "Error";
}

function getProviderMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (!error || typeof error !== "object") return "";
  const e = error as { error?: unknown; message?: unknown };
  const nested = e.error;
  if (typeof nested === "string" && nested.trim()) return nested;
  if (nested && typeof nested === "object") {
    const m = (nested as { message?: unknown }).message;
    if (typeof m === "string" && m.trim()) return m;
  }
  if (typeof e.message === "string" && e.message.trim()) return e.message;
  return "";
}

function sanitizeMessage(message: string, secret?: string | null): string {
  let out = message;
  const key = secret?.trim();
  if (key) out = out.split(key).join("[redacted]");
  out = out.replace(/Bearer\s+[^\s"']+/gi, "Bearer [redacted]");
  out = out.replace(
    /\b(api[_-]?key|authorization)\b\s*[:=]\s*[^\s,;"']+/gi,
    "$1: [redacted]",
  );
  out = out
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return out.slice(0, 200);
}

/**
 * Describe a failed Nexus call without leaking secrets or request headers:
 * error class name, HTTP status if any, and the provider's error message
 * (redacted and truncated to 200 chars).
 */
export function describeNexusError(
  error: unknown,
  secret?: string | null,
): string {
  const name = getErrorClassName(error);
  const status = getHttpStatus(error);
  let message = getProviderMessage(error);
  if (status !== null && message.startsWith(`${status} `)) {
    message = message.slice(String(status).length + 1);
  }
  message = sanitizeMessage(message, secret);
  const head = status !== null ? `${name} ${status}` : name;
  return message ? `${head}: ${message}` : head;
}

// ---------------------------------------------------------------------------
// Turn recording
// ---------------------------------------------------------------------------

function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Best-effort turn recording: never let logging break the model call. */
async function recordTurn(
  options: ChatOptions,
  fields: TurnRecordFields,
): Promise<void> {
  try {
    await getDb().from("turns").insert({
      room_id: options.roomId,
      version_n: options.versionN ?? null,
      feature_id: options.featureId ?? null,
      kind: options.kind,
      model: fields.model,
      latency_ms: fields.latencyMs,
      output_tokens: fields.outputTokens,
      tps: fields.tps,
      ok: fields.ok,
      error: fields.error,
      request_id: fields.requestId ?? options.requestId ?? null,
    });
  } catch (error) {
    logEvent("error", "turn_record_failed", {
      request_id: fields.requestId ?? options.requestId ?? null,
      room_id: options.roomId,
      kind: options.kind,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

export type ChatRuntime = {
  /** Injectable sleep/random for deterministic retry tests. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  retryBaseMs?: number;
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One Nexus Auto call with full turn telemetry, using the supplied client.
 * Measures latency, first-token time, output tokens (from usage, or
 * characters/4 if missing) and tokens/sec, and records one turn row with the
 * served model name (or a secret-free error description on failure).
 *
 * Retries up to MAX_NEXUS_RETRIES (2) times with exponential backoff + jitter
 * on 429 and 5xx responses only; other 4xx responses fail immediately. A
 * stream that has already emitted tokens is never retried (to avoid duplicate
 * tokens).
 */
export async function chatWithClient(
  nexus: NexusClient,
  options: ChatOptions,
  record: (fields: TurnRecordFields) => Promise<void> | void = () => {},
  runtime: ChatRuntime = {},
): Promise<ChatResult> {
  const started = performance.now();
  const sleep = runtime.sleep ?? defaultSleep;
  const random = runtime.random ?? Math.random;
  const retryBaseMs = runtime.retryBaseMs ?? RETRY_BASE_MS;
  const requestId = options.requestId?.trim() || newRequestId();
  const maxAttempts = MAX_NEXUS_RETRIES + 1;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let emittedToken = false;
    try {
      const params = buildChatParams(options);
      const requestOptions = buildRequestOptions(options.timeoutMs);

      if (options.stream) {
        const stream = (await nexus.chat.completions.create(
          params,
          requestOptions,
        )) as AsyncIterable<NexusStreamChunk>;

        let text = "";
        let model = "";
        let usageTokens: number | null = null;
        let firstTokenMs = 0;
        let lastTokenMs = 0;

        for await (const chunk of stream) {
          if (!model && chunk.model) model = chunk.model;
          const delta = chunk.choices?.[0]?.delta?.content ?? "";
          if (delta) {
            const now = performance.now();
            if (!firstTokenMs) firstTokenMs = now - started;
            lastTokenMs = now;
            text += delta;
            emittedToken = true;
            options.onToken?.(delta);
          }
          if (chunk.usage?.completion_tokens != null) {
            usageTokens = chunk.usage.completion_tokens;
          }
        }

        const latencyMs = Math.round(performance.now() - started);
        if (!firstTokenMs) firstTokenMs = latencyMs;
        if (!lastTokenMs) lastTokenMs = latencyMs;
        const outputTokens = usageTokens ?? estimateTokens(text);
        // Tokens per second from first token to last token; fall back to the
        // whole span when everything arrives in a single chunk.
        let spanMs = lastTokenMs - firstTokenMs;
        if (spanMs < 50) spanMs = latencyMs;
        const tps = spanMs > 0 ? round1(outputTokens / (spanMs / 1000)) : 0;

        const result: ChatResult = {
          text,
          model: model || NEXUS_MODEL,
          latencyMs,
          firstTokenMs: Math.round(firstTokenMs),
          outputTokens,
          tps,
          streamed: true,
        };
        await record({
          model: result.model,
          latencyMs,
          outputTokens,
          tps,
          ok: true,
          error: null,
          requestId,
        });
        return result;
      }

      const response = (await nexus.chat.completions.create(
        params,
        requestOptions,
      )) as NexusCompletion;

      const latencyMs = Math.round(performance.now() - started);
      const text = response.choices?.[0]?.message?.content ?? "";
      const model = response.model || NEXUS_MODEL;
      const outputTokens =
        response.usage?.completion_tokens ?? estimateTokens(text);
      const tps =
        latencyMs > 0 ? round1(outputTokens / (latencyMs / 1000)) : 0;

      const result: ChatResult = {
        text,
        model,
        latencyMs,
        firstTokenMs: latencyMs,
        outputTokens,
        tps,
        streamed: false,
      };
      await record({
        model,
        latencyMs,
        outputTokens,
        tps,
        ok: true,
        error: null,
        requestId,
      });
      return result;
    } catch (error) {
      if (error instanceof NexusConfigError) throw error;
      lastError = error;
      const status = getHttpStatus(error);
      const canRetry =
        attempt < MAX_NEXUS_RETRIES &&
        isRetryableStatus(status) &&
        !emittedToken;
      if (!canRetry) break;
      await sleep(retryDelayMs(attempt, random, retryBaseMs));
    }
  }

  const latencyMs = Math.round(performance.now() - started);
  await record({
    model: null,
    latencyMs,
    outputTokens: 0,
    tps: 0,
    ok: false,
    error: describeNexusError(lastError, process.env.FIREWORKS_API_KEY),
    requestId,
  });
  throw lastError;
}

/**
 * One Nexus Auto call with turn telemetry, using the shared client.
 * Enforces the per-room hourly token budget, records the circuit breaker
 * outcome and always propagates a request id into the turn row.
 */
export async function chat(options: ChatOptions): Promise<ChatResult> {
  const nexus = getNexus(); // throws NexusConfigError before any call
  const requestId = options.requestId?.trim() || newRequestId();
  const chatOptions: ChatOptions = { ...options, requestId };
  const db = getDb();

  const budget = await checkRoomTokenBudget(
    db as unknown as TokenBudgetDb,
    options.roomId,
    Date.now(),
  );
  if (!budget.allowed) {
    const error = new NexusBudgetError(budget.used, budget.budget);
    await recordTurn(chatOptions, {
      model: null,
      latencyMs: 0,
      outputTokens: 0,
      tps: 0,
      ok: false,
      error: describeNexusError(error, process.env.FIREWORKS_API_KEY),
      requestId,
    });
    throw error;
  }

  try {
    const result = await chatWithClient(
      nexus as unknown as NexusClient,
      chatOptions,
      (fields) => recordTurn(chatOptions, fields),
    );
    await recordNexusSuccess(
      db as unknown as CircuitDb,
      options.roomId,
      Date.now(),
    );
    return result;
  } catch (error) {
    if (
      !(error instanceof NexusConfigError) &&
      !(error instanceof NexusBudgetError)
    ) {
      await recordNexusFailure(
        db as unknown as CircuitDb,
        options.roomId,
        Date.now(),
      );
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Health ping
// ---------------------------------------------------------------------------

export type NexusPingResult = {
  ok: boolean;
  status: number | null;
  model: string | null;
  latency_ms: number;
  error: string | null;
};

/** Tiny Nexus Auto call for GET /api/health?ping=1 (max 5 tokens, 15 s). */
export async function pingWithClient(
  nexus: NexusClient,
  timeoutMs: number = PING_TIMEOUT_MS,
  secret: string | null | undefined = process.env.FIREWORKS_API_KEY,
): Promise<NexusPingResult> {
  const started = performance.now();
  try {
    const response = (await nexus.chat.completions.create(
      {
        model: NEXUS_MODEL,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: PING_MAX_TOKENS,
      },
      buildRequestOptions(timeoutMs),
    )) as NexusCompletion;
    return {
      ok: true,
      status: 200,
      model: response.model ?? null,
      latency_ms: Math.round(performance.now() - started),
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      status: getHttpStatus(error),
      model: null,
      latency_ms: Math.round(performance.now() - started),
      error: describeNexusError(error, secret),
    };
  }
}

/** Health ping using the shared Nexus Auto client. Never throws. */
export async function pingNexus(
  timeoutMs: number = PING_TIMEOUT_MS,
): Promise<NexusPingResult> {
  let nexus: OpenAI;
  try {
    nexus = getNexus();
  } catch (error) {
    return {
      ok: false,
      status: null,
      model: null,
      latency_ms: 0,
      error: describeNexusError(error, null),
    };
  }
  return pingWithClient(
    nexus as unknown as NexusClient,
    timeoutMs,
    process.env.FIREWORKS_API_KEY,
  );
}
