import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  chatWithClient,
  isRetryableStatus,
  MAX_NEXUS_RETRIES,
  retryDelayMs,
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

class HttpError extends Error {
  status: number;
  constructor(status: number, message = `HTTP ${status}`) {
    super(message);
    this.name = "APIError";
    this.status = status;
  }
}

async function* chunks(
  list: NexusStreamChunk[],
): AsyncIterable<NexusStreamChunk> {
  for (const chunk of list) yield chunk;
}

async function* failingChunks(): AsyncIterable<NexusStreamChunk> {
  yield { model: "m", choices: [{ delta: { content: "Hel" } }] };
  throw new HttpError(500, "stream broke");
}

const okCompletion: NexusCompletion = {
  model: "served-model",
  choices: [{ message: { content: "ok" } }],
  usage: { completion_tokens: 3 },
};

describe("retry policy helpers", () => {
  it("retries only 429 and 5xx statuses", () => {
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(500)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
    expect(isRetryableStatus(599)).toBe(true);
    expect(isRetryableStatus(400)).toBe(false);
    expect(isRetryableStatus(401)).toBe(false);
    expect(isRetryableStatus(404)).toBe(false);
    expect(isRetryableStatus(600)).toBe(false);
    expect(isRetryableStatus(null)).toBe(false);
  });

  it("uses exponential backoff with jitter, capped", () => {
    expect(MAX_NEXUS_RETRIES).toBe(2);
    expect(retryDelayMs(0, () => 0)).toBe(125);
    expect(retryDelayMs(0, () => 1)).toBe(250);
    expect(retryDelayMs(1, () => 0)).toBe(250);
    expect(retryDelayMs(1, () => 1)).toBe(500);
    expect(retryDelayMs(10, () => 1)).toBe(4000);
  });
});

describe("chatWithClient retries", () => {
  it("retries 429 up to twice and succeeds on the third attempt", async () => {
    let attempt = 0;
    const { client, calls } = fakeClient(() => {
      attempt += 1;
      if (attempt < 3) throw new HttpError(429);
      return okCompletion;
    });
    const sleeps: number[] = [];
    const recorded: TurnRecordFields[] = [];

    const result = await chatWithClient(
      client,
      {
        kind: "gate",
        messages: [{ role: "user", content: "hi" }],
        maxTokens: 10,
        timeoutMs: 1000,
        roomId: "room-1",
        requestId: "req-abc",
      },
      (fields) => {
        recorded.push(fields);
      },
      {
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        random: () => 0.5,
        retryBaseMs: 100,
      },
    );

    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([75, 150]);
    expect(result.text).toBe("ok");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ ok: true, requestId: "req-abc" });
  });

  it("retries 5xx at most 2 times then records one failure and rethrows", async () => {
    const { client, calls } = fakeClient(() => {
      throw new HttpError(503);
    });
    const sleeps: number[] = [];
    const recorded: TurnRecordFields[] = [];

    await expect(
      chatWithClient(
        client,
        {
          kind: "build",
          messages: [{ role: "user", content: "hi" }],
          roomId: "room-1",
          requestId: "req-503",
        },
        (fields) => {
          recorded.push(fields);
        },
        {
          sleep: async (ms) => {
            sleeps.push(ms);
          },
          random: () => 0,
          retryBaseMs: 100,
        },
      ),
    ).rejects.toThrow(HttpError);

    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([50, 100]);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      ok: false,
      requestId: "req-503",
    });
    expect(recorded[0].error).toContain("503");
  });

  it("never retries 4xx responses other than 429", async () => {
    for (const status of [400, 401, 403, 404]) {
      const { client, calls } = fakeClient(() => {
        throw new HttpError(status);
      });
      const sleeps: number[] = [];
      await expect(
        chatWithClient(
          client,
          {
            kind: "gate",
            messages: [{ role: "user", content: "hi" }],
            roomId: "room-1",
          },
          () => {},
          {
            sleep: async (ms) => {
              sleeps.push(ms);
            },
            random: () => 0.5,
          },
        ),
      ).rejects.toThrow(HttpError);
      expect(calls).toHaveLength(1);
      expect(sleeps).toEqual([]);
    }
  });

  it("retries a stream that failed before emitting any token", async () => {
    let attempt = 0;
    const { client, calls } = fakeClient(() => {
      attempt += 1;
      if (attempt === 1) throw new HttpError(500);
      return chunks([
        { model: "streamer", choices: [{ delta: { content: "ok" } }] },
      ]);
    });
    const tokens: string[] = [];
    const result = await chatWithClient(
      client,
      {
        kind: "build",
        messages: [{ role: "user", content: "hi" }],
        stream: true,
        onToken: (t) => tokens.push(t),
        roomId: "room-1",
      },
      () => {},
      { sleep: async () => {}, random: () => 0.5 },
    );
    expect(calls).toHaveLength(2);
    expect(tokens).toEqual(["ok"]);
    expect(result.text).toBe("ok");
  });

  it("does not retry a stream after tokens were already emitted", async () => {
    const { client, calls } = fakeClient(() => failingChunks());
    const tokens: string[] = [];
    const recorded: TurnRecordFields[] = [];
    await expect(
      chatWithClient(
        client,
        {
          kind: "build",
          messages: [{ role: "user", content: "hi" }],
          stream: true,
          onToken: (t) => tokens.push(t),
          roomId: "room-1",
        },
        (fields) => {
          recorded.push(fields);
        },
        { sleep: async () => {}, random: () => 0.5 },
      ),
    ).rejects.toThrow(HttpError);
    expect(calls).toHaveLength(1);
    expect(tokens).toEqual(["Hel"]);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].ok).toBe(false);
  });

  it("generates a request id when the caller did not provide one", async () => {
    const { client } = fakeClient(() => okCompletion);
    const recorded: TurnRecordFields[] = [];
    await chatWithClient(
      client,
      {
        kind: "gate",
        messages: [{ role: "user", content: "hi" }],
        roomId: "room-1",
      },
      (fields) => {
        recorded.push(fields);
      },
    );
    expect(recorded[0].requestId).toBeTruthy();
    expect(typeof recorded[0].requestId).toBe("string");
  });
});
