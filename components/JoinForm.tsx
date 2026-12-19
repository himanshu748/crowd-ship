"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/roomcode";

export default function JoinForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const normalized = normalizeRoomCode(code);
    if (!isValidRoomCode(normalized)) {
      setError("Enter a 5-letter room code.");
      return;
    }
    router.push(`/r/${normalized}`);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <div className="flex gap-2">
        <input
          value={code}
          onChange={(e) => {
            setCode(e.target.value.toUpperCase());
            setError(null);
          }}
          maxLength={5}
          placeholder="CODE"
          aria-label="Room code"
          className="w-40 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-center font-mono text-xl font-bold tracking-[0.3em] uppercase outline-none placeholder:text-white/30 focus:border-amber-300/60"
        />
        <button
          type="submit"
          className="rounded-xl bg-white px-5 py-3 font-bold text-slate-900 transition hover:bg-amber-100 active:scale-95"
        >
          Join
        </button>
      </div>
      {error && <p className="text-sm text-red-300">{error}</p>}
    </form>
  );
}
