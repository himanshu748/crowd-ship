"use client";

import SandboxFrame from "@/components/SandboxFrame";
import { useRoomState } from "@/components/useRoomState";

export default function ViewerView({ code }: { code: string }) {
  const { state, error } = useRoomState(code);

  if (error && !state) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <p className="text-red-300">{error}</p>
      </main>
    );
  }
  if (!state) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <p className="text-white/50">Joining room {code}…</p>
      </main>
    );
  }

  return (
    <main className="flex flex-1 flex-col gap-4 p-4">
      <header className="flex items-center justify-between gap-3">
        <h1 className="truncate text-xl font-bold">{state.room.title}</h1>
        <span className="shrink-0 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 font-mono tracking-[0.2em]">
          {state.room.code}
        </span>
      </header>

      <SandboxFrame
        html={state.live.html}
        title={`${state.room.title} live app`}
        className="h-[55vh] w-full rounded-2xl border border-white/10 bg-black"
      />

      <p className="text-center text-sm text-white/45">
        Live v{state.live.n} · Suggesting and voting coming soon.
      </p>
    </main>
  );
}
