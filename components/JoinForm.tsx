"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ArrowRight } from "@/components/Icons";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/roomcode";

const CODE_LENGTH = 5;

/**
 * Five big letter boxes backed by one real, accessible input so keyboard
 * entry, paste and mobile keyboards all work as expected.
 */
export default function JoinForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const letters = Array.from({ length: CODE_LENGTH }, (_, i) => code[i] ?? "");
  const activeIndex = Math.min(code.length, CODE_LENGTH - 1);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const normalized = normalizeRoomCode(code);
    if (!isValidRoomCode(normalized)) {
      setError("Enter a 5-letter room code.");
      inputRef.current?.focus();
      return;
    }
    router.push(`/r/${normalized}`);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <div
          className="relative cursor-text"
          onClick={() => inputRef.current?.focus()}
        >
          <input
            ref={inputRef}
            value={code}
            onChange={(e) => {
              const next = e.target.value
                .toUpperCase()
                .replace(/[^A-Z]/g, "")
                .slice(0, CODE_LENGTH);
              setCode(next);
              setError(null);
            }}
            maxLength={CODE_LENGTH}
            aria-label="Room code"
            aria-invalid={error ? true : undefined}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="peer absolute inset-0 z-10 h-full w-full cursor-text opacity-0"
          />
          <div className="flex items-center gap-1 rounded-xl peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-cool sm:gap-2">
            {letters.map((letter, i) => {
              const filled = Boolean(letter);
              const active = i === activeIndex && !filled;
              return (
                <span
                  key={i}
                  aria-hidden="true"
                  className={`flex h-11 w-8 items-center justify-center rounded-lg border font-mono text-xl font-bold transition-colors duration-200 sm:h-14 sm:w-11 sm:text-3xl ${
                    filled
                      ? "border-signal/70 bg-signal/10 text-ink"
                      : active
                        ? "border-ink/50 bg-ink/[0.04] text-ink"
                        : "border-ink/15 bg-ink/[0.02] text-ink/30"
                  }`}
                >
                  {letter || (active ? "" : "·")}
                </span>
              );
            })}
          </div>
        </div>
        <button
          type="submit"
          className="group inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-ink/20 bg-ink/[0.04] px-4 font-mono text-xs font-bold uppercase tracking-[0.2em] text-ink transition-colors hover:border-signal hover:bg-signal hover:text-black active:scale-[0.98] sm:h-14 sm:px-5"
        >
          Join
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </button>
      </div>
      {error && (
        <p role="alert" className="font-mono text-xs text-alert">
          {error}
        </p>
      )}
    </form>
  );
}
