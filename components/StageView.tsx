"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import Canary from "@/components/Canary";
import NumberTicker from "@/components/NumberTicker";
import SandboxFrame from "@/components/SandboxFrame";
import { Bolt, Check, Logo } from "@/components/Icons";
import { useRoomState } from "@/components/useRoomState";
import { getBrowserAppUrl } from "@/lib/app-url";
import {
  computeLiveTps,
  estimateTokensFromChars,
  formatDuration,
  formatLatency,
  formatTps,
  ideaToLiveSeconds,
  pickReceiptTurns,
  voteBarPct,
} from "@/lib/stage-format";

type StreamTurn = {
  kind: string;
  model: string;
  latency_ms: number;
  output_tokens: number;
  tps: number;
};

type StreamEvent =
  | { type: "stage"; stage: "plan" | "build" | "check" | "repair" }
  | { type: "token"; text: string }
  | ({ type: "turn" } & StreamTurn)
  | { type: "candidate"; n: number }
  | { type: "failed"; reason: string };

type Toast = {
  n: number;
  title: string;
  author: string | null;
  seconds: number | null;
};

function readHostKey(code: string): string | null {
  try {
    return window.localStorage.getItem(`crowdship:host:${code}`);
  } catch {
    return null;
  }
}

/** Read an SSE response body and dispatch each JSON data frame. */
async function readSse(
  response: Response,
  onEvent: (event: StreamEvent) => void,
): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The server returned no stream");
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let match: RegExpExecArray | null;
    while ((match = /\r?\n\r?\n/.exec(buffer)) !== null) {
      const frame = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      const data = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (!data) continue;
      try {
        onEvent(JSON.parse(data) as StreamEvent);
      } catch {
        // Ignore a malformed frame; the stream continues.
      }
    }
  }
}

const STAGE_LABELS: Record<string, string> = {
  plan: "Plan",
  build: "Build",
  check: "Check",
  repair: "Repair",
  canary: "Canary",
  promote: "Promote",
};

const STEPS = ["Plan", "Build", "Check", "Canary", "Live"] as const;

function stepIndex(stage: string | null): number {
  switch (stage) {
    case "plan":
      return 0;
    case "build":
    case "repair":
      return 1;
    case "check":
      return 2;
    case "canary":
      return 3;
    default:
      return 4; // promote or idle: Live
  }
}

const TURN_KIND_STYLES: Record<string, string> = {
  gate: "border-cool/35 bg-cool/10 text-cool",
  plan: "border-ink/25 bg-ink/[0.06] text-ink/80",
  build: "border-signal/45 bg-signal/10 text-signal",
  repair: "border-alert/45 bg-alert/10 text-alert",
};

const VERSION_CHIP_STYLES: Record<string, string> = {
  live: "border-signal/60 bg-signal/15 text-signal",
  candidate: "border-cool/40 bg-cool/10 text-cool",
  failed: "border-alert/40 bg-alert/10 text-alert",
  retired: "border-ink/15 bg-ink/[0.04] text-ink/60",
};

export default function StageView({ code }: { code: string }) {
  const { state, error } = useRoomState(code);

  const [hostKey, setHostKey] = useState<string | null>(null);
  const hostKeyRef = useRef<string | null>(null);

  const [active, setActive] = useState(false);
  const activeRef = useRef(false);
  const setActiveBoth = useCallback((value: boolean) => {
    activeRef.current = value;
    setActive(value);
  }, []);

  const [stage, setStage] = useState<string | null>(null);
  const [codeText, setCodeText] = useState("");
  const [turns, setTurns] = useState<StreamTurn[]>([]);
  const [shipError, setShipError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [canary, setCanary] = useState<{
    n: number;
    html: string;
    runId: number;
  } | null>(null);

  // Live stream telemetry: token estimates and tokens/sec while building.
  const tokenStatsRef = useRef({ firstAt: 0, lastAt: 0, chars: 0 });
  const shipStartRef = useRef(0);
  const shippingIdeaStartRef = useRef(0);
  const [liveTokens, setLiveTokens] = useState(0);
  const [liveTps, setLiveTps] = useState<number | null>(null);
  const [liveIdeaElapsed, setLiveIdeaElapsed] = useState(0);
  const [liveShipElapsed, setLiveShipElapsed] = useState(0);

  // The "shipped" moment: flash + toast when a new version goes live.
  const [flashId, setFlashId] = useState(0);
  const [flashOn, setFlashOn] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [shipTotals, setShipTotals] = useState<Record<number, number>>({});
  const prevLiveNRef = useRef<number | null>(null);

  // Time Machine: viewing an old version instead of live.
  const [viewVersion, setViewVersion] = useState<{
    n: number;
    html: string;
  } | null>(null);
  const [viewLoading, setViewLoading] = useState<number | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);

  const [joinUrl, setJoinUrl] = useState<string | null>(null);

  useEffect(() => {
    const key = readHostKey(code);
    hostKeyRef.current = key;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHostKey(key);
    setJoinUrl(`${getBrowserAppUrl()}/r/${code}`);
  }, [code]);

  // Latest state and functions for timers/callbacks without restarting them.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });

  const resetStreamTelemetry = useCallback(() => {
    tokenStatsRef.current = { firstAt: 0, lastAt: 0, chars: 0 };
    setLiveTokens(0);
    setLiveTps(null);
    setLiveIdeaElapsed(0);
    setLiveShipElapsed(0);
  }, []);

  const onStreamToken = useCallback((text: string) => {
    const now = performance.now();
    const stats = tokenStatsRef.current;
    if (!stats.firstAt) stats.firstAt = now;
    stats.lastAt = now;
    stats.chars += text.length;
    setCodeText((prev) => (prev + text).slice(-60_000));
  }, []);

  // Meter ticker: refresh tokens/sec and the elapsed clock while a ship runs.
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      const stats = tokenStatsRef.current;
      const tokens = estimateTokensFromChars(stats.chars);
      setLiveTokens(tokens);
      setLiveTps(computeLiveTps(tokens, stats.firstAt, stats.lastAt));
      if (shippingIdeaStartRef.current) {
        setLiveIdeaElapsed((Date.now() - shippingIdeaStartRef.current) / 1000);
      }
      if (shipStartRef.current) {
        setLiveShipElapsed((performance.now() - shipStartRef.current) / 1000);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [active]);

  const handleStreamEvent = useCallback(
    (event: StreamEvent, outcome: { candidate: number | null; failed: string | null }) => {
      switch (event.type) {
        case "stage":
          setStage(event.stage);
          break;
        case "token":
          onStreamToken(event.text);
          break;
        case "turn":
          setTurns((prev) => [
            ...prev,
            {
              kind: event.kind,
              model: event.model,
              latency_ms: event.latency_ms,
              output_tokens: event.output_tokens,
              tps: event.tps,
            },
          ]);
          break;
        case "candidate":
          outcome.candidate = event.n;
          break;
        case "failed":
          outcome.failed = event.reason;
          break;
      }
    },
    [onStreamToken],
  );

  const handleCandidate = useCallback(
    async (n: number) => {
      const key = hostKeyRef.current;
      if (!key) {
        setShipError("Host key missing in this browser");
        setStage(null);
        setActiveBoth(false);
        return;
      }
      setStage("canary");
      try {
        const res = await fetch(
          `/api/rooms/${encodeURIComponent(code)}/versions/${n}`,
          { headers: { "x-host-key": key }, cache: "no-store" },
        );
        const body = (await res.json().catch(() => ({}))) as {
          html?: string;
          error?: string;
        };
        if (!res.ok || typeof body.html !== "string") {
          throw new Error(body.error ?? `Could not load candidate v${n}`);
        }
        setCanary({ n, html: body.html, runId: Date.now() });
      } catch (e) {
        setShipError(e instanceof Error ? e.message : "Could not load candidate");
        setStage(null);
        setActiveBoth(false);
      }
    },
    [code, setActiveBoth],
  );

  const promoteCandidate = useCallback(
    async (n: number) => {
      const key = hostKeyRef.current;
      if (!key) {
        setShipError("Host key missing in this browser");
        setStage(null);
        setActiveBoth(false);
        return;
      }
      setStage("promote");
      try {
        const res = await fetch(
          `/api/rooms/${encodeURIComponent(code)}/versions/${n}/promote`,
          { method: "POST", headers: { "x-host-key": key } },
        );
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(body.error ?? `Promote failed (${res.status})`);
        setNotice(`v${n} is live`);
      } catch (e) {
        setShipError(e instanceof Error ? e.message : "Promote failed");
      } finally {
        setStage(null);
        setActiveBoth(false);
      }
    },
    [code, setActiveBoth],
  );

  const runRepair = useCallback(
    async (n: number, errors: string[]) => {
      const key = hostKeyRef.current;
      if (!key) {
        setShipError("Host key missing in this browser");
        setStage(null);
        setActiveBoth(false);
        return;
      }
      setStage("repair");
      setShipError(null);
      setNotice(null);
      setCodeText("");
      resetStreamTelemetry();
      try {
        const res = await fetch(
          `/api/rooms/${encodeURIComponent(code)}/versions/${n}/repair`,
          {
            method: "POST",
            headers: { "content-type": "application/json", "x-host-key": key },
            body: JSON.stringify({ errors }),
          },
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `Repair failed (${res.status})`);
        }
        const outcome: { candidate: number | null; failed: string | null } = {
          candidate: null,
          failed: null,
        };
        await readSse(res, (event) => handleStreamEvent(event, outcome));
        if (outcome.failed) {
          setShipError(outcome.failed);
          setStage(null);
          setActiveBoth(false);
          return;
        }
        if (outcome.candidate != null) {
          await handleCandidate(outcome.candidate);
          return;
        }
        setStage(null);
        setActiveBoth(false);
      } catch (e) {
        setShipError(e instanceof Error ? e.message : "Repair failed");
        setStage(null);
        setActiveBoth(false);
      }
    },
    [code, handleCandidate, handleStreamEvent, resetStreamTelemetry, setActiveBoth],
  );

  const onCanaryResult = useCallback(
    async (n: number, errors: string[]) => {
      setCanary(null);
      if (errors.length === 0) {
        await promoteCandidate(n);
      } else {
        await runRepair(n, errors);
      }
    },
    [promoteCandidate, runRepair],
  );

  const runShip = useCallback(async () => {
    const key = hostKeyRef.current;
    if (!key || activeRef.current) return;
    setActiveBoth(true);
    setShipError(null);
    setNotice(null);
    setStage("plan");
    setCodeText("");
    setTurns([]);
    resetStreamTelemetry();
    shipStartRef.current = performance.now();
    const current = stateRef.current;
    const top = current?.queue
      .filter((f) => f.status === "queued")
      .sort(
        (a, b) => b.votes - a.votes || a.created_at.localeCompare(b.created_at),
      )[0];
    const ideaStart = top ? Date.parse(top.created_at) : NaN;
    shippingIdeaStartRef.current = Number.isFinite(ideaStart) ? ideaStart : 0;
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/ship`, {
        method: "POST",
        headers: { "x-host-key": key },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Ship failed (${res.status})`);
      }
      const outcome: { candidate: number | null; failed: string | null } = {
        candidate: null,
        failed: null,
      };
      await readSse(res, (event) => handleStreamEvent(event, outcome));
      if (outcome.failed) {
        setShipError(outcome.failed);
        setStage(null);
        setActiveBoth(false);
        return;
      }
      if (outcome.candidate != null) {
        await handleCandidate(outcome.candidate);
        return;
      }
      setStage(null);
      setActiveBoth(false);
    } catch (e) {
      setShipError(e instanceof Error ? e.message : "Ship failed");
      setStage(null);
      setActiveBoth(false);
    }
  }, [code, handleCandidate, handleStreamEvent, resetStreamTelemetry, setActiveBoth]);

  const runShipRef = useRef<() => void>(() => {});
  useEffect(() => {
    runShipRef.current = () => {
      void runShip();
    };
  });

  // Auto-ship: while on and nothing is shipping, trigger a ship every 20 s if
  // the queue has a feature with at least 2 votes.
  useEffect(() => {
    if (!hostKey) return;
    const id = window.setInterval(() => {
      const s = stateRef.current;
      if (!s || !s.room.auto_ship || activeRef.current) return;
      if (s.circuit?.open) return;
      if (s.queue.some((f) => f.status === "shipping")) return;
      const top = s.queue
        .filter((f) => f.status === "queued")
        .sort(
          (a, b) =>
            b.votes - a.votes || a.created_at.localeCompare(b.created_at),
        )[0];
      if (!top || top.votes < 2) return;
      runShipRef.current();
    }, 20_000);
    return () => window.clearInterval(id);
  }, [hostKey]);

  // A new version went live: flash the frame, pop the badge, toast the ship.
  useEffect(() => {
    if (!state) return;
    const n = state.live.n;
    const prev = prevLiveNRef.current;
    prevLiveNRef.current = n;
    if (prev == null || n <= prev) return;

    /* eslint-disable react-hooks/set-state-in-effect */
    setFlashId((i) => i + 1);
    setFlashOn(true);
    setViewVersion(null);
    window.setTimeout(() => setFlashOn(false), 1300);

    const version = state.versions.find((v) => v.n === n);
    const feature = state.recent.find(
      (f) => f.version_n === n && f.status === "shipped",
    );
    let seconds: number | null = null;
    if (feature) {
      const start = Date.parse(feature.created_at);
      if (Number.isFinite(start)) {
        seconds = Math.max(0, (Date.now() - start) / 1000);
      }
    } else if (version) {
      seconds = ideaToLiveSeconds(version.feature_created_at, version.created_at);
    }
    if (seconds != null) {
      setShipTotals((prev) => ({ ...prev, [n]: seconds }));
    }
    if (version && feature) {
      setToast({ n, title: feature.title, author: feature.author, seconds });
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [state]);

  // Auto-dismiss the shipped toast.
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 6500);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Keep the code stream pinned to the newest tokens.
  const codeRef = useRef<HTMLPreElement | null>(null);
  useEffect(() => {
    const el = codeRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [codeText]);

  async function toggleAutoShip() {
    const key = hostKeyRef.current;
    if (!key || !state) return;
    const next = !state.room.auto_ship;
    try {
      const res = await fetch(
        `/api/rooms/${encodeURIComponent(code)}/auto-ship`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json", "x-host-key": key },
          body: JSON.stringify({ enabled: next }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not update auto-ship");
      setNotice(next ? "Auto-ship on" : "Auto-ship off");
    } catch (e) {
      setShipError(e instanceof Error ? e.message : "Could not update auto-ship");
    }
  }

  async function rollbackTo(n: number) {
    const key = hostKeyRef.current;
    if (!key) return;
    try {
      const res = await fetch(
        `/api/rooms/${encodeURIComponent(code)}/rollback`,
        {
          method: "POST",
          headers: { "content-type": "application/json", "x-host-key": key },
          body: JSON.stringify({ n }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not roll back");
      setNotice(`Rolled back to v${n}`);
      setShipError(null);
      setViewVersion(null);
    } catch (e) {
      setShipError(e instanceof Error ? e.message : "Could not roll back");
    }
  }

  async function viewVersionN(n: number) {
    if (viewLoading != null) return;
    setViewError(null);
    if (n === state?.live.n && !viewVersion) return;
    setViewLoading(n);
    try {
      const key = hostKeyRef.current;
      const res = await fetch(
        `/api/rooms/${encodeURIComponent(code)}/versions/${n}`,
        { headers: key ? { "x-host-key": key } : undefined, cache: "no-store" },
      );
      const body = (await res.json().catch(() => ({}))) as {
        html?: string;
        error?: string;
      };
      if (!res.ok || typeof body.html !== "string") {
        throw new Error(body.error ?? `Could not load v${n}`);
      }
      setViewVersion({ n, html: body.html });
    } catch (e) {
      setViewError(e instanceof Error ? e.message : `Could not load v${n}`);
    } finally {
      setViewLoading(null);
    }
  }

  if (error && !state) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <div className="max-w-md rounded-2xl border border-alert/30 bg-alert/10 p-6 text-center">
          <p className="font-mono text-xs font-bold uppercase tracking-[0.25em] text-alert">
            Signal lost
          </p>
          <p className="mt-2 text-sm text-ink/70">{error}</p>
        </div>
      </main>
    );
  }
  if (!state) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <p className="font-mono text-xs uppercase tracking-[0.25em] text-ink/55">
          <span className="cool-dot mr-2 inline-block h-1.5 w-1.5 rounded-full bg-cool" />
          Loading room {code}…
        </p>
      </main>
    );
  }

  const queued = state.queue.filter((f) => f.status === "queued");
  const topQueued = queued[0] ?? null;
  const isShipping = state.queue.some((f) => f.status === "shipping");
  const maxVotes = Math.max(1, ...state.queue.map((f) => f.votes));
  const nexusReady = state.nexus_configured;
  const canShip = Boolean(hostKey) && nexusReady && !active && !isShipping && Boolean(topQueued);

  const liveVersion =
    state.versions.find((v) => v.n === state.live.n) ?? null;
  const receiptVersion = liveVersion && liveVersion.n > 0 ? liveVersion : null;
  const receiptTurns = active
    ? turns.map((t) => ({ ...t, id: `stream-${t.kind}` }))
    : pickReceiptTurns(state.turns, receiptVersion);
  const receiptSeconds = active
    ? liveIdeaElapsed || liveShipElapsed
    : receiptVersion
      ? (shipTotals[receiptVersion.n] ??
        ideaToLiveSeconds(receiptVersion.feature_created_at, receiptVersion.created_at))
      : null;
  const receiptShipSeconds = active
    ? liveShipElapsed
    : (receiptVersion?.ship_live_seconds ?? null);

  const viewing = viewVersion;
  const viewedMeta = viewing
    ? state.versions.find((v) => v.n === viewing.n) ?? null
    : null;
  const canRollbackViewing =
    Boolean(hostKey) &&
    viewing != null &&
    viewing.n !== state.live.n &&
    (viewedMeta?.status === "retired" || viewedMeta?.status === "live");

  const stageStep = stepIndex(stage);
  const qrSrc = joinUrl
    ? `/api/qr?text=${encodeURIComponent(joinUrl)}`
    : null;
  const tpsGauge = liveTps != null ? Math.min(100, (liveTps / 220) * 100) : 0;

  return (
    <main className="flex min-h-screen w-full flex-col gap-3 p-3 sm:gap-3.5 sm:p-4 lg:h-screen lg:min-h-0 lg:gap-3 lg:p-4">
      {canary && (
        <Canary
          key={`${canary.n}-${canary.runId}`}
          html={canary.html}
          runId={canary.runId}
          onResult={(errors) => {
            void onCanaryResult(canary.n, errors);
          }}
        />
      )}

      {/* ---- Top bar: title, QR, huge room code, viewers ---- */}
      <header className="panel flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-3 rounded-2xl px-4 py-3 lg:px-5">
        <div className="flex min-w-0 flex-1 basis-full items-center gap-3 lg:basis-auto">
          <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-signal/40 bg-signal/10 text-signal sm:flex">
            <Logo className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-signal">
              <span className="onair-dot h-1.5 w-1.5 rounded-full bg-signal" />
              On air · Crowd Ship Stage
            </p>
            <h1 className="truncate font-display text-2xl leading-tight tracking-[-0.01em] sm:text-3xl">
              {state.room.title}
            </h1>
          </div>
        </div>

        <a
          href={joinUrl ?? `/r/${state.room.code}`}
          target="_blank"
          rel="noreferrer"
          className="group flex shrink-0 items-center gap-3 rounded-xl"
          title="Scan to join on your phone"
        >
          <span className="flex flex-col items-center">
            {qrSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qrSrc}
                alt={`QR code to join room ${state.room.code}`}
                width={64}
                height={64}
                className="h-14 w-14 rounded-lg bg-ink p-1 transition-transform group-hover:scale-[1.03] lg:h-16 lg:w-16"
              />
            ) : (
              <span className="h-14 w-14 animate-pulse rounded-lg bg-ink/10 lg:h-16 lg:w-16" />
            )}
            <span className="mt-1 font-mono text-[9px] font-bold uppercase tracking-[0.2em] text-ink/55 group-hover:text-ink/80">
              Scan to join
            </span>
          </span>
        </a>

        <div className="shrink-0 text-center" aria-label="Room code">
          <p className="font-mono text-4xl font-bold leading-none tracking-[0.12em] text-signal sm:text-5xl lg:text-6xl">
            {state.room.code}
          </p>
          <p className="mt-1.5 hidden font-mono text-[9px] font-bold uppercase tracking-[0.28em] text-ink/50 lg:block">
            Room code · /r/{state.room.code}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2 rounded-xl border border-cool/25 bg-cool/[0.06] px-3.5 py-2">
          <span className="cool-dot h-2 w-2 rounded-full bg-cool" />
          <span className="font-mono text-lg font-bold text-cool lg:text-xl">
            <NumberTicker value={state.viewers} />
          </span>
          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-cool/70">
            watching
          </span>
        </div>
      </header>

      {/* ---- Main split: live app 60% / panels 40% ---- */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 sm:gap-3.5 lg:grid lg:grid-cols-[3fr_2fr]">
        {/* Live app frame */}
        <section className="relative flex min-h-[430px] flex-col overflow-hidden rounded-2xl border border-ink/12 bg-black lg:min-h-0">
          {/* Tally light */}
          <div
            key={flashOn ? `${state.live.n}-pop` : state.live.n}
            className={`absolute right-3 top-3 z-10 flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.16em] shadow-lg shadow-black/50 backdrop-blur ${
              flashOn ? "motion-safe:animate-[live-badge-pop_1s_ease-out]" : ""
            } ${
              viewing
                ? "border-ink/20 bg-black/75 text-ink/60"
                : "border-signal/50 bg-black/75 text-signal"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                viewing ? "bg-ink/35" : "onair-dot bg-signal"
              }`}
            />
            {viewing ? `REPLAY v${viewing.n}` : `LIVE v${state.live.n}`}
          </div>

          {/* Flash overlay when a new version goes live */}
          <AnimatePresence>
            {flashOn && (
              <motion.div
                key={`flash-${flashId}`}
                aria-hidden
                initial={{ opacity: 0.9 }}
                animate={{ opacity: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 1.2, ease: "easeOut" }}
                className="pointer-events-none absolute inset-0 z-20 bg-[radial-gradient(circle_at_50%_50%,rgba(255,91,31,0.35),transparent_70%)]"
              />
            )}
          </AnimatePresence>

          {/* Time Machine viewing banner */}
          {viewing ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cool/20 bg-cool/[0.07] px-4 py-2.5">
              <p className="font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-cool">
                Viewing v{viewing.n}
                {viewedMeta?.feature_title
                  ? ` · ${viewedMeta.feature_title}`
                  : ""}
                {viewedMeta && viewedMeta.status === "failed"
                  ? " · this build failed"
                  : ""}
              </p>
              <div className="flex items-center gap-2">
                {canRollbackViewing && (
                  <button
                    type="button"
                    onClick={() => void rollbackTo(viewing.n)}
                    className="rounded-lg border border-signal/50 bg-signal/15 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-signal transition hover:bg-signal/25"
                  >
                    Roll back to v{viewing.n}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewVersion(null)}
                  className="rounded-lg border border-ink/20 bg-ink/[0.06] px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-ink transition hover:bg-ink/10"
                >
                  Back to live
                </button>
              </div>
            </div>
          ) : null}

          <SandboxFrame
            key={viewing ? `v${viewing.n}` : `live-${state.live.n}`}
            html={viewing ? viewing.html : state.live.html}
            title={`${state.room.title} live app`}
            className="min-h-[430px] w-full flex-1 bg-black lg:min-h-0"
          />

          {viewError && (
            <p className="border-t border-alert/20 bg-alert/10 px-4 py-2 font-mono text-[11px] text-alert">
              {viewError}
            </p>
          )}
          {notice && !viewing && (
            <p className="absolute bottom-3 left-3 z-10 rounded-lg border border-cool/35 bg-black/85 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-cool backdrop-blur">
              {notice}
            </p>
          )}
        </section>

        {/* Right column */}
        <div className="flex min-h-0 flex-col gap-3 sm:gap-3.5 lg:grid lg:grid-rows-[minmax(0,11fr)_minmax(0,9fr)_minmax(0,9fr)]">
          {/* (a) Queue + ship controls */}
          <section className="panel flex min-h-0 flex-col overflow-hidden rounded-2xl">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-ink/10 px-4 py-2.5">
              <h2 className="font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-ink/55">
                Queue
              </h2>
              <span className="rounded-md border border-ink/12 bg-ink/[0.04] px-2 py-0.5 font-mono text-[11px] font-bold text-ink/65">
                {queued.length}
              </span>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5 px-4 py-3">
              <button
                type="button"
                onClick={() => void runShip()}
                disabled={!canShip}
                title={
                  !hostKey
                    ? "Host key not in this browser"
                    : !nexusReady
                      ? "FIREWORKS_API_KEY is not configured"
                      : !topQueued
                        ? "No queued feature"
                        : topQueued
                          ? `Ship "${topQueued.title}"`
                          : ""
                }
                className="group inline-flex items-center gap-2 rounded-xl bg-signal px-5 py-2.5 font-mono text-sm font-bold uppercase tracking-[0.16em] text-black shadow-[0_12px_40px_-12px_rgba(255,91,31,0.8)] transition hover:brightness-110 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-35 disabled:shadow-none"
              >
                <Bolt className="h-4 w-4" />
                {active
                  ? `${STAGE_LABELS[stage ?? ""] ?? "Working"}…`
                  : "Ship"}
              </button>
              <button
                type="button"
                onClick={() => void toggleAutoShip()}
                disabled={!hostKey}
                aria-pressed={state.room.auto_ship}
                className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 font-mono text-[11px] font-bold uppercase tracking-[0.14em] transition disabled:opacity-40 ${
                  state.room.auto_ship
                    ? "border-cool/45 bg-cool/10 text-cool"
                    : "border-ink/15 bg-ink/[0.03] text-ink/60 hover:border-ink/30"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    state.room.auto_ship
                      ? "cool-dot bg-cool"
                      : "bg-ink/30"
                  }`}
                />
                Auto-ship {state.room.auto_ship ? "ON" : "OFF"}
              </button>
              {topQueued && (
                <p className="min-w-0 flex-1 basis-full truncate text-xs text-ink/50 sm:basis-auto">
                  Next up: <span className="text-ink/85">{topQueued.title}</span>{" "}
                  · {topQueued.votes} votes
                </p>
              )}
            </div>

            <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-3">
              {!nexusReady && (
                <div className="mb-3 rounded-xl border border-alert/35 bg-alert/10 px-3 py-2.5 text-xs leading-relaxed text-alert">
                  <strong className="font-bold">
                    FIREWORKS_API_KEY is not configured.
                  </strong>{" "}
                  Add it to the environment (see .env.example) before the demo.
                  Ships will fail without it.
                </div>
              )}
              {state.circuit?.open && (
                <div className="mb-3 rounded-xl border border-alert/40 bg-alert/10 px-3 py-2.5 text-xs leading-relaxed text-alert">
                  <strong className="font-bold">
                    Nexus circuit open. Auto-ship paused.
                  </strong>{" "}
                  {state.circuit.consecutive_failures} consecutive Nexus failures.
                  {state.circuit.open_until
                    ? ` Auto-ship resumes at ${new Date(state.circuit.open_until).toLocaleTimeString()}.`
                    : " Auto-ship resumes after 60 s."}
                </div>
              )}
              {!hostKey && (
                <p className="mb-3 font-mono text-[10px] leading-relaxed text-ink/55">
                  Read-only stage: host key not in this browser. Open the stage
                  right after creating the room to ship.
                </p>
              )}
              {shipError && (
                <div className="mb-3 rounded-xl border border-alert/40 bg-alert/10 px-3 py-2.5 text-xs font-semibold text-alert">
                  <span className="font-bold">Ship failed.</span> {shipError}
                </div>
              )}
              {stage === "canary" && (
                <p className="mb-3 rounded-xl border border-cool/30 bg-cool/[0.07] px-3 py-2.5 font-mono text-[10px] text-cool">
                  Canary: running the candidate in a hidden sandbox for 2.5 s…
                </p>
              )}

              {state.queue.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-ink/15 px-4 py-7 text-center">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full border border-ink/15 text-ink/50">
                    <Logo className="h-4 w-4" />
                  </span>
                  <p className="text-sm font-semibold text-ink/65">
                    No ideas yet
                  </p>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink/55">
                    Scan the QR to suggest the first feature
                  </p>
                </div>
              ) : (
                <motion.ul layout className="flex flex-col gap-2">
                  {state.queue.map((feature) => {
                    const shipping = feature.status === "shipping";
                    const pct = voteBarPct(feature.votes, maxVotes);
                    return (
                      <motion.li
                        key={feature.id}
                        layout
                        transition={{
                          type: "spring",
                          stiffness: 420,
                          damping: 34,
                        }}
                        className={`overflow-hidden rounded-xl border ${
                          shipping
                            ? "border-signal/50 bg-signal/[0.08]"
                            : "border-ink/10 bg-ink/[0.025]"
                        }`}
                      >
                        <div className="flex items-center gap-3 px-3 py-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold leading-snug text-ink">
                              {feature.title}
                            </p>
                            <p className="mt-0.5 truncate font-mono text-[10px] uppercase tracking-wider text-ink/55">
                              {feature.author ?? "Anonymous"}
                              {shipping && (
                                <span className="ml-2 font-bold text-signal">
                                  shipping now…
                                </span>
                              )}
                            </p>
                          </div>
                          <div
                            className={`flex shrink-0 flex-col items-center rounded-lg border px-2.5 py-1 font-mono ${
                              shipping
                                ? "border-signal/40 bg-signal/15 text-signal"
                                : "border-ink/10 bg-ink/[0.04] text-ink"
                            }`}
                          >
                            <span className="text-base font-bold leading-none">
                              <NumberTicker value={feature.votes} />
                            </span>
                            <span className="mt-0.5 text-[8px] uppercase tracking-[0.2em] text-ink/55">
                              votes
                            </span>
                          </div>
                        </div>
                        {/* Animated vote bar */}
                        <div className="h-1.5 w-full bg-ink/[0.06]">
                          <motion.div
                            className={`relative h-full overflow-hidden rounded-r-full bg-signal ${
                              shipping ? "opacity-70" : ""
                            }`}
                            initial={false}
                            animate={{ width: `${pct}%` }}
                            transition={{
                              duration: 0.7,
                              ease: [0.22, 1, 0.36, 1],
                            }}
                          >
                            {shipping && (
                              <span className="bar-sheen absolute inset-y-0 left-0 w-1/3 bg-ink/50 blur-[2px]" />
                            )}
                          </motion.div>
                        </div>
                      </motion.li>
                    );
                  })}
                </motion.ul>
              )}
            </div>
          </section>

          {/* (b) Code stream terminal */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-ink/12 bg-black/55">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-ink/10 bg-ink/[0.03] px-4 py-2.5">
              <div className="flex items-center gap-2.5">
                <span className="flex gap-1">
                  <span className="h-2 w-2 rounded-full bg-ink/20" />
                  <span className="h-2 w-2 rounded-full bg-ink/20" />
                  <span className="h-2 w-2 rounded-full bg-signal/70" />
                </span>
                <h2 className="font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-ink/55">
                  Code stream
                </h2>
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px]">
                <span
                  className={active ? "text-ink/70" : "text-ink/45"}
                >
                  {active ? `~${liveTokens} tok` : "idle"}
                </span>
                <span
                  className={`flex items-center gap-2 rounded-md border px-2 py-0.5 font-bold ${
                    active
                      ? "border-cool/35 bg-cool/10 text-cool"
                      : "border-ink/10 bg-ink/[0.03] text-ink/30"
                  }`}
                >
                  {active ? (
                    <>
                      <span className="relative hidden h-1 w-14 overflow-hidden rounded-full bg-cool/15 sm:block">
                        <span
                          className="absolute inset-y-0 left-0 rounded-full bg-cool transition-[width] duration-300"
                          style={{ width: `${tpsGauge}%` }}
                        />
                      </span>
                      {liveTps != null ? (
                        <NumberTicker
                          value={liveTps}
                          decimals={1}
                          suffix=" tok/s"
                        />
                      ) : (
                        "… tok/s"
                      )}
                    </>
                  ) : (
                    "· tok/s"
                  )}
                </span>
              </div>
            </div>

            {/* Stage stepper */}
            <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto px-4 py-2.5">
              {STEPS.map((label, i) => {
                const done = active ? i < stageStep : i < 4;
                const current = active && i === stageStep;
                return (
                  <div key={label} className="flex items-center gap-1.5">
                    <span
                      className={`whitespace-nowrap rounded-md border px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
                        current
                          ? "border-signal/60 bg-signal/15 text-signal"
                          : done
                            ? "border-cool/25 bg-cool/[0.06] text-cool/80"
                            : "border-ink/10 bg-ink/[0.02] text-ink/45"
                      }`}
                    >
                      {label}
                      {current && stage === "repair" && " · Repair"}
                    </span>
                    {i < STEPS.length - 1 && (
                      <span
                        className={`h-px w-3 shrink-0 ${
                          done ? "bg-cool/35" : "bg-ink/10"
                        }`}
                      />
                    )}
                  </div>
                );
              })}
            </div>

            <pre
              ref={codeRef}
              aria-live="off"
              className="thin-scroll m-0 max-h-64 min-h-0 flex-1 overflow-auto bg-black/50 px-4 py-3 font-mono text-[11px] leading-relaxed text-ink/70 lg:max-h-none"
            >
              {codeText || (
                <span className="text-ink/45">
                  {active
                    ? "Waiting for the first tokens…"
                    : "// The next build streams here, token by token.\n// Press Ship (or let Auto-ship do it) and watch Nexus write the app."}
                </span>
              )}
              {active && codeText && (
                <span className="caret-blink ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 bg-signal" />
              )}
            </pre>
          </section>

          {/* (c) Nexus Receipt — flight recorder */}
          <section className="panel flex min-h-0 flex-col overflow-hidden rounded-2xl">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-ink/10 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-cool" />
                <h2 className="font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-ink/55">
                  Nexus Receipt
                </h2>
                <span className="hidden font-mono text-[9px] uppercase tracking-[0.2em] text-ink/30 sm:inline">
                  · flight recorder
                </span>
              </div>
              {receiptVersion && !active && (
                <span className="max-w-[45%] truncate font-mono text-[10px] font-bold text-ink/50">
                  v{receiptVersion.n}
                  {receiptVersion.feature_title
                    ? ` · ${receiptVersion.feature_title}`
                    : ""}
                </span>
              )}
              {active && (
                <span className="cool-dot font-mono text-[10px] font-bold uppercase tracking-wider text-cool">
                  recording
                </span>
              )}
            </div>

            <div className="thin-scroll min-h-0 max-h-72 flex-1 overflow-y-auto px-4 py-3 lg:max-h-none">
              {receiptTurns.length === 0 && !active ? (
                <div className="flex flex-col items-center gap-1.5 py-6 text-center">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-ink/15 text-ink/50">
                    <Bolt className="h-4 w-4" />
                  </span>
                  <p className="text-sm font-semibold text-ink/65">
                    No receipts yet
                  </p>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink/55">
                    Ship a feature to record every model turn
                  </p>
                </div>
              ) : (
                <>
                  {receiptTurns.length > 0 && (
                    <div className="mb-1.5 grid grid-cols-[auto_1fr_auto] gap-x-2 border-b border-ink/[0.07] pb-1.5 font-mono text-[8px] uppercase tracking-[0.2em] text-ink/45">
                      <span>Turn</span>
                      <span>Model</span>
                      <span className="text-right">Lat · tok · tok/s</span>
                    </div>
                  )}
                  <ul className="flex flex-col gap-1.5">
                    {receiptTurns.map((turn, i) => (
                      <motion.li
                        key={turn.id ?? `${turn.kind}-${i}`}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="grid grid-cols-[auto_1fr] items-center gap-x-2.5 gap-y-1 rounded-lg border border-ink/[0.08] bg-black/25 px-2.5 py-2 font-mono text-[10px] sm:grid-cols-[auto_1fr_auto]"
                      >
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                            TURN_KIND_STYLES[turn.kind] ??
                            "border-ink/15 bg-ink/[0.04] text-ink/60"
                          }`}
                        >
                          {turn.kind}
                        </span>
                        <span className="min-w-0 truncate rounded-full border border-cool/25 bg-cool/[0.06] px-2 py-0.5 text-[9px] text-cool">
                          {turn.model ?? "·"}
                        </span>
                        <span className="col-span-2 flex items-center gap-2.5 tabular-nums text-ink/50 sm:col-span-1 sm:justify-end">
                          <span>{formatLatency(turn.latency_ms)}</span>
                          {turn.output_tokens != null && (
                            <span>{turn.output_tokens} tok</span>
                          )}
                          <span className="font-bold text-ink/85">
                            {formatTps(turn.tps)} tok/s
                          </span>
                        </span>
                      </motion.li>
                    ))}
                    {active && turns.length === 0 && (
                      <li className="rounded-lg border border-ink/[0.08] bg-black/25 px-3 py-2 font-mono text-[10px] text-ink/50">
                        Nexus is planning the change…
                      </li>
                    )}
                  </ul>
                  <div className="mt-3 flex items-end justify-between gap-3 border-t border-ink/10 pt-2.5">
                    <div className="flex flex-col gap-0.5">
                      <span className="font-mono text-[9px] font-bold uppercase tracking-[0.25em] text-ink/55">
                        Idea → live
                      </span>
                      <span className="font-mono text-sm font-bold tabular-nums text-ink/60">
                        {active
                          ? `${(liveIdeaElapsed || liveShipElapsed).toFixed(1)}s…`
                          : formatDuration(receiptSeconds)}
                      </span>
                    </div>
                    <div className="flex flex-col items-end gap-0.5">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.25em] text-cool">
                        Ship → live
                      </span>
                      <span
                        className={`font-mono text-2xl font-bold leading-none tabular-nums ${
                          active ? "text-signal" : "text-cool"
                        }`}
                      >
                        {active
                          ? `${liveShipElapsed.toFixed(1)}s…`
                          : formatDuration(receiptShipSeconds)}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* ---- Time Machine: film strip of version chips ---- */}
      <footer className="panel shrink-0 rounded-2xl px-4 py-2.5">
        <div className="flex items-center gap-3">
          <span className="shrink-0 font-mono text-[9px] font-bold uppercase tracking-[0.25em] text-ink/55">
            Time machine
          </span>
          <div className="film-strip thin-scroll flex min-w-0 flex-1 items-center gap-2 overflow-x-auto rounded-lg border border-ink/10 bg-black/25 px-3 py-2.5">
            {state.versions.map((v) => {
              const isViewing = viewing?.n === v.n;
              const isLive = v.n === state.live.n && !viewing;
              return (
                <button
                  key={v.n}
                  type="button"
                  onClick={() => {
                    if (isLive || isViewing) return;
                    if (v.n === state.live.n) {
                      setViewVersion(null);
                      return;
                    }
                    void viewVersionN(v.n);
                  }}
                  title={
                    v.feature_title
                      ? `v${v.n} · ${v.feature_title} (${v.status})`
                      : `v${v.n} · seed (${v.status})`
                  }
                  className={`shrink-0 whitespace-nowrap rounded-md border px-3 py-1.5 font-mono text-[11px] font-bold transition ${
                    isViewing
                      ? "border-cool/70 bg-cool/15 text-cool ring-2 ring-cool/25"
                      : isLive
                        ? VERSION_CHIP_STYLES.live
                        : (VERSION_CHIP_STYLES[v.status] ??
                          VERSION_CHIP_STYLES.retired)
                  } ${!isViewing && !isLive ? "hover:border-ink/40 hover:text-ink" : ""}`}
                >
                  v{v.n}
                  <span className="ml-1.5 text-[8px] font-semibold uppercase tracking-[0.16em] opacity-65">
                    {viewLoading === v.n
                      ? "loading…"
                      : isLive
                        ? "live"
                        : v.status}
                  </span>
                </button>
              );
            })}
          </div>
          {viewing && (
            <span className="shrink-0 font-mono text-[9px] font-bold uppercase tracking-wider text-cool/80">
              history
            </span>
          )}
        </div>
      </footer>

      {/* ---- "Shipped" toast ---- */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={`toast-${toast.n}`}
            role="status"
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 380, damping: 28 }}
            className="fixed bottom-6 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 overflow-hidden rounded-2xl border border-signal/50 bg-[#0d0c0c]/95 px-5 py-4 text-center shadow-[0_30px_80px_-20px_rgba(255,91,31,0.5)] backdrop-blur"
          >
            <span className="absolute inset-x-0 top-0 h-0.5 bg-signal" />
            <p className="flex items-center justify-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.25em] text-signal">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-signal text-black">
                <Check className="h-3 w-3" />
              </span>
              Shipped · v{toast.n} is live
            </p>
            <p className="mt-1.5 truncate font-display text-xl tracking-tight text-ink">
              {toast.title}
            </p>
            <p className="mt-1 font-mono text-[10px] uppercase tracking-wider text-ink/55">
              by {toast.author ?? "Anonymous"} · idea to live{" "}
              <span className="text-cool">{formatDuration(toast.seconds)}</span>
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
