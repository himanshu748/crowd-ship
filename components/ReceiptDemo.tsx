"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import NumberTicker from "@/components/NumberTicker";
import { useStillMotion } from "@/components/useStillMotion";

const TURNS = [
  {
    kind: "gate",
    model: "fireworks/llama-v3p3-70b",
    latency: "412ms",
    tokens: 38,
    tps: 92.4,
  },
  {
    kind: "plan",
    model: "fireworks/deepseek-r1",
    latency: "1.24s",
    tokens: 212,
    tps: 142.6,
  },
  {
    kind: "build",
    model: "fireworks/qwen3-coder-480b",
    latency: "6.8s",
    tokens: 1284,
    tps: 188.9,
  },
  {
    kind: "repair",
    model: "fireworks/qwen3-coder-480b",
    latency: "2.9s",
    tokens: 486,
    tps: 167.2,
  },
];

const TOTAL_SECONDS = 14.2;
const STEP_MS = 1150;
const HOLD_MS = 2800;

/**
 * Animated illustrative Nexus Receipt: turns appear one by one, the clock
 * counts up, then it resets. Static final frame for reduced motion.
 */
export default function ReceiptDemo() {
  const reduce = useStillMotion();
  const [shown, setShown] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (reduce) return;
    let step = 0;
    let timer: number;
    let clock: number | undefined;

    const run = () => {
      step = 0;
      setShown(0);
      setElapsed(0);
      clock = window.setInterval(() => {
        setElapsed((e) => Math.min(TOTAL_SECONDS, +(e + 0.1).toFixed(1)));
      }, 100);
      timer = window.setInterval(() => {
        step += 1;
        if (step <= TURNS.length) {
          setShown(step);
          return;
        }
        window.clearInterval(timer);
        window.clearInterval(clock);
        timer = window.setTimeout(run, HOLD_MS);
      }, STEP_MS);
    };

    run();
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(timer);
      if (clock) window.clearInterval(clock);
    };
  }, [reduce]);

  const visible = reduce ? TURNS.length : shown;
  const clockValue = reduce ? TOTAL_SECONDS : elapsed;

  return (
    <div className="relative overflow-hidden rounded-2xl border border-ink/12 bg-[#0a0a0e] shadow-[0_40px_120px_-50px_rgba(124,247,255,0.35)]">
      <div className="flex items-center justify-between border-b border-ink/10 bg-ink/[0.03] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-cool" />
          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.25em] text-ink/70">
            Nexus Receipt
          </span>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink/50">
          illustrative · v12
        </span>
      </div>

      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 border-b border-ink/10 px-4 py-2 font-mono text-[9px] uppercase tracking-[0.2em] text-ink/50">
        <span>Turn</span>
        <span>Model chosen by Nexus Auto</span>
        <span className="text-right">Latency / tok/s</span>
      </div>

      <ul className="flex min-h-[232px] flex-col divide-y divide-ink/[0.07] px-4">
        <AnimatePresence initial={false}>
          {TURNS.slice(0, visible).map((turn) => (
            <motion.li
              key={turn.kind}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 py-3"
            >
              <span className="w-12 shrink-0 rounded border border-signal/40 bg-signal/10 px-1.5 py-0.5 text-center font-mono text-[10px] font-bold uppercase tracking-wider text-signal">
                {turn.kind}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-cool">
                {turn.model}
              </span>
              <span className="flex shrink-0 items-center gap-2.5 font-mono text-[11px] tabular-nums text-ink/55">
                <span>{turn.latency}</span>
                <span className="text-ink/30">/</span>
                <span className="font-bold text-ink">
                  <NumberTicker value={turn.tps} decimals={1} />
                </span>
                <span className="text-ink/55">tok/s</span>
              </span>
              <span className="basis-full pl-[58px] font-mono text-[10px] text-ink/50">
                {turn.tokens} output tokens
              </span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>

      <div className="flex items-baseline justify-between border-t border-ink/10 bg-ink/[0.02] px-4 py-3.5">
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.25em] text-ink/50">
          Idea → live
        </span>
        <span className="font-mono text-2xl font-bold tabular-nums text-cool">
          <NumberTicker value={clockValue} decimals={1} suffix="s" />
        </span>
      </div>
    </div>
  );
}
