"use client";

import { motion } from "motion/react";
import { useEffect, useState } from "react";
import NumberTicker from "@/components/NumberTicker";
import { useStillMotion } from "@/components/useStillMotion";

const DEMO_CODE = `<!doctype html>
<html>
  <head><style>
    body { background: #0d0f17; color: #f4f1ea; }
    .paddle { background: #ff5b1f; border-radius: 999px; }
  </style></head>
  <body>
    <canvas id="game"></canvas>
    <script>
      // snacks fall faster once score > 10
      const speed = score > 10 ? 2.4 : 1.2;
      spawnSnack({ speed, golden: score % 5 === 0 });
    </script>
  </body>
</html>`;

const DEMO_QUEUE = [
  {
    id: "q1",
    title: "Make snacks rain faster after 10 points",
    author: "maya",
    votes: 14,
  },
  { id: "q2", title: "Add a combo multiplier", author: "dev", votes: 11 },
  { id: "q3", title: "Golden donut worth five points", author: "sam", votes: 8 },
  { id: "q4", title: "Pause button + high score", author: "lee", votes: 5 },
];

const VOTE_SEQUENCE = [1, 1, 1, 1, 2, 1, 1, 1, 0, 2];

const STEPS = ["PLAN", "BUILD", "CHECK", "CANARY", "LIVE"];

const DEMO_TURNS = [
  {
    kind: "plan",
    model: "deepseek-r1",
    latency: "1.24s",
    tokens: 212,
    tps: 142.6,
  },
  {
    kind: "build",
    model: "qwen3-coder-480b",
    latency: "6.8s",
    tokens: 1284,
    tps: 188.9,
  },
  {
    kind: "repair",
    model: "qwen3-coder-480b",
    latency: "2.9s",
    tokens: 486,
    tps: 167.2,
  },
];

const CYCLE_TICKS = 130;

function stageFromTick(t: number): number {
  if (t < 12) return 0;
  if (t < 90) return 1;
  if (t < 98) return 2;
  if (t < 105) return 3;
  return 4;
}

/**
 * Decorative, self-animating mockup of the stage. Uses fake demo data only —
 * no network calls — and holds a static final frame for reduced motion.
 */
export default function StageMockup() {
  const reduce = useStillMotion();
  const [tick, setTick] = useState(0);
  const [votes, setVotes] = useState(DEMO_QUEUE.map((q) => q.votes));

  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 100);
    return () => window.clearInterval(id);
  }, [reduce]);

  useEffect(() => {
    if (reduce) return;
    let i = 0;
    const id = window.setInterval(() => {
      const idx = VOTE_SEQUENCE[i % VOTE_SEQUENCE.length];
      i += 1;
      setVotes((v) => v.map((n, j) => (j === idx ? n + 1 : n)));
    }, 1300);
    return () => window.clearInterval(id);
  }, [reduce]);

  const t = reduce ? 105 : tick % CYCLE_TICKS;
  const version = reduce ? 12 : 12 + Math.floor(tick / CYCLE_TICKS);
  const stage = reduce ? 4 : stageFromTick(t);
  const codeChars =
    reduce || t >= 90
      ? DEMO_CODE.length
      : t < 12
        ? 0
        : Math.round(((t - 12) / 78) * DEMO_CODE.length);
  const codeText = DEMO_CODE.slice(0, codeChars);
  const tps = reduce ? 188.9 : stage === 1 ? 142 + ((t * 7) % 60) : 188.9;
  const tokens = Math.round(codeChars / 4);
  const score = 12 + Math.floor((t % CYCLE_TICKS) / 6);

  const queue = DEMO_QUEUE.map((q, i) => ({ ...q, votes: votes[i] })).sort(
    (a, b) => b.votes - a.votes,
  );
  const maxVotes = Math.max(1, ...queue.map((q) => q.votes));
  const visibleTurns =
    stage >= 3 ? DEMO_TURNS : stage === 2 ? DEMO_TURNS.slice(0, 2) : DEMO_TURNS.slice(0, 1);

  return (
    <div
      aria-hidden="true"
      className="relative overflow-hidden rounded-2xl border border-ink/12 bg-[#09090d] shadow-[0_50px_140px_-50px_rgba(255,91,31,0.45)]"
    >
      {/* Chrome bar */}
      <div className="flex items-center justify-between gap-3 border-b border-ink/10 bg-ink/[0.03] px-3 py-2.5 sm:px-4">
        <div className="flex items-center gap-2.5">
          <span className="flex gap-1.5">
            <span className="h-2 w-2 rounded-full bg-ink/20" />
            <span className="h-2 w-2 rounded-full bg-ink/20" />
            <span className="h-2 w-2 rounded-full bg-signal/80" />
          </span>
          <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink/55">
            crowd ship · stage
          </span>
        </div>
        <div className="flex items-center gap-2 sm:gap-3">
          <span className="hidden items-center gap-1.5 rounded-full border border-cool/30 bg-cool/10 px-2 py-0.5 font-mono text-[10px] font-bold text-cool sm:flex">
            <span className="cool-dot h-1.5 w-1.5 rounded-full bg-cool" />
            K7M2Q
          </span>
          <span className="flex items-center gap-1.5 rounded-full border border-signal/40 bg-signal/10 px-2 py-0.5 font-mono text-[10px] font-bold text-signal">
            <span className="onair-dot h-1.5 w-1.5 rounded-full bg-signal" />
            ON AIR
          </span>
        </div>
      </div>

      <div className="grid gap-3 p-3 sm:grid-cols-[1.35fr_1fr] sm:gap-3.5 sm:p-4">
        {/* Left: live app + time machine */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="relative overflow-hidden rounded-xl border border-ink/12 bg-black">
            <div className="flex items-center justify-between border-b border-ink/10 bg-ink/[0.03] px-3 py-1.5">
              <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink/55">
                live app
              </span>
              <span className="flex items-center gap-1.5 font-mono text-[10px] font-bold text-signal">
                <span className="onair-dot h-1.5 w-1.5 rounded-full bg-signal" />
                LIVE v{version}
              </span>
            </div>
            <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#0c0e16]">
              <div className="absolute left-3 top-2.5 font-mono text-[11px] font-bold uppercase tracking-widest text-ink/70">
                Score <span className="text-signal">{score}</span>
              </div>
              <div className="absolute right-3 top-3 flex gap-1">
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="h-1.5 w-1.5 rounded-full bg-signal/80"
                  />
                ))}
              </div>
              {[0, 1, 2, 3, 4].map((i) => (
                <span
                  key={i}
                  className="seed-snack absolute top-0 h-3 w-3 rounded-[3px] bg-[#ffb37a]"
                  style={{
                    left: `${12 + i * 18}%`,
                    animationDelay: `${i * 0.45}s`,
                    animationDuration: `${2 + (i % 3) * 0.35}s`,
                  }}
                />
              ))}
              <div className="seed-paddle absolute bottom-5 h-2.5 w-20 rounded-full bg-signal shadow-[0_0_24px_rgba(255,91,31,0.6)]" />
              <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/70 to-transparent" />
              <span className="absolute bottom-2 right-3 font-mono text-[9px] uppercase tracking-[0.2em] text-ink/45">
                sandboxed · no network
              </span>
            </div>
            {stage === 4 && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg border border-signal/50 bg-black/85 px-2.5 py-1.5 font-mono text-[10px] font-bold text-ink backdrop-blur"
              >
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-signal text-black">
                  ✓
                </span>
                SHIPPED v{version}
              </motion.div>
            )}
          </div>

          {/* Time machine strip */}
          <div className="film-strip flex items-center gap-1.5 rounded-lg border border-ink/10 bg-ink/[0.02] px-3 py-3">
            {[9, 10, 11, version].map((v, i) => (
              <span
                key={v}
                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                  i === 3
                    ? "border-signal/60 bg-signal/15 text-signal"
                    : "border-ink/15 bg-ink/[0.03] text-ink/50"
                }`}
              >
                v{v}
              </span>
            ))}
            <span className="ml-auto font-mono text-[9px] uppercase tracking-[0.2em] text-ink/45">
              time machine
            </span>
          </div>
        </div>

        {/* Right: queue, code stream, receipt */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="rounded-xl border border-ink/10 bg-ink/[0.02] p-2.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink/50">
                queue
              </span>
              <span className="font-mono text-[9px] text-ink/50">
                {queue.length} ideas
              </span>
            </div>
            <ul className="flex flex-col gap-1.5">
              {queue.slice(0, 3).map((item, i) => (
                <motion.li
                  key={item.id}
                  layout
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  className={`overflow-hidden rounded-lg border px-2 py-1.5 ${
                    i === 0
                      ? "border-signal/35 bg-signal/[0.07]"
                      : "border-ink/10 bg-ink/[0.02]"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-ink/85">
                      {item.title}
                    </span>
                    <span className="font-mono text-[11px] font-bold tabular-nums text-signal">
                      {item.votes}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-ink/10">
                    <motion.div
                      className="h-full rounded-full bg-signal"
                      animate={{
                        width: `${Math.round((item.votes / maxVotes) * 100)}%`,
                      }}
                      transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                    />
                  </div>
                </motion.li>
              ))}
            </ul>
          </div>

          <div className="flex min-w-0 flex-col rounded-xl border border-ink/10 bg-black/50">
            <div className="flex items-center justify-between gap-2 border-b border-ink/10 px-2.5 py-2">
              <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink/50">
                code stream
              </span>
              <span className="rounded bg-cool/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cool">
                <NumberTicker value={tps} decimals={1} /> tok/s
              </span>
            </div>
            <div className="flex items-center gap-1 px-2.5 py-2">
              {STEPS.map((label, i) => (
                <span key={label} className="flex items-center gap-1">
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[8px] font-bold tracking-wider ${
                      i === stage
                        ? "bg-signal text-black"
                        : i < stage
                          ? "bg-cool/15 text-cool"
                          : "bg-ink/[0.05] text-ink/45"
                    }`}
                  >
                    {label}
                  </span>
                  {i < STEPS.length - 1 && (
                    <span
                      className={`h-px w-2 ${i < stage ? "bg-cool/40" : "bg-ink/10"}`}
                    />
                  )}
                </span>
              ))}
            </div>
            <pre className="thin-scroll m-0 h-24 overflow-hidden px-2.5 pb-2.5 font-mono text-[9px] leading-relaxed text-ink/55 sm:text-[10px]">
              {codeText}
              <span className="caret-blink ml-0.5 inline-block h-3 w-1.5 translate-y-0.5 bg-signal" />
            </pre>
            <div className="flex items-center justify-between border-t border-ink/10 px-2.5 py-1.5 font-mono text-[9px] text-ink/50">
              <span>{tokens} tok</span>
              <span className="text-ink/60">Nexus Auto</span>
            </div>
          </div>

          <div className="rounded-xl border border-ink/10 bg-ink/[0.02] p-2.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink/50">
                nexus receipt
              </span>
              <span className="font-mono text-[9px] text-cool">v{version}</span>
            </div>
            <ul className="flex flex-col gap-1">
              {visibleTurns.map((turn) => (
                <motion.li
                  key={turn.kind}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex items-center gap-1.5 font-mono text-[9px]"
                >
                  <span className="rounded border border-ink/15 px-1 py-0.5 uppercase tracking-wider text-ink/65">
                    {turn.kind}
                  </span>
                  <span className="truncate rounded-full border border-cool/25 bg-cool/[0.07] px-1.5 py-0.5 text-cool/90">
                    {turn.model}
                  </span>
                  <span className="ml-auto shrink-0 tabular-nums text-ink/55">
                    {turn.tps.toFixed(1)} tok/s
                  </span>
                </motion.li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
