import "server-only";
import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { getDb } from "./db";

/** Nexus Auto: Fireworks' OpenAI-compatible endpoint that routes each call to the best model. */
export const NEXUS_BASE_URL = "https://api.fireworks.ai/inference/v1";
export const NEXUS_MODEL = "auto";

/** Thrown when FIREWORKS_API_KEY is not configured. */
export class NexusConfigError extends Error {
  constructor() {
    super(
      "FIREWORKS_API_KEY is not configured. Add it to the environment (see .env.example).",
    );
    this.name = "NexusConfigError";
  }
}

let client: OpenAI | null = null;

/** The shared Nexus Auto client. Throws NexusConfigError if the key is missing. */
export function getNexus(): OpenAI {
  const apiKey = process.env.FIREWORKS_API_KEY;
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
  fields: {
    model: string | null;
    latencyMs: number;
    outputTokens: number;
    tps: number;
    ok: boolean;
  },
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
    });
  } catch (error) {
    console.error("Could not record turn:", error);
  }
}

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
 * One Nexus Auto call with full turn telemetry. Measures latency, first-token
 * time, output tokens (from usage, or characters/4 if missing) and tokens/sec,
 * and records a row in turns with the served model name.
 */
export async function chat(options: ChatOptions): Promise<ChatResult> {
  const nexus = getNexus(); // throws NexusConfigError before any call
  const started = performance.now();

  try {
    if (options.stream) {
      const stream = await nexus.chat.completions.create(
        {
          model: NEXUS_MODEL,
          messages: toParams(options.messages),
          max_tokens: options.maxTokens,
          stream: true,
          stream_options: { include_usage: true },
        },
        { timeout: options.timeoutMs, maxRetries: 0 },
      );

      let text = "";
      let model = "";
      let usageTokens: number | null = null;
      let firstTokenMs = 0;
      let lastTokenMs = 0;

      for await (const chunk of stream) {
        if (!model && chunk.model) model = chunk.model;
        const delta = chunk.choices[0]?.delta?.content ?? "";
        if (delta) {
          const now = performance.now();
          if (!firstTokenMs) firstTokenMs = now - started;
          lastTokenMs = now;
          text += delta;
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
      await recordTurn(options, {
        model: result.model,
        latencyMs,
        outputTokens,
        tps,
        ok: true,
      });
      return result;
    }

    const response = await nexus.chat.completions.create(
      {
        model: NEXUS_MODEL,
        messages: toParams(options.messages),
        max_tokens: options.maxTokens,
      },
      { timeout: options.timeoutMs, maxRetries: 0 },
    );

    const latencyMs = Math.round(performance.now() - started);
    const text = response.choices[0]?.message?.content ?? "";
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
    await recordTurn(options, {
      model,
      latencyMs,
      outputTokens,
      tps,
      ok: true,
    });
    return result;
  } catch (error) {
    if (error instanceof NexusConfigError) throw error;
    const latencyMs = Math.round(performance.now() - started);
    await recordTurn(options, {
      model: null,
      latencyMs,
      outputTokens: 0,
      tps: 0,
      ok: false,
    });
    throw error;
  }
}
