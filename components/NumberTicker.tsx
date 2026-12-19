"use client";

import { animate, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";

/**
 * Smoothly counts from the previous value to the new one. The rendered text
 * is always the real value on the server and first paint (no layout shift),
 * and the animation is skipped when the user prefers reduced motion.
 */
export default function NumberTicker({
  value,
  decimals = 0,
  prefix = "",
  suffix = "",
  duration = 0.6,
  className = "",
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  duration?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const prevRef = useRef(value);
  const reduce = useReducedMotion();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = prevRef.current;
    prevRef.current = value;
    if (reduce || from === value) {
      el.textContent = `${prefix}${value.toFixed(decimals)}${suffix}`;
      return;
    }
    const controls = animate(from, value, {
      duration,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => {
        el.textContent = `${prefix}${v.toFixed(decimals)}${suffix}`;
      },
    });
    return () => controls.stop();
  }, [value, decimals, prefix, suffix, duration, reduce]);

  return (
    <span ref={ref} className={`tabular-nums ${className}`}>
      {`${prefix}${value.toFixed(decimals)}${suffix}`}
    </span>
  );
}
