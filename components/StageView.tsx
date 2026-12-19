"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Canary from "@/components/Canary";
import SandboxFrame from "@/components/SandboxFrame";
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
  gate: "bg-sky-500/15 text-sky-300 border-sky-400/30",
  plan: "bg-violet-500/15 text-violet-300 border-violet-400/30",
  build: "bg-amber-500/15 text-amber-300 border-amber-400/30",
  repair: "bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-400/30",
};

const VERSION_CHIP_STYLES: Record<string, string> = {
  live: "border-emerald-400/50 bg-emerald-500/15 text-emerald-300",
  candidate: "border-amber-400/40 bg-amber-500/10 text-amber-300",
  failed: "border-red-400/30 bg-red-500/10 text-red-300",
  retired: "border-white/15 bg-white/5 text-white/60",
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
  const [liveElapsed, setLiveElapsed] = useState(0);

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
    setLiveElapsed(0);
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
        setLiveElapsed((Date.now() - shippingIdeaStartRef.current) / 1000);
      } else if (shipStartRef.current) {
        setLiveElapsed((performance.now() - shipStartRef.current) / 1000);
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
        <div className="max-w-md rounded-2xl border border-red-400/30 bg-red-500/10 p-6 text-center">
          <p className="text-lg font-bold text-red-300">Room not loaded</p>
          <p className="mt-1 text-sm text-red-200/70">{error}</p>
        </div>
      </main>
    );
  }
  if (!state) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <p className="animate-live-dot text-white/50">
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
    ? liveElapsed
    : receiptVersion
      ? (shipTotals[receiptVersion.n] ??
        ideaToLiveSeconds(receiptVersion.feature_created_at, receiptVersion.created_at))
      : null;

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

  return (
    <main className="flex min-h-screen w-full flex-col gap-3 p-3 sm:gap-4 sm:p-4 lg:h-screen lg:min-h-0 lg:gap-4 lg:p-5">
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

      {/* ---- Top bar: title, QR, room code, viewer count ---- */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 lg:px-6">
        <div className="min-w-0 flex-1 basis-full lg:basis-auto">
          <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-amber-300/80">
            Crowd Ship · Stage
          </p>
          <h1 className="truncate text-xl font-extrabold tracking-tight sm:text-2xl lg:text-3xl">
            {state.room.title}
          </h1>
        </div>

        <a
          href={joinUrl ?? `/r/${state.room.code}`}
          target="_blank"
          rel="noreferrer"
          className="group flex shrink-0 items-center gap-3"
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
                className="h-14 w-14 rounded-lg bg-white p-1 lg:h-16 lg:w-16"
              />
            ) : (
              <span className="h-14 w-14 animate-live-dot rounded-lg bg-white/10 lg:h-16 lg:w-16" />
            )}
            <span className="mt-1 text-[10px] font-semibold uppercase tracking-widest text-white/40 group-hover:text-white/70">
              Scan to join
            </span>
          </span>
        </a>

        <div className="shrink-0 text-center" aria-label="Room code">
          <p className="bg-gradient-to-r from-amber-300 via-orange-400 to-fuchsia-400 bg-clip-text font-mono text-4xl font-black tracking-[0.12em] text-transparent sm:text-5xl lg:text-6xl">
            {state.room.code}
          </p>
          <p className="mt-0.5 hidden text-[10px] font-semibold uppercase tracking-[0.3em] text-white/35 lg:block">
            join at /r/{state.room.code}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3.5 py-2">
          <span className="animate-live-dot h-2.5 w-2.5 rounded-full bg-emerald-400" />
          <span className="font-mono text-lg font-bold tabular-nums text-emerald-300 lg:text-xl">
            {state.viewers}
          </span>
          <span className="text-xs font-semibold uppercase tracking-wider text-emerald-300/70">
            watching
          </span>
        </div>
      </header>

      {/* ---- Main split: live app 60% / panels 40% ---- */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 sm:gap-4 lg:grid lg:grid-cols-[3fr_2fr]">
        {/* Live app frame */}
        <section className="relative flex min-h-[430px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-white/[0.05] to-transparent lg:min-h-0">
          {/* "v12 live" badge */}
          <div
            key={flashOn ? `${state.live.n}-pop` : state.live.n}
            className={`absolute right-3 top-3 z-10 flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-extrabold shadow-lg shadow-black/50 backdrop-blur ${
              flashOn ? "animate-badge-pop" : ""
            } ${
              viewing
                ? "border-white/15 bg-black/70 text-white/50"
                : "border-emerald-400/40 bg-emerald-950/80 text-emerald-300"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                viewing ? "bg-white/30" : "animate-live-dot bg-emerald-400"
              }`}
            />
            v{viewing ? viewing.n : state.live.n}{" "}
            {viewing ? "history" : "live"}
          </div>

          {/* Flash overlay when a new version goes live */}
          {flashOn && (
            <div
              key={`flash-${flashId}`}
              aria-hidden
              className="animate-live-flash pointer-events-none absolute inset-0 z-20 rounded-2xl bg-gradient-to-t from-emerald-400/25 via-transparent to-amber-300/20"
            />
          )}

          {/* Time Machine viewing banner */}
          {viewing ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-400/20 bg-amber-500/10 px-4 py-2.5">
              <p className="text-sm font-semibold text-amber-200">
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
                    className="rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-amber-200 transition hover:bg-amber-500/30"
                  >
                    Roll back to v{viewing.n}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewVersion(null)}
                  className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-white/20"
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
            <p className="border-t border-red-400/20 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-300">
              {viewError}
            </p>
          )}
          {notice && !viewing && (
            <p className="absolute bottom-3 left-3 z-10 rounded-full border border-emerald-400/30 bg-emerald-950/85 px-3 py-1.5 text-xs font-bold text-emerald-300 backdrop-blur">
              {notice}
            </p>
          )}
        </section>

        {/* Right column */}
        <div className="flex min-h-0 flex-col gap-3 sm:gap-4 lg:grid lg:grid-rows-[minmax(0,11fr)_minmax(0,9fr)_minmax(0,9fr)]">
          {/* (a) Queue + ship controls */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5">
              <h2 className="text-xs font-bold uppercase tracking-[0.25em] text-white/50">
                Queue
              </h2>
              <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-xs font-bold text-white/60">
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
                className="rounded-xl bg-gradient-to-r from-amber-300 to-orange-400 px-5 py-2.5 text-base font-extrabold text-slate-950 shadow-lg shadow-orange-500/20 transition hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
              >
                {active
                  ? `${STAGE_LABELS[stage ?? ""] ?? "Working"}…`
                  : "Ship ⚡"}
              </button>
              <button
                type="button"
                onClick={() => void toggleAutoShip()}
                disabled={!hostKey}
                aria-pressed={state.room.auto_ship}
                className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-bold transition disabled:opacity-40 ${
                  state.room.auto_ship
                    ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
                    : "border-white/15 bg-white/5 text-white/70"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    state.room.auto_ship
                      ? "animate-live-dot bg-emerald-400"
                      : "bg-white/30"
                  }`}
                />
                Auto-ship {state.room.auto_ship ? "ON" : "OFF"}
              </button>
              {topQueued && (
                <p className="min-w-0 flex-1 basis-full truncate text-xs text-white/45 sm:basis-auto">
                  Next up: <span className="text-white/80">{topQueued.title}</span>{" "}
                  · {topQueued.votes} votes
                </p>
              )}
            </div>

            <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-3">
              {!nexusReady && (
                <div className="mb-3 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2.5 text-xs leading-relaxed text-red-200">
                  <strong className="font-bold text-red-300">
                    FIREWORKS_API_KEY is not configured.
                  </strong>{" "}
                  Add it to the environment (see .env.example) before the demo —
                  ships will fail without it.
                </div>
              )}
              {!hostKey && (
                <p className="mb-3 text-xs text-amber-300/80">
                  Read-only stage: host key not in this browser. Open the stage
                  right after creating the room to ship.
                </p>
              )}
              {shipError && (
                <div className="mb-3 rounded-xl border border-red-400/40 bg-red-500/15 px-3 py-2.5 text-xs font-semibold text-red-200">
                  <span className="font-bold">Ship failed.</span> {shipError}
                </div>
              )}
              {stage === "canary" && (
                <p className="mb-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2.5 text-xs font-semibold text-amber-200">
                  Canary: running the candidate in a hidden sandbox for 2.5 s…
                </p>
              )}

              {state.queue.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-white/15 px-4 py-7 text-center">
                  <span className="text-2xl">📱</span>
                  <p className="text-sm font-semibold text-white/60">
                    No ideas yet
                  </p>
                  <p className="text-xs text-white/40">
                    Scan the QR to suggest the first feature
                  </p>
                </div>
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {state.queue.map((feature) => {
                    const shipping = feature.status === "shipping";
                    const pct = voteBarPct(feature.votes, maxVotes);
                    return (
                      <li
                        key={feature.id}
                        className={`overflow-hidden rounded-xl border ${
                          shipping
                            ? "border-amber-400/50 bg-amber-500/10"
                            : "border-white/10 bg-white/[0.03]"
                        }`}
                      >
                        <div className="flex items-center gap-3 px-3 py-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold leading-snug">
                              {feature.title}
                            </p>
                            <p className="mt-0.5 truncate text-xs text-white/40">
                              {feature.author ?? "Anonymous"}
                              {shipping && (
                                <span className="ml-2 font-bold text-amber-300">
                                  shipping now…
                                </span>
                              )}
                            </p>
                          </div>
                          <div
                            className={`flex shrink-0 flex-col items-center rounded-lg px-2.5 py-1 font-mono ${
                              shipping
                                ? "bg-amber-400/15 text-amber-300"
                                : "bg-white/5 text-white"
                            }`}
                          >
                            <span className="text-base font-black leading-none tabular-nums">
                              {feature.votes}
                            </span>
                            <span className="text-[9px] uppercase tracking-widest text-white/40">
                              votes
                            </span>
                          </div>
                        </div>
                        {/* Animated vote bar */}
                        <div className="h-1.5 w-full bg-white/5">
                          <div
                            className={`relative h-full overflow-hidden rounded-r-full bg-gradient-to-r from-amber-300 to-orange-400 transition-[width] duration-700 ease-out ${
                              shipping ? "opacity-60" : ""
                            }`}
                            style={{ width: `${pct}%` }}
                          >
                            {shipping && (
                              <span className="animate-bar-sheen absolute inset-y-0 left-0 w-1/3 bg-white/40 blur-[2px]" />
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          {/* (b) Code stream */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-black/40">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-white/10 bg-white/[0.03] px-4 py-2.5">
              <h2 className="text-xs font-bold uppercase tracking-[0.25em] text-white/50">
                Code stream
              </h2>
              <div className="flex items-center gap-3 font-mono text-xs">
                <span
                  className={`tabular-nums ${
                    active ? "text-amber-300" : "text-white/35"
                  }`}
                >
                  {active ? `~${liveTokens} tok` : "idle"}
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 font-bold tabular-nums ${
                    active
                      ? "bg-amber-400/15 text-amber-300"
                      : "bg-white/5 text-white/30"
                  }`}
                >
                  {active ? (liveTps != null ? `${liveTps.toFixed(1)} tok/s` : "… tok/s") : "— tok/s"}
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
                      className={`whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                        current
                          ? "border-amber-300/60 bg-amber-400/20 text-amber-200 shadow shadow-amber-500/20"
                          : done
                            ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-300/80"
                            : "border-white/10 bg-white/[0.03] text-white/35"
                      }`}
                    >
                      {label}
                      {current && stage === "repair" && " · Repair"}
                    </span>
                    {i < STEPS.length - 1 && (
                      <span
                        className={`h-px w-3 shrink-0 ${
                          done ? "bg-emerald-400/40" : "bg-white/10"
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
              className="thin-scroll m-0 max-h-64 min-h-0 flex-1 overflow-auto bg-black/60 px-4 py-3 font-mono text-[11px] leading-relaxed text-emerald-200/80 lg:max-h-none lg:text-xs"
            >
              {codeText || (
                <span className="text-white/30">
                  {active
                    ? "Waiting for the first tokens…"
                    : "// The next build streams here, token by token.\n// Press Ship (or let Auto-ship do it) and watch Nexus write the app."}
                </span>
              )}
              {active && codeText && (
                <span className="animate-caret text-amber-300">▍</span>
              )}
            </pre>
          </section>

          {/* (c) Nexus Receipt */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5">
              <h2 className="text-xs font-bold uppercase tracking-[0.25em] text-white/50">
                Nexus Receipt
              </h2>
              {receiptVersion && !active && (
                <span className="font-mono text-xs font-bold text-white/40">
                  v{receiptVersion.n}
                  {receiptVersion.feature_title
                    ? ` · ${receiptVersion.feature_title}`
                    : ""}
                </span>
              )}
              {active && (
                <span className="animate-live-dot font-mono text-xs font-bold text-amber-300">
                  shipping now
                </span>
              )}
            </div>

            <div className="thin-scroll min-h-0 max-h-72 flex-1 overflow-y-auto px-4 py-3 lg:max-h-none">
              {receiptTurns.length === 0 && !active ? (
                <div className="flex flex-col items-center gap-1.5 py-6 text-center">
                  <span className="text-xl">🧾</span>
                  <p className="text-sm font-semibold text-white/60">
                    No receipts yet
                  </p>
                  <p className="text-xs text-white/40">
                    Ship a feature to see every model turn behind it.
                  </p>
                </div>
              ) : (
                <>
                  <ul className="flex flex-col gap-1.5">
                    {receiptTurns.map((turn, i) => (
                      <li
                        key={turn.id ?? `${turn.kind}-${i}`}
                        className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs"
                      >
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                            TURN_KIND_STYLES[turn.kind] ??
                            "border-white/15 bg-white/5 text-white/60"
                          }`}
                        >
                          {turn.kind}
                        </span>
                        <span className="rounded-full border border-violet-400/30 bg-violet-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-violet-200">
                          {turn.model ?? "—"}
                        </span>
                        <span className="ml-auto flex items-center gap-2.5 font-mono tabular-nums text-white/50">
                          <span>{formatLatency(turn.latency_ms)}</span>
                          {turn.output_tokens != null && (
                            <span>{turn.output_tokens} tok</span>
                          )}
                          <span className="font-bold text-white/75">
                            {formatTps(turn.tps)} tok/s
                          </span>
                        </span>
                      </li>
                    ))}
                    {active && turns.length === 0 && (
                      <li className="rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-white/50">
                        Nexus is planning the change…
                      </li>
                    )}
                  </ul>
                  <div className="mt-3 flex items-baseline justify-between border-t border-white/10 pt-2.5">
                    <span className="text-[10px] font-bold uppercase tracking-[0.25em] text-white/40">
                      Idea → live
                    </span>
                    <span
                      className={`font-mono text-xl font-black tabular-nums ${
                        active ? "text-amber-300" : "text-emerald-300"
                      }`}
                    >
                      {active ? `${liveElapsed.toFixed(1)}s…` : formatDuration(receiptSeconds)}
                    </span>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* ---- Time Machine ---- */}
      <footer className="shrink-0 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-2.5">
        <div className="flex items-center gap-3">
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-[0.25em] text-white/40">
            Time Machine
          </span>
          <div className="thin-scroll flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pb-0.5">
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
                  className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 font-mono text-xs font-bold transition ${
                    isViewing
                      ? "border-amber-300/70 bg-amber-400/20 text-amber-200 ring-2 ring-amber-300/30"
                      : isLive
                        ? VERSION_CHIP_STYLES.live
                        : (VERSION_CHIP_STYLES[v.status] ??
                          VERSION_CHIP_STYLES.retired)
                  } ${!isViewing && !isLive ? "hover:border-white/40 hover:text-white" : ""}`}
                >
                  v{v.n}
                  <span className="ml-1.5 font-sans text-[9px] font-semibold uppercase tracking-wider opacity-60">
                    {viewLoading === v.n ? "loading…" : isLive ? "live" : v.status}
                  </span>
                </button>
              );
            })}
          </div>
          {viewing && (
            <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-amber-300/80">
              history view
            </span>
          )}
        </div>
      </footer>

      {/* ---- "Shipped" toast ---- */}
      {toast && (
        <div
          role="status"
          className="animate-toast-in fixed bottom-6 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-2xl border border-emerald-400/50 bg-emerald-950/95 px-5 py-4 text-center shadow-2xl shadow-emerald-500/20 backdrop-blur"
        >
          <p className="text-sm font-black uppercase tracking-[0.2em] text-emerald-300">
            🎉 v{toast.n} is live
          </p>
          <p className="mt-1 truncate text-base font-bold text-white">
            {toast.title}
          </p>
          <p className="mt-0.5 text-xs font-semibold text-emerald-200/80">
            by {toast.author ?? "Anonymous"} · idea to live{" "}
            <span className="font-mono text-emerald-300">
              {formatDuration(toast.seconds)}
            </span>
          </p>
        </div>
      )}
    </main>
  );
}
