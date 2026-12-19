"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import NumberTicker from "@/components/NumberTicker";
import SandboxFrame from "@/components/SandboxFrame";
import { ArrowUp, Check, Logo, Send } from "@/components/Icons";
import { useRoomState, type RoomState } from "@/components/useRoomState";
import { formatDuration } from "@/lib/stage-format";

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
  pending: "bg-cool/10 text-cool border-cool/30",
  queued: "bg-ink/[0.06] text-ink/65 border-ink/15",
  shipping: "bg-signal/15 text-signal border-signal/40",
  shipped: "bg-signal/15 text-signal border-signal/40",
  failed: "bg-alert/10 text-alert border-alert/35",
  rejected: "bg-ink/[0.03] text-ink/55 border-ink/10",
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
      className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider ${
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
  // Once voterId is loaded, every state poll doubles as a presence heartbeat
  // so the stage can count who is watching.
  const { state, error } = useRoomState(code, voterId);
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
      setNotice({ kind: "error", text: "Connection lost. Try again." });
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
        setNotice({ kind: "error", text: "Connection lost. Vote not counted." });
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
        <div className="max-w-sm rounded-2xl border border-alert/30 bg-alert/10 p-6 text-center">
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
          Joining room {code}…
        </p>
      </main>
    );
  }

  const len = text.length;
  const over = len > MAX_CHARS;
  const counterClass = over
    ? "text-alert"
    : len > MAX_CHARS - 20
      ? "text-signal"
      : "text-ink/55";
  const maxVotes = Math.max(1, ...state.queue.map((f) => f.votes));

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-1 flex-col gap-4 px-4 pt-4">
      {/* Header */}
      <header className="panel flex items-center justify-between gap-3 rounded-2xl px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Logo className="h-6 w-6 shrink-0 text-signal" />
          <div className="min-w-0">
            <p className="font-mono text-[9px] font-bold uppercase tracking-[0.25em] text-signal">
              Crowd Ship · Live
            </p>
            <h1 className="truncate font-display text-xl leading-tight tracking-tight">
              {state.room.title}
            </h1>
          </div>
        </div>
        <span className="shrink-0 rounded-lg border border-signal/35 bg-signal/10 px-2.5 py-1.5 font-mono text-base font-bold tracking-[0.14em] text-signal">
          {state.room.code}
        </span>
      </header>

      {/* Live app */}
      <section className="relative overflow-hidden rounded-2xl border border-ink/12 bg-black">
        <div className="flex items-center justify-between border-b border-ink/10 bg-ink/[0.03] px-3 py-1.5">
          <span className="font-mono text-[9px] font-bold uppercase tracking-[0.25em] text-ink/55">
            Live app
          </span>
          <span className="flex items-center gap-1.5 font-mono text-[10px] font-bold text-signal">
            <span className="onair-dot h-1.5 w-1.5 rounded-full bg-signal" />
            LIVE v{state.live.n}
          </span>
        </div>
        <SandboxFrame
          html={state.live.html}
          title={`${state.room.title} live app`}
          className="aspect-[4/3] w-full bg-black"
        />
      </section>

      {/* Queue */}
      <section>
        <h2 className="mb-2.5 flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.25em] text-ink/55">
          Vote on the queue
          <span className="rounded border border-ink/12 bg-ink/[0.04] px-1.5 py-0.5 text-[10px] text-ink/60">
            {state.queue.length}
          </span>
        </h2>
        {state.queue.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-ink/15 p-5 text-center text-sm text-ink/50">
            No ideas yet. Be the first to suggest one.
          </p>
        ) : (
          <motion.ul layout className="flex flex-col gap-2.5">
            {state.queue.map((feature) => {
              const canVote = feature.status === "queued";
              const hasVoted = voted.has(feature.id);
              const pct = Math.min(
                100,
                Math.max(6, Math.round((feature.votes / maxVotes) * 100)),
              );
              return (
                <motion.li
                  key={feature.id}
                  layout
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  className={`overflow-hidden rounded-2xl border ${
                    feature.status === "shipping"
                      ? "border-signal/45 bg-signal/[0.08]"
                      : "border-ink/10 bg-ink/[0.03]"
                  }`}
                >
                  <div className="flex items-center gap-3 p-3">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-[15px] font-semibold leading-snug text-ink">
                        {feature.title}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-ink/55">
                        <span className="truncate">
                          {feature.author ?? "Anonymous"}
                        </span>
                        {feature.status !== "queued" && (
                          <StatusChip status={feature.status} />
                        )}
                      </p>
                    </div>
                    {canVote ? (
                      <motion.button
                        type="button"
                        onClick={() => void upvote(feature)}
                        disabled={hasVoted || !voterId}
                        whileTap={hasVoted ? undefined : { scale: 0.86 }}
                        whileHover={hasVoted ? undefined : { scale: 1.04 }}
                        transition={{ type: "spring", stiffness: 520, damping: 20 }}
                        aria-label={`Upvote ${feature.title}`}
                        aria-pressed={hasVoted}
                        className={`flex min-h-16 min-w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-2xl border px-3 py-2 font-mono transition-colors ${
                          hasVoted
                            ? "cursor-default border-signal bg-signal text-black"
                            : "border-signal/50 bg-signal/10 text-signal"
                        } disabled:cursor-default`}
                      >
                        {hasVoted ? (
                          <Check className="h-5 w-5" />
                        ) : (
                          <ArrowUp className="h-5 w-5" />
                        )}
                        <span className="text-sm font-bold leading-none">
                          <NumberTicker value={feature.votes} />
                        </span>
                      </motion.button>
                    ) : (
                      <span className="flex min-h-12 shrink-0 flex-col items-center justify-center rounded-2xl border border-ink/10 bg-ink/[0.04] px-3 py-2 font-mono text-sm text-ink/55">
                        {feature.votes}
                      </span>
                    )}
                  </div>
                  <div className="h-1.5 w-full bg-ink/[0.06]">
                    <motion.div
                      className="h-full rounded-r-full bg-signal"
                      initial={false}
                      animate={{ width: `${pct}%` }}
                      transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
                    />
                  </div>
                </motion.li>
              );
            })}
          </motion.ul>
        )}
      </section>

      {/* Recent */}
      <section className="pb-2">
        <h2 className="mb-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.25em] text-ink/55">
          Ship log
        </h2>
        {state.recent.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-ink/15 p-5 text-center text-sm text-ink/50">
            Nothing shipped yet. The host will press Ship soon.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {state.recent.map((feature) => (
              <li
                key={feature.id}
                className="rounded-2xl border border-ink/10 bg-ink/[0.02] p-3"
              >
                <div className="flex items-start gap-2">
                  <StatusChip status={feature.status} />
                  <p className="min-w-0 flex-1 break-words text-sm leading-snug text-ink/85">
                    {feature.title}
                  </p>
                  {feature.status === "shipped" &&
                    feature.version_n != null && (
                      <span className="shrink-0 rounded border border-cool/30 bg-cool/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cool">
                        v{feature.version_n}
                      </span>
                    )}
                </div>
                {feature.status === "shipped" &&
                  feature.ship_live_seconds != null && (
                    <p className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-ink/55">
                      <span>Ship → live</span>
                      <span className="font-bold tabular-nums text-cool">
                        {formatDuration(feature.ship_live_seconds)}
                      </span>
                    </p>
                  )}
                {(feature.status === "failed" ||
                  feature.status === "rejected") &&
                  feature.reason && (
                    <p className="mt-1.5 font-mono text-[10px] text-ink/55">
                      {feature.reason}
                    </p>
                  )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Sticky suggest bar */}
      <div className="sticky bottom-0 z-30 -mx-4 mt-auto border-t border-ink/12 bg-bg/90 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl">
        {notice && (
          <p
            role="status"
            className={`mb-2 rounded-lg border px-3 py-2 font-mono text-[11px] ${
              notice.kind === "error"
                ? "border-alert/35 bg-alert/10 text-alert"
                : notice.kind === "ok"
                  ? "border-cool/30 bg-cool/[0.07] text-cool"
                  : "border-ink/12 bg-ink/[0.03] text-ink/65"
            }`}
          >
            {notice.text}
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="flex flex-col gap-2"
        >
          <div className="flex items-end gap-2">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Suggest a feature for the app…"
              rows={1}
              aria-label="Your suggestion"
              className="min-h-12 flex-1 resize-none rounded-xl border border-ink/15 bg-ink/[0.04] px-3.5 py-3 text-base leading-snug text-ink outline-none transition-colors placeholder:text-ink/45 focus:border-signal/60"
            />
            <motion.button
              type="submit"
              disabled={submitting || over || len === 0}
              whileTap={{ scale: 0.9 }}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-signal text-black transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-35"
              aria-label={submitting ? "Checking suggestion" : "Suggest feature"}
            >
              <Send className="h-5 w-5" />
            </motion.button>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder="Your name (optional)"
              maxLength={40}
              aria-label="Your name"
              className="h-8 min-w-0 flex-1 rounded-lg border border-ink/10 bg-ink/[0.03] px-2.5 text-xs text-ink outline-none placeholder:text-ink/45 focus:border-signal/50"
            />
            <span
              className={`font-mono text-[11px] tabular-nums ${counterClass}`}
              aria-live="polite"
            >
              {len}/{MAX_CHARS}
            </span>
          </div>
        </form>
      </div>

      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast}
            role="status"
            initial={{ opacity: 0, y: 20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 380, damping: 28 }}
            className="fixed inset-x-4 bottom-36 z-50 mx-auto max-w-md overflow-hidden rounded-2xl border border-signal/50 bg-[#0d0c0c]/95 px-4 py-3.5 text-center shadow-[0_24px_70px_-18px_rgba(255,91,31,0.55)] backdrop-blur"
          >
            <span className="absolute inset-x-0 top-0 h-0.5 bg-signal" />
            <p className="flex items-center justify-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-signal">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-signal text-black">
                <Check className="h-3 w-3" />
              </span>
              {toast}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
