"use client";

import { useCallback, useEffect, useState } from "react";
import SandboxFrame from "@/components/SandboxFrame";
import { useRoomState, type RoomState } from "@/components/useRoomState";

const MAX_CHARS = 140;

type QueueFeature = RoomState["queue"][number];

// --- localStorage helpers (safe in private mode) ---------------------------

function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode); keep working in memory.
  }
}

function randomId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
      return crypto.randomUUID();
    }
  } catch {
    // fall through
  }
  return `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getOrCreateVoterId(): string {
  const existing = readLocal("crowdship:voter");
  if (existing) return existing;
  const id = randomId();
  writeLocal("crowdship:voter", id);
  return id;
}

function readIdSet(key: string): Set<string> {
  try {
    const raw = readLocal(key);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === "string"));
  } catch {
    return new Set();
  }
}

function writeIdSet(key: string, ids: Set<string>): void {
  writeLocal(key, JSON.stringify([...ids]));
}

// --- status chips ----------------------------------------------------------

const CHIP_STYLES: Record<string, string> = {
  pending: "bg-sky-500/15 text-sky-300 border-sky-400/30",
  queued: "bg-white/10 text-white/70 border-white/15",
  shipping: "bg-amber-500/15 text-amber-300 border-amber-400/30",
  shipped: "bg-emerald-500/15 text-emerald-300 border-emerald-400/30",
  failed: "bg-red-500/15 text-red-300 border-red-400/30",
  rejected: "bg-white/5 text-white/45 border-white/10",
};

const CHIP_LABELS: Record<string, string> = {
  pending: "in review",
  queued: "queued",
  shipping: "shipping…",
  shipped: "shipped",
  failed: "failed",
  rejected: "rejected",
};

function StatusChip({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
        CHIP_STYLES[status] ?? CHIP_STYLES.queued
      }`}
    >
      {CHIP_LABELS[status] ?? status}
    </span>
  );
}

// --- component -------------------------------------------------------------

type Notice = { kind: "ok" | "error" | "info"; text: string };

export default function ViewerView({ code }: { code: string }) {
  const { state, error } = useRoomState(code);

  const [device, setDevice] = useState<{
    voterId: string | null;
    name: string;
    voted: Set<string>;
    mine: Set<string>;
  }>({
    voterId: null,
    name: "",
    voted: new Set(),
    mine: new Set(),
  });
  const { voterId, name, voted, mine } = device;
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [votingIds, setVotingIds] = useState<Set<string>>(new Set());

  const votedKey = `crowdship:voted:${code}`;
  const mineKey = `crowdship:mine:${code}`;

  // Load device identity, saved name and vote history on mount. localStorage
  // is an external store and cannot be read during SSR, so this happens in
  // an effect to avoid a hydration mismatch.
  useEffect(() => {
    const id = getOrCreateVoterId();
    const savedName = readLocal("crowdship:name") ?? "";
    const savedVoted = readIdSet(votedKey);
    const savedMine = readIdSet(mineKey);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDevice({ voterId: id, name: savedName, voted: savedVoted, mine: savedMine });
  }, [votedKey, mineKey]);

  // "Your idea shipped" toast: the newest shipped feature this device
  // suggested or voted on, dismissed automatically after a few seconds.
  const [dismissedToastId, setDismissedToastId] = useState<string | null>(null);
  const latestMineShipped = state?.recent.find(
    (f) => f.status === "shipped" && (mine.has(f.id) || voted.has(f.id)),
  );
  useEffect(() => {
    if (!latestMineShipped) return;
    const id = setTimeout(
      () => setDismissedToastId(latestMineShipped.id),
      6000,
    );
    return () => clearTimeout(id);
  }, [latestMineShipped]);
  const toast =
    latestMineShipped && latestMineShipped.id !== dismissedToastId
      ? `Your idea shipped: ${latestMineShipped.title}`
      : null;

  const onNameChange = (value: string) => {
    setDevice((d) => ({ ...d, name: value }));
    writeLocal("crowdship:name", value);
  };

  const submit = useCallback(async () => {
    if (!voterId || submitting) return;
    const cleaned = text.trim();
    if (!cleaned) {
      setNotice({ kind: "error", text: "Write an idea first." });
      return;
    }
    if (cleaned.length > MAX_CHARS) {
      setNotice({ kind: "error", text: `Keep it under ${MAX_CHARS} characters.` });
      return;
    }
    setSubmitting(true);
    setNotice({ kind: "info", text: "Checking your idea…" });
    try {
      const res = await fetch(
        `/api/rooms/${encodeURIComponent(code)}/features`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: cleaned, author: name, voterId }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          kind: "error",
          text: body.error ?? `Could not submit (${res.status})`,
        });
        return;
      }
      const feature = body.feature as QueueFeature | undefined;
      if (feature) {
        const nextMine = new Set(mine);
        nextMine.add(feature.id);
        setDevice((d) => ({ ...d, mine: nextMine }));
        writeIdSet(mineKey, nextMine);

        if (feature.status === "queued") {
          setNotice({ kind: "ok", text: "Queued! Now get votes." });
          setText("");
        } else if (feature.status === "rejected") {
          setNotice({
            kind: "error",
            text: `Not accepted: ${feature.reason ?? "rejected"}`,
          });
          setText("");
        } else if (feature.status === "merged") {
          setNotice({ kind: "ok", text: "Merged into an existing idea." });
          setText("");
        } else {
          setNotice({ kind: "info", text: "Held for review by the host." });
          setText("");
        }
      }
    } catch {
      setNotice({ kind: "error", text: "Connection lost — try again." });
    } finally {
      setSubmitting(false);
    }
  }, [code, mine, mineKey, name, submitting, text, voterId]);

  const upvote = useCallback(
    async (feature: QueueFeature) => {
      if (!voterId || voted.has(feature.id) || votingIds.has(feature.id)) return;

      // Optimistic: mark as voted so the button disables immediately.
      const nextVoted = new Set(voted);
      nextVoted.add(feature.id);
      setDevice((d) => ({ ...d, voted: nextVoted }));
      writeIdSet(votedKey, nextVoted);
      setVotingIds((prev) => new Set(prev).add(feature.id));

      try {
        const res = await fetch(
          `/api/rooms/${encodeURIComponent(code)}/features/${feature.id}/vote`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ voterId }),
          },
        );
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          // Roll back unless the server says voting is closed (keep disabled).
          if (res.status !== 409) {
            const reverted = new Set(nextVoted);
            reverted.delete(feature.id);
            setDevice((d) => ({ ...d, voted: reverted }));
            writeIdSet(votedKey, reverted);
          }
          setNotice({
            kind: "error",
            text: body.error ?? "Could not vote",
          });
        }
      } catch {
        const reverted = new Set(nextVoted);
        reverted.delete(feature.id);
        setDevice((d) => ({ ...d, voted: reverted }));
        writeIdSet(votedKey, reverted);
        setNotice({ kind: "error", text: "Connection lost — vote not counted." });
      } finally {
        setVotingIds((prev) => {
          const next = new Set(prev);
          next.delete(feature.id);
          return next;
        });
      }
    },
    [code, voted, voterId, votedKey, votingIds],
  );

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
        <p className="text-white/50">Joining room {code}…</p>
      </main>
    );
  }

  const len = text.length;
  const over = len > MAX_CHARS;
  const counterClass = over
    ? "text-red-400"
    : len > MAX_CHARS - 20
      ? "text-amber-300"
      : "text-white/40";

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 p-4 pb-10">
      <header className="flex items-center justify-between gap-3">
        <h1 className="truncate text-xl font-bold">{state.room.title}</h1>
        <span className="shrink-0 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 font-mono tracking-[0.2em]">
          {state.room.code}
        </span>
      </header>

      <section>
        <SandboxFrame
          html={state.live.html}
          title={`${state.room.title} live app`}
          className="aspect-[4/3] w-full rounded-2xl border border-white/10 bg-black"
        />
        <p className="mt-1.5 text-center text-xs text-white/40">
          Live version v{state.live.n}
        </p>
      </section>

      <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="flex flex-col gap-2"
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Suggest a feature for the app…"
            rows={2}
            aria-label="Your suggestion"
            className="w-full resize-none rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-base text-white placeholder:text-white/30 outline-none focus:border-white/30"
          />
          <div className="flex items-center justify-between text-xs">
            <span className="text-white/40">
              What should the app do?
            </span>
            <span className={`font-mono ${counterClass}`} aria-live="polite">
              {len}/{MAX_CHARS}
            </span>
          </div>
          <input
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder="Your name (optional)"
            maxLength={40}
            aria-label="Your name"
            className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-white/30 outline-none focus:border-white/30"
          />
          <button
            type="submit"
            disabled={submitting || over || len === 0}
            className="rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 px-4 py-2.5 font-semibold text-black transition disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? "Checking…" : "Suggest"}
          </button>
        </form>
        {notice && (
          <p
            role="status"
            className={`mt-2 text-sm ${
              notice.kind === "error"
                ? "text-red-300"
                : notice.kind === "ok"
                  ? "text-emerald-300"
                  : "text-white/60"
            }`}
          >
            {notice.text}
          </p>
        )}
      </section>

      <section>
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-white/50">
          Queue
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-normal normal-case text-white/60">
            {state.queue.length}
          </span>
        </h2>
        {state.queue.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-white/15 p-4 text-center text-sm text-white/40">
            No ideas yet — be the first to suggest one.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {state.queue.map((feature) => {
              const canVote = feature.status === "queued";
              const hasVoted = voted.has(feature.id);
              return (
                <li
                  key={feature.id}
                  className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium leading-snug">
                      {feature.title}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-white/40">
                      <span className="truncate">
                        {feature.author ?? "Anonymous"}
                      </span>
                      {feature.status !== "queued" && (
                        <StatusChip status={feature.status} />
                      )}
                    </p>
                  </div>
                  {canVote ? (
                    <button
                      type="button"
                      onClick={() => void upvote(feature)}
                      disabled={hasVoted || !voterId}
                      aria-label={`Upvote ${feature.title}`}
                      className={`flex min-w-14 shrink-0 flex-col items-center rounded-xl border px-2 py-1.5 text-sm font-bold transition ${
                        hasVoted
                          ? "cursor-default border-emerald-400/30 bg-emerald-500/15 text-emerald-300"
                          : "border-white/15 bg-white/5 text-white active:scale-95"
                      }`}
                    >
                      <span aria-hidden>{hasVoted ? "✓" : "▲"}</span>
                      <span className="font-mono text-xs leading-none">
                        {feature.votes}
                      </span>
                    </button>
                  ) : (
                    <span className="shrink-0 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 font-mono text-xs text-white/50">
                      ▲ {feature.votes}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-white/50">
          Recent
        </h2>
        {state.recent.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-white/15 p-4 text-center text-sm text-white/40">
            Nothing shipped yet. The host will press Ship soon.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {state.recent.map((feature) => (
              <li
                key={feature.id}
                className="rounded-2xl border border-white/10 bg-white/[0.03] p-3"
              >
                <div className="flex items-start gap-2">
                  <StatusChip status={feature.status} />
                  <p className="min-w-0 flex-1 break-words text-sm leading-snug">
                    {feature.title}
                  </p>
                  {feature.status === "shipped" &&
                    feature.version_n != null && (
                      <span className="shrink-0 font-mono text-xs text-white/40">
                        v{feature.version_n}
                      </span>
                    )}
                </div>
                {(feature.status === "failed" ||
                  feature.status === "rejected") &&
                  feature.reason && (
                    <p className="mt-1 text-xs text-white/45">
                      {feature.reason}
                    </p>
                  )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {toast && (
        <div
          role="status"
          className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md rounded-2xl border border-emerald-400/40 bg-emerald-950/95 px-4 py-3 text-center text-sm font-semibold text-emerald-200 shadow-xl shadow-black/40"
        >
          🎉 {toast}
        </div>
      )}
    </main>
  );
}
