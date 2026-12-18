"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import Canary from "@/components/Canary";
import SandboxFrame from "@/components/SandboxFrame";
import { useRoomState } from "@/components/useRoomState";

type StreamTurn = {
  kind: string;
  model: string;
  latency_ms: number;
  tps: number;
};

type StreamEvent =
  | { type: "stage"; stage: "plan" | "build" | "check" | "repair" }
  | { type: "token"; text: string }
  | ({ type: "turn" } & StreamTurn)
  | { type: "candidate"; n: number }
  | { type: "failed"; reason: string };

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

  useEffect(() => {
    const key = readHostKey(code);
    hostKeyRef.current = key;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHostKey(key);
  }, [code]);

  // Latest state and functions for timers/callbacks without restarting them.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });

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
        await readSse(res, (event) => {
          switch (event.type) {
            case "stage":
              setStage(event.stage);
              break;
            case "token":
              setCodeText((prev) => (prev + event.text).slice(-60_000));
              break;
            case "turn":
              setTurns((prev) => [
                ...prev,
                {
                  kind: event.kind,
                  model: event.model,
                  latency_ms: event.latency_ms,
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
        });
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
    [code, handleCandidate, setActiveBoth],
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
      await readSse(res, (event) => {
        switch (event.type) {
          case "stage":
            setStage(event.stage);
            break;
          case "token":
            setCodeText((prev) => (prev + event.text).slice(-60_000));
            break;
          case "turn":
            setTurns((prev) => [
              ...prev,
              {
                kind: event.kind,
                model: event.model,
                latency_ms: event.latency_ms,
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
      });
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
  }, [code, handleCandidate, setActiveBoth]);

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
    } catch (e) {
      setShipError(e instanceof Error ? e.message : "Could not roll back");
    }
  }

  if (error && !state) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <p className="text-red-300">{error}</p>
      </main>
    );
  }
  if (!state) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <p className="text-white/50">Loading room {code}…</p>
      </main>
    );
  }

  const queued = state.queue.filter((f) => f.status === "queued");
  const topQueued = queued[0] ?? null;
  const isShipping = state.queue.some((f) => f.status === "shipping");

  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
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

      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{state.room.title}</h1>
          <p className="text-sm text-white/50">
            Stage · live version v{state.live.n}
            {stage ? ` · ${STAGE_LABELS[stage] ?? stage}…` : ""}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-mono text-lg tracking-[0.25em]">
            {state.room.code}
          </span>
          <Link
            href={`/r/${state.room.code}`}
            className="text-sm text-white/60 underline-offset-4 hover:text-white hover:underline"
          >
            Viewer page
          </Link>
        </div>
      </header>

      <SandboxFrame
        html={state.live.html}
        title={`${state.room.title} live app`}
        className="min-h-[60vh] w-full flex-1 rounded-2xl border border-white/10 bg-black"
      />

      <section className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        {!hostKey && (
          <p className="text-sm text-amber-300">
            Host key not found in this browser. Open the stage from the host
            flow to ship, promote or roll back.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void runShip()}
            disabled={!hostKey || active || isShipping || !topQueued}
            className="rounded-xl bg-gradient-to-r from-amber-300 to-orange-400 px-5 py-2.5 font-bold text-slate-950 transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {active ? `${STAGE_LABELS[stage ?? ""] ?? "Working"}…` : "Ship top feature"}
          </button>
          <button
            type="button"
            onClick={() => void toggleAutoShip()}
            disabled={!hostKey}
            aria-pressed={state.room.auto_ship}
            className={`rounded-xl border px-4 py-2.5 text-sm font-semibold transition disabled:opacity-40 ${
              state.room.auto_ship
                ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
                : "border-white/15 bg-white/5 text-white/70"
            }`}
          >
            Auto-ship: {state.room.auto_ship ? "ON" : "OFF"}
          </button>
          <span className="text-sm text-white/50">
            {topQueued
              ? `Top queued: ${topQueued.title} (${topQueued.votes} votes)`
              : "No queued features"}
          </span>
        </div>

        {stage === "canary" && canary && (
          <p className="text-sm text-amber-300">
            Canary: running v{canary.n} in a hidden sandbox for 2.5 s…
          </p>
        )}
        {shipError && <p className="text-sm text-red-300">{shipError}</p>}
        {notice && <p className="text-sm text-emerald-300">{notice}</p>}

        {turns.length > 0 && (
          <ul className="flex flex-wrap gap-2 text-xs text-white/60">
            {turns.map((turn, i) => (
              <li
                key={`${turn.kind}-${i}`}
                className="rounded-lg border border-white/10 bg-black/20 px-2 py-1"
              >
                {turn.kind} · {turn.model} · {turn.latency_ms} ms ·{" "}
                {turn.tps} tok/s
              </li>
            ))}
          </ul>
        )}

        {codeText && (
          <pre className="max-h-56 overflow-auto rounded-xl border border-white/10 bg-black/40 p-3 font-mono text-xs text-white/70">
            {codeText}
          </pre>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-white/40">
            Time Machine
          </span>
          {state.versions.map((v) => {
            const canRollback =
              hostKey &&
              v.n !== state.live.n &&
              (v.status === "retired" || v.status === "live");
            return (
              <button
                key={v.n}
                type="button"
                onClick={() => canRollback && void rollbackTo(v.n)}
                disabled={!canRollback}
                title={
                  v.feature_title
                    ? `v${v.n} · ${v.feature_title} (${v.status})`
                    : `v${v.n} (${v.status})`
                }
                className={`rounded-lg border px-2 py-1 font-mono text-xs transition ${
                  v.n === state.live.n
                    ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
                    : v.status === "candidate"
                      ? "border-amber-400/40 bg-amber-500/10 text-amber-300"
                      : v.status === "failed"
                        ? "border-red-400/30 bg-red-500/10 text-red-300"
                        : canRollback
                          ? "border-white/15 bg-white/5 text-white/70 hover:border-white/40"
                          : "border-white/10 bg-white/5 text-white/40"
                }`}
              >
                v{v.n} {v.status}
              </button>
            );
          })}
        </div>
      </section>
    </main>
  );
}
