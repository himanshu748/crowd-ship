"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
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
    <form onSubmit={submit} className="flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <label
          htmlFor="room-title"
          className="text-sm font-medium text-white/70"
        >
          Room title
        </label>
        <input
          id="room-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={80}
          placeholder="Friday Night Demo"
          className="rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-lg outline-none placeholder:text-white/30 focus:border-amber-300/60 focus:ring-2 focus:ring-amber-300/20"
        />
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-sm font-medium text-white/70">
          Pick a seed app
        </legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {seeds.map((s) => {
            const selected = seed === s.id;
            return (
              <button
                type="button"
                key={s.id}
                onClick={() => setSeed(s.id)}
                className={`flex flex-col items-start gap-2 rounded-2xl border p-4 text-left transition ${
                  selected
                    ? "border-amber-300 bg-amber-300/10 ring-1 ring-amber-300/50"
                    : "border-white/10 bg-white/[0.03] hover:border-white/25"
                }`}
              >
                <span className="text-3xl">{s.emoji}</span>
                <span className="font-semibold">{s.name}</span>
                <span className="text-sm text-white/55">{s.description}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      {error && <p className="rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}

      <button
        type="submit"
        disabled={busy}
        className="rounded-2xl bg-gradient-to-r from-amber-300 to-orange-400 px-4 py-4 text-lg font-extrabold text-slate-950 shadow-xl shadow-orange-500/20 transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50"
      >
        {busy ? "Creating room…" : "Create room"}
      </button>
    </form>
  );
}
