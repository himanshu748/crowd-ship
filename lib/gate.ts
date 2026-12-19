import {
  chat,
  NexusConfigError,
  type ChatOptions,
  type ChatResult,
} from "./nexus";
import {
  buildGateMessages,
  gateRetryMessage,
  parseGateResponse,
  GATE_MAX_TOKENS,
  GATE_TIMEOUT_MS,
  type PromptMessage,
  type QueuedFeatureRef,
} from "./prompts";

/** A suggestion the gate could not decide on: left pending for the host. */
export const REVIEW_LATER = "review later";

export type GateOutcome =
  | {
      verdict: "accept" | "reject" | "merge";
      title: string;
      reason: string;
      mergeInto: string | null;
    }
  | { verdict: "pending"; reason: typeof REVIEW_LATER; title: null };

export type RunGateInput = {
  roomId: string;
  featureId: string;
  seedDescription: string;
  liveAppTitle: string;
  suggestion: string;
  queuedFeatures: QueuedFeatureRef[];
  requestId?: string | null;
};

export type GateChatFn = (options: ChatOptions) => Promise<ChatResult>;

/**
 * Run the Nexus Auto gate on one suggestion using an injected chat function.
 * Calls the model up to twice: a second attempt (with the bad output fed
 * back) when the response is not valid strict JSON, fails schema validation,
 * or names an unknown merge target. If both attempts fail, or the model call
 * itself fails, the suggestion is left for the host with reason
 * "review later". A missing FIREWORKS_API_KEY throws NexusConfigError.
 */
export async function runGateWith(
  input: RunGateInput,
  chatFn: GateChatFn,
): Promise<GateOutcome> {
  let messages: PromptMessage[] = buildGateMessages({
    seedDescription: input.seedDescription,
    liveAppTitle: input.liveAppTitle,
    suggestion: input.suggestion,
    queuedFeatures: input.queuedFeatures,
  });
  const validMergeIds = input.queuedFeatures.map((f) => f.id);

  for (let attempt = 0; attempt < 2; attempt++) {
    let text: string;
    try {
      const result = await chatFn({
        kind: "gate",
        messages,
        maxTokens: GATE_MAX_TOKENS,
        timeoutMs: GATE_TIMEOUT_MS,
        stream: false,
        roomId: input.roomId,
        featureId: input.featureId,
        versionN: null,
        requestId: input.requestId ?? null,
      });
      text = result.text;
    } catch (error) {
      if (error instanceof NexusConfigError) throw error;
      // Model call failed (timeout, API error). No retry: surface as pending.
      return { verdict: "pending", reason: REVIEW_LATER, title: null };
    }

    const parsed = parseGateResponse(text, validMergeIds);
    if (parsed.ok) {
      return {
        verdict: parsed.value.verdict,
        title: parsed.value.title,
        reason: parsed.value.reason,
        mergeInto: parsed.value.mergeInto,
      };
    }
    if (attempt === 0) {
      messages = [...messages, ...gateRetryMessage(text)];
    }
  }

  return { verdict: "pending", reason: REVIEW_LATER, title: null };
}

/** Run the Nexus Auto gate on one suggestion using the shared client. */
export async function runGate(input: RunGateInput): Promise<GateOutcome> {
  return runGateWith(input, chat);
}
