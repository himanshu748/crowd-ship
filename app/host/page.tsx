import Link from "next/link";
import HostForm from "@/components/HostForm";
import { ArrowRight, Logo } from "@/components/Icons";
import { SEEDS } from "@/lib/seed-meta";

export default function HostPage() {
  return (
    <div className="relative flex flex-1 flex-col">
      <div
        aria-hidden
        className="pointer-events-none absolute -top-48 right-0 -z-10 h-[480px] w-[720px] rounded-full bg-[radial-gradient(closest-side,rgba(255,91,31,0.14),transparent)]"
      />
      <header className="mx-auto flex w-full max-w-4xl items-center justify-between px-5 py-5 sm:px-8">
        <Link
          href="/"
          className="flex items-center gap-2.5 rounded-md text-ink"
          aria-label="Crowd Ship home"
        >
          <Logo className="h-6 w-6 text-signal" />
          <span className="font-mono text-[11px] font-bold uppercase tracking-[0.28em]">
            Crowd Ship
          </span>
        </Link>
        <Link
          href="/"
          className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-ink/50 transition-colors hover:text-ink"
        >
          ← Back
        </Link>
      </header>

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-10 px-5 pb-20 pt-6 sm:px-8 sm:pt-12">
        <div className="flex flex-col gap-4">
          <span className="flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-signal">
            <span className="onair-dot h-2 w-2 rounded-full bg-signal" />
            Go live in one click
          </span>
          <h1 className="font-display text-5xl leading-[0.92] tracking-[-0.03em] sm:text-7xl">
            Host a room.
            <br />
            <span className="italic text-ink/55">Let the crowd build.</span>
          </h1>
          <p className="max-w-lg text-base leading-relaxed text-ink/65">
            Pick a seed app, name your room, and share the 5-letter code with
            your audience. The stage opens with a QR code and a big Ship button.
          </p>
        </div>

        <div className="rounded-2xl border border-ink/10 bg-ink/[0.02] p-5 sm:p-8">
          <HostForm seeds={SEEDS} />
        </div>

        <Link
          href="/"
          className="inline-flex w-fit items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-ink/50 transition-colors hover:text-ink"
        >
          I&apos;m a viewer — join with a code
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </main>
    </div>
  );
}
