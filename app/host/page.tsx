import Link from "next/link";
import HostForm from "@/components/HostForm";
import { SEEDS } from "@/lib/seed-meta";

export default function HostPage() {
  return (
    <main className="flex flex-1 flex-col items-center px-5 py-10 sm:px-6 sm:py-14">
      <div className="flex w-full max-w-2xl flex-col gap-7 sm:gap-8">
        <div className="flex flex-col gap-2">
          <Link
            href="/"
            className="w-fit text-sm font-semibold text-white/50 transition hover:text-white"
          >
            ← Crowd Ship
          </Link>
          <h1 className="text-3xl font-black tracking-tight sm:text-5xl">
            Host a{" "}
            <span className="bg-gradient-to-r from-amber-300 via-orange-400 to-fuchsia-400 bg-clip-text text-transparent">
              room
            </span>
          </h1>
          <p className="text-white/60">
            Pick a seed app, name your room, and share the code with your
            audience.
          </p>
        </div>
        <HostForm seeds={SEEDS} />
      </div>
    </main>
  );
}
