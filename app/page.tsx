import Link from "next/link";
import JoinForm from "@/components/JoinForm";

export default function Home() {
  return (
    <main className="relative flex flex-1 flex-col items-center justify-center overflow-hidden px-6 py-16">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_50%_0%,rgba(255,204,74,0.16),transparent_55%),radial-gradient(circle_at_80%_80%,rgba(197,140,255,0.12),transparent_50%)]" />
      <div className="flex w-full max-w-3xl flex-col items-center gap-10 text-center">
        <span className="rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-sm text-white/70">
          Live audience-built apps
        </span>
        <h1 className="text-5xl font-extrabold tracking-tight sm:text-7xl">
          Crowd{" "}
          <span className="bg-gradient-to-r from-amber-300 via-orange-400 to-fuchsia-400 bg-clip-text text-transparent">
            Ship
          </span>
        </h1>
        <p className="max-w-2xl text-lg text-white/65 sm:text-xl">
          Your audience suggests features and votes. Fireworks Nexus ships the
          winning idea into a live app in seconds, while everyone watches.
        </p>

        <div className="flex w-full flex-col items-center gap-6 sm:flex-row sm:justify-center">
          <Link
            href="/host"
            className="w-full rounded-2xl bg-gradient-to-r from-amber-300 to-orange-400 px-8 py-4 text-lg font-bold text-slate-950 transition hover:brightness-105 sm:w-auto"
          >
            Host a room
          </Link>
          <div className="flex flex-col items-center gap-2 sm:items-start">
            <span className="text-sm text-white/50">Join with code</span>
            <JoinForm />
          </div>
        </div>
      </div>
    </main>
  );
}
