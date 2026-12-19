"use client";

import { useStillMotion } from "@/components/useStillMotion";
import type { SeedId } from "@/lib/seed-meta";

/** Tiny decorative animation for each seed card. */
export default function SeedPreview({ seed }: { seed: SeedId }) {
  const still = useStillMotion();

  if (seed === "snack-catcher") {
    return (
      <div
        aria-hidden="true"
        className="relative h-full w-full overflow-hidden bg-[#0c0e16]"
      >
        <div className="absolute left-3 top-2.5 font-mono text-[10px] uppercase tracking-widest text-ink/60">
          Score <span className="text-signal">07</span>
        </div>
        <div className="absolute right-3 top-2.5 flex gap-1">
          {[0, 1, 2].map((i) => (
            <span key={i} className="h-1.5 w-1.5 rounded-full bg-signal" />
          ))}
        </div>
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className="seed-snack absolute top-0 h-2.5 w-2.5 rounded-[3px] bg-[#ffb37a]"
            style={{
              left: `${16 + i * 21}%`,
              animationDelay: still ? undefined : `${i * 0.55}s`,
              animationDuration: `${2.1 + (i % 3) * 0.35}s`,
              ...(still ? { top: `${28 + i * 12}%` } : {}),
            }}
          />
        ))}
        <div className="seed-paddle absolute bottom-3.5 h-2 w-14 rounded-full bg-signal shadow-[0_0_18px_rgba(255,91,31,0.5)]" />
        <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/60 to-transparent" />
      </div>
    );
  }

  if (seed === "focus-timer") {
    return (
      <div
        aria-hidden="true"
        className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#0b0e13]"
      >
        <div className="relative h-[74%] aspect-square">
          <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
            <circle
              cx="50"
              cy="50"
              r="38"
              fill="none"
              stroke="rgba(244,241,234,0.12)"
              strokeWidth="5"
            />
            <circle
              className="seed-ring"
              cx="50"
              cy="50"
              r="38"
              fill="none"
              stroke="#ff5b1f"
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray="238"
              strokeDashoffset={still ? 52 : 0}
            />
          </svg>
          <span className="absolute inset-0 flex items-center justify-center font-mono text-lg font-bold tabular-nums text-ink">
            25:00
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#0a0a0e]"
    >
      <div className="flex w-[78%] flex-col items-center gap-2 rounded-lg border border-dashed border-ink/20 px-3 py-3 text-center">
        <span className="font-display text-lg leading-tight text-ink/85 sm:text-xl">
          Built by the crowd
        </span>
        <span className="flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.25em] text-ink/55">
          empty stage
          <span className="caret-blink inline-block h-2.5 w-[2px] bg-signal" />
        </span>
      </div>
    </div>
  );
}
