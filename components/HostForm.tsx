"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, Check } from "@/components/Icons";
import SeedPreview from "@/components/SeedPreview";
import type { Seed } from "@/lib/seed-meta";

export default function HostForm({ seeds }: { seeds: readonly Seed[] }) {
  const router = useRouter();
  const [seed, setSeed] = useState<string>(seeds[0].id);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError("Give your room a title.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim(), seed }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? "Could not create room.");
        setBusy(false);
        return;
      }
      localStorage.setItem(`crowdship:host:${body.code}`, body.hostKey);
      router.push(`/stage/${body.code}`);
    } catch {
      setError("Network error. Try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-10">
      <div className="flex flex-col gap-3">
        <label
          htmlFor="room-title"
          className="font-mono text-[11px] font-bold uppercase tracking-[0.25em] text-ink/60"
        >
          01 · Room title
        </label>
        <input
          id="room-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={80}
          placeholder="Friday Night Demo"
          className="w-full rounded-xl border border-ink/15 bg-ink/[0.03] px-4 py-4 font-display text-2xl text-ink outline-none transition-colors placeholder:text-ink/40 focus:border-signal/70 focus:bg-ink/[0.05] sm:text-3xl"
        />
      </div>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-1 font-mono text-[11px] font-bold uppercase tracking-[0.25em] text-ink/60">
          02 · Pick a seed app
        </legend>
        <div className="grid gap-4 sm:grid-cols-3">
          {seeds.map((s) => {
            const selected = seed === s.id;
            return (
              <button
                type="button"
                key={s.id}
                onClick={() => setSeed(s.id)}
                aria-pressed={selected}
                className={`group relative flex flex-col overflow-hidden rounded-2xl border text-left transition-all duration-300 ${
                  selected
                    ? "border-signal bg-signal/[0.07] shadow-[0_0_50px_-18px_rgba(255,91,31,0.7)]"
                    : "border-ink/12 bg-ink/[0.025] hover:border-ink/30"
                }`}
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-ink/10 bg-black/50">
                  <SeedPreview seed={s.id} />
                  <span
                    className={`absolute left-2.5 top-2.5 flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.2em] transition-colors ${
                      selected
                        ? "border-signal/60 bg-signal text-black"
                        : "border-ink/15 bg-black/60 text-ink/55"
                    }`}
                  >
                    {selected && <Check className="h-2.5 w-2.5" />}
                    {selected ? "Selected" : "Seed"}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5 p-4">
                  <span className="text-lg font-semibold tracking-tight text-ink">
                    {s.name}
                  </span>
                  <span className="text-sm leading-relaxed text-ink/60">
                    {s.description}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </fieldset>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-alert/40 bg-alert/10 px-4 py-3 font-mono text-xs text-alert"
        >
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="group inline-flex items-center justify-center gap-3 rounded-2xl bg-signal px-6 py-5 font-mono text-sm font-bold uppercase tracking-[0.22em] text-black transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? "Creating room…" : "Create room"}
        <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
      </button>
    </form>
  );
}
