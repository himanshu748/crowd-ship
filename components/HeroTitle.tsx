"use client";

import { motion } from "motion/react";
import { useStillMotion } from "@/components/useStillMotion";

/** Huge kinetic headline with a masked line-by-line reveal on load. */
export default function HeroTitle() {
  const still = useStillMotion();
  const lines = [
    { text: "The audience votes.", accent: false },
    { text: "Nexus ships.", accent: true },
  ];

  return (
    <h1 className="font-display text-[clamp(3.4rem,10.2vw,9.25rem)] leading-[0.87] tracking-[-0.035em] text-ink">
      {lines.map((line, i) => (
        <span key={line.text} className="block overflow-hidden pb-[0.06em]">
          <motion.span
            className={`block ${line.accent ? "italic text-signal" : ""}`}
            initial={still ? false : { y: "110%" }}
            animate={{ y: 0 }}
            transition={{
              duration: 0.95,
              delay: 0.08 + i * 0.13,
              ease: [0.16, 1, 0.3, 1],
            }}
          >
            {line.text}
          </motion.span>
        </span>
      ))}
    </h1>
  );
}
