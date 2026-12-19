import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  buildChatParams,
  buildRequestOptions,
  chatWithClient,
  describeNexusError,
  NEXUS_BASE_URL,
  NEXUS_MODEL,
  PING_MAX_TOKENS,
  PING_TIMEOUT_MS,
  pingWithClient,
  timeoutSignal,
  type NexusClient,
  type NexusCompletion,
  type NexusCreateParams,
  type NexusRequestOptions,
  type NexusStreamChunk,
  type TurnRecordFields,
} from "../lib/nexus";

type CreateResult = NexusCompletion | AsyncIterable<NexusStreamChunk>;

function fakeClient(
  handler: (
    body: NexusCreateParams,
    options?: NexusRequestOptions,
  ) => CreateResult | Promise<CreateResult>,
) {
  const calls: Array<{
    body: NexusCreateParams;
    options?: NexusRequestOptions;
  }> = [];
  const client: NexusClient = {
    chat: {
      completions: {
        create: async (body, options) => {
          calls.push({ body, options });
          return handler(body, options);
        },
      },
    },
  };
  return { client, calls };
}

class AuthenticationError extends Error {
  status: number;
  error: { message: string };
  constructor(message: string, providerMessage: string) {
    super(message);
    this.name = "AuthenticationError";
    this.status = 401;
    this.error = { message: providerMessage };
  }
}

async function* chunks(
  list: NexusStreamChunk[],
): AsyncIterable<NexusStreamChunk> {
  for (const chunk of list) yield chunk;
}

describe("Nexus configuration", () => {
  it("targets Fireworks' OpenAI-compatible endpoint with model auto", () => {
    expect(NEXUS_BASE_URL).toBe("https://api.fireworks.ai/inference/v1");
    expect(NEXUS_MODEL).toBe("auto");
  });
});

describe("buildChatParams", () => {
  const messages = [
    { role: "system" as const, content: "sys" },
    { role: "user" as const, content: "hi" },
  ];

  it("does not send stream_options for non-streaming calls", () => {
    const params = buildChatParams({
      messages,
      maxTokens: 300,
      stream: false,
    });
    expect(params.model).toBe("auto");
    expect(params.max_tokens).toBe(300);
    expect(params.stream).toBeUndefined();
    expect(params.stream_options).toBeUndefined();
    expect("stream_options" in params).toBe(false);
  });

  it("sends stream_options.include_usage only when streaming", () => {
    const params = buildChatParams({
      messages,
      maxTokens: 300,
      stream: true,
    });
    expect(params.stream).toBe(true);
    expect(params.stream_options).toEqual({ include_usage: true });
  });
});

describe("timeout handling", () => {
  it("creates a non-aborted AbortSignal for a 15 s timeout", () => {
    const signal = timeoutSignal(15_000);
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
  });

  it("ignores missing or non-positive timeouts instead of firing instantly", () => {
    expect(timeoutSignal(undefined)).toBeUndefined();
    expect(timeoutSignal(0)).toBeUndefined();
    expect(timeoutSignal(-1)).toBeUndefined();
    expect(buildRequestOptions(undefined)).toEqual({ maxRetries: 0 });
    expect(buildRequestOptions(0)).toEqual({ maxRetries: 0 });
  });

  it("actually aborts once the timeout elapses", async () => {
    const signal = timeoutSignal(5);
    expect(signal?.aborted).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(signal?.aborted).toBe(true);
  });

  it("passes the deadline as an AbortSignal on the request", async () => {
    const { client, calls } = fakeClient(() => ({
      model: "auto-served",
      choices: [{ message: { content: "ok" } }],
      usage: { completion_tokens: 1 },
    }));
    await chatWithClient(
      client,
      {
        kind: "gate",
        messages: [{ role: "user", content: "hi" }],
        maxTokens: 10,
        timeoutMs: 15_000,
        roomId: "room-1",
      },
      () => {},
    );
    const options = calls[0].options;
    expect(options?.timeout).toBe(15_000);
    expect(options?.maxRetries).toBe(0);
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    expect(options?.signal?.aborted).toBe(false);
  });
});

describe("chatWithClient", () => {
  it("returns telemetry for a non-streaming call and records the turn", async () => {
    const { client, calls } = fakeClient(() => ({
      model: "accounts/fireworks/models/chosen",
      choices: [{ message: { content: "hello world" } }],
      usage: { completion_tokens: 4 },
    }));
    const recorded: TurnRecordFields[] = [];

    const result = await chatWithClient(
      client,
      {
        kind: "gate",
        messages: [{ role: "user", content: "hi" }],
        maxTokens: 300,
        timeoutMs: 15_000,
        roomId: "room-1",
        featureId: "f1",
      },
      (fields) => {
        recorded.push(fields);
      },
    );

    expect(calls[0].body.model).toBe("auto");
    expect(calls[0].body.max_tokens).toBe(300);
    expect(calls[0].body.stream_options).toBeUndefined();
    expect(result.text).toBe("hello world");
    expect(result.model).toBe("accounts/fireworks/models/chosen");
    expect(result.outputTokens).toBe(4);
    expect(result.streamed).toBe(false);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      model: "accounts/fireworks/models/chosen",
      outputTokens: 4,
      ok: true,
      error: null,
    });
  });

  it("streams tokens, requests usage, and records the served model", async () => {
    const { client, calls } = fakeClient(() =>
      chunks([
        {
          model: "accounts/fireworks/models/streamer",
          choices: [{ delta: { content: "Hel" } }],
        },
        { choices: [{ delta: { content: "lo" } }] },
        {
          choices: [],
          usage: { completion_tokens: 2 },
        },
      ]),
    );
    const tokens: string[] = [];
    const recorded: TurnRecordFields[] = [];

    const result = await chatWithClient(
      client,
      {
        kind: "build",
        messages: [{ role: "user", content: "build it" }],
        maxTokens: 1000,
        timeoutMs: 90_000,
        stream: true,
        onToken: (t) => tokens.push(t),
        roomId: "room-1",
      },
      (fields) => {
        recorded.push(fields);
      },
    );

    expect(calls[0].body.stream).toBe(true);
    expect(calls[0].body.stream_options).toEqual({ include_usage: true });
    expect(calls[0].options?.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0].options?.signal?.aborted).toBe(false);
    expect(tokens).toEqual(["Hel", "lo"]);
    expect(result.text).toBe("Hello");
    expect(result.model).toBe("accounts/fireworks/models/streamer");
    expect(result.outputTokens).toBe(2);
    expect(result.streamed).toBe(true);
    expect(recorded[0]).toMatchObject({
      ok: true,
      model: "accounts/fireworks/models/streamer",
      outputTokens: 2,
      error: null,
    });
  });

  it("records a secret-free error description on failure and rethrows", async () => {
    const secret = "fw-secret-key-123456";
    const providerMessage = `Invalid API key ${secret} ` + "x".repeat(300);
    const error = new AuthenticationError(
      `401 ${providerMessage}`,
      providerMessage,
    );
    const { client } = fakeClient(() => {
      throw error;
    });
    const recorded: TurnRecordFields[] = [];
    const previousKey = process.env.FIREWORKS_API_KEY;
    process.env.FIREWORKS_API_KEY = secret;

    try {
      await expect(
        chatWithClient(
          client,
          {
            kind: "gate",
            messages: [{ role: "user", content: "hi" }],
            maxTokens: 300,
            timeoutMs: 15_000,
            roomId: "room-1",
            featureId: "f1",
          },
          (fields) => {
            recorded.push(fields);
          },
        ),
      ).rejects.toBe(error);
    } finally {
      if (previousKey === undefined) delete process.env.FIREWORKS_API_KEY;
      else process.env.FIREWORKS_API_KEY = previousKey;
    }

    expect(recorded).toHaveLength(1);
    const turn = recorded[0];
    expect(turn.ok).toBe(false);
    expect(turn.model).toBeNull();
    expect(turn.outputTokens).toBe(0);
    expect(turn.error).toBeTruthy();
    expect(turn.error).toContain("AuthenticationError");
    expect(turn.error).toContain("401");
    expect(turn.error).not.toContain(secret);
    expect(turn.error).not.toMatch(/headers/i);
    // Prefix plus the provider message capped at 200 chars.
    expect(turn.error!.length).toBeLessThanOrEqual(
      "AuthenticationError 401: ".length + 200,
    );
  });
});

describe("describeNexusError", () => {
  it("includes class name, status, and redacted provider message", () => {
    const err = new AuthenticationError(
      "401 bad key",
      "Invalid key sk-abc123 (Authorization: Bearer sk-abc123)",
    );
    const text = describeNexusError(err, "sk-abc123");
    expect(text).toContain("AuthenticationError 401");
    expect(text).toContain("Invalid key");
    expect(text).not.toContain("sk-abc123");
    expect(text).toContain("[redacted]");
  });

  it("handles errors without a status and truncates to 200 chars", () => {
    class APIConnectionError extends Error {}
    const err = new APIConnectionError("y".repeat(500));
    const text = describeNexusError(err);
    expect(text.startsWith("APIConnectionError: ")).toBe(true);
    expect(text.length).toBe("APIConnectionError: ".length + 200);
  });
});

describe("pingWithClient", () => {
  it("makes one tiny call with max 5 tokens and a 15 s timeout", async () => {
    const { client, calls } = fakeClient(() => ({
      model: "auto-picked-model",
      choices: [{ message: { content: "p" } }],
      usage: { completion_tokens: 1 },
    }));

    const result = await pingWithClient(client);

    expect(calls).toHaveLength(1);
    expect(calls[0].body.model).toBe("auto");
    expect(calls[0].body.max_tokens).toBe(PING_MAX_TOKENS);
    expect(calls[0].body.max_tokens).toBe(5);
    expect(calls[0].body.stream_options).toBeUndefined();
    expect(calls[0].options?.timeout).toBe(PING_TIMEOUT_MS);
    expect(calls[0].options?.timeout).toBe(15_000);
    expect(calls[0].options?.signal?.aborted).toBe(false);
    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
    expect(result.model).toBe("auto-picked-model");
    expect(result.error).toBeNull();
    expect(typeof result.latency_ms).toBe("number");
  });

  it("reports status and a sanitized error without the key", async () => {
    const secret = "fw-secret-ping-key";
    const { client } = fakeClient(() => {
      throw new AuthenticationError(
        "401 unauthorized",
        `bad key ${secret} for header Authorization`,
      );
    });

    const result = await pingWithClient(client, 15_000, secret);

    expect(result.ok).toBe(false);
    expect(result.status).toBe(401);
    expect(result.model).toBeNull();
    expect(result.error).toContain("AuthenticationError");
    expect(result.error).toContain("401");
    expect(result.error).not.toContain(secret);
  });
});
