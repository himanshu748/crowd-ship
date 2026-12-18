import Link from "next/link";
import HostForm from "@/components/HostForm";
import { SEEDS } from "@/lib/seed-meta";

export default function HostPage() {
  return (
    <main className="flex flex-1 flex-col items-center px-6 py-14">
      <div className="flex w-full max-w-2xl flex-col gap-8">
        <div className="flex flex-col gap-2">
          <Link href="/" className="text-sm text-white/50 hover:text-white">
            ← Crowd Ship
          </Link>
          <h1 className="text-3xl font-bold sm:text-4xl">Host a room</h1>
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
