"use client";

import Link from "next/link";
import SandboxFrame from "@/components/SandboxFrame";
import { useRoomState } from "@/components/useRoomState";

export default function StageView({ code }: { code: string }) {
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
        <p className="text-white/50">Loading room {code}…</p>
      </main>
    );
  }

  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{state.room.title}</h1>
          <p className="text-sm text-white/50">
            Stage · live version v{state.live.n}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-mono text-lg tracking-[0.25em]">
            {state.room.code}
          </span>
          <Link
            href={`/r/${state.room.code}`}
            className="text-sm text-white/60 underline-offset-4 hover:text-white hover:underline"
          >
            Viewer page
          </Link>
        </div>
      </header>

      <SandboxFrame
        html={state.live.html}
        title={`${state.room.title} live app`}
        className="min-h-[60vh] w-full flex-1 rounded-2xl border border-white/10 bg-black"
      />
    </main>
  );
}
