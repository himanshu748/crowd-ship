import Link from "next/link";
import HeroTitle from "@/components/HeroTitle";
import JoinForm from "@/components/JoinForm";
import ReceiptDemo from "@/components/ReceiptDemo";
import Reveal from "@/components/Reveal";
import StageMockup from "@/components/StageMockup";
import { ArrowRight, Bolt, Logo, Spark, Users } from "@/components/Icons";

const STEPS = [
  {
    n: "01",
    tag: "SUGGEST",
    title: "The crowd pitches",
    body: "Everyone scans the QR and suggests features from their phone. Every idea passes a Nexus Auto gate that keeps it safe, on-topic and duplicate-free.",
    icon: Spark,
  },
  {
    n: "02",
    tag: "VOTE",
    title: "Live vote bars climb",
    body: "Upvotes land in real time and the queue reorders before your eyes. The top idea wins the next ship. No spreadsheets, no waiting.",
    icon: Users,
  },
  {
    n: "03",
    tag: "SHIP",
    title: "Nexus builds it live",
    body: "Plan, build, static checks, canary, promote. The winning feature goes live in seconds, with a receipt for every model turn and a Time Machine to roll back.",
    icon: Bolt,
  },
];

const NEXUS_POINTS = [
  {
    title: "Nexus Auto routing",
    body: 'Every gate, plan, build and repair turn calls Fireworks with model "auto". The router picks the fastest capable model for each job.',
  },
  {
    title: "Receipted, not hand-waved",
    body: "The served model comes back in each response and lands in the Nexus Receipt with latency, output tokens and tokens per second.",
  },
  {
    title: "Repair before rollback",
    body: "A broken build gets one repair turn with the error list. If it still fails, the live app stays on the last good version. It never goes down.",
  },
];

export default function Home() {
  return (
    <div className="relative flex flex-1 flex-col overflow-hidden">
      {/* Warm signal glow behind the hero */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-52 left-1/2 -z-10 h-[620px] w-[1100px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(255,91,31,0.18),transparent)]"
      />

      {/* ---- Nav ---- */}
      <header className="mx-auto flex w-full max-w-7xl items-center justify-between gap-2 px-4 py-5 sm:gap-4 sm:px-8">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2.5 rounded-md text-ink"
          aria-label="Crowd Ship home"
        >
          <Logo className="h-7 w-7 text-signal" />
          <span className="whitespace-nowrap font-mono text-[11px] font-bold uppercase tracking-[0.28em]">
            Crowd Ship
          </span>
        </Link>
        <div className="flex items-center gap-2 sm:gap-6">
          <span className="hidden font-mono text-[10px] uppercase tracking-[0.22em] text-ink/50 md:inline">
            Live broadcast control room for software
          </span>
          <Link
            href="/host"
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-ink/20 px-2.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-ink transition-colors hover:border-signal hover:bg-signal hover:text-black sm:gap-2 sm:px-3.5"
          >
            Host a room
            <ArrowRight className="h-3.5 w-3.5 shrink-0" />
          </Link>
        </div>
      </header>

      {/* ---- Hero ---- */}
      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-5 sm:px-8">
        <section className="flex flex-col gap-8 pb-14 pt-8 sm:pb-20 sm:pt-14">
          <div className="flex flex-col gap-6">
            <div className="flex items-center gap-3 font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-signal">
              <span className="onair-dot h-2 w-2 rounded-full bg-signal" />
              On air · audience-built apps
              <span className="hidden h-px w-16 bg-signal/40 sm:block" />
            </div>
            <HeroTitle />
            <div className="grid gap-8 lg:grid-cols-[1.15fr_1fr] lg:items-end">
              <p className="max-w-xl text-base leading-relaxed text-ink/65 sm:text-lg">
                Crowd Ship turns any room into a live build studio. Your audience
                suggests and upvotes from their phones; Fireworks Nexus plans,
                writes, checks and ships the winning feature into a live app in
                seconds while everyone watches.
              </p>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6 lg:justify-end">
                <Link
                  href="/host"
                  className="group inline-flex h-12 shrink-0 items-center justify-center gap-2.5 whitespace-nowrap rounded-xl bg-signal px-5 font-mono text-xs font-bold uppercase tracking-[0.2em] text-black transition hover:brightness-110 active:scale-[0.98] sm:h-14 sm:px-6"
                >
                  Host a room
                  <ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1" />
                </Link>
                <div className="flex flex-col gap-2">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.25em] text-ink/55">
                    Join with code
                  </span>
                  <JoinForm />
                </div>
              </div>
            </div>
          </div>

          <Reveal delay={0.35} y={36} className="relative">
            <StageMockup />
            <p className="mt-3 text-center font-mono text-[10px] uppercase tracking-[0.22em] text-ink/50">
              Stage preview · decorative demo data
            </p>
          </Reveal>
        </section>

        {/* ---- Marquee strip ---- */}
        <div
          aria-hidden="true"
          className="relative -mx-5 flex overflow-hidden border-y border-ink/10 py-3 sm:-mx-8"
        >
          <div className="marquee-track flex w-max shrink-0 items-center gap-8 pr-8 font-mono text-[11px] font-bold uppercase tracking-[0.32em] text-ink/55">
            {Array.from({ length: 2 }).map((_, half) => (
              <span key={half} className="flex items-center gap-8">
                {["Suggest", "Vote", "Ship", "Live", "Receipt", "Time machine"].map(
                  (word) => (
                    <span key={word} className="flex items-center gap-8">
                      {word}
                      <span className="h-1.5 w-1.5 rotate-45 bg-signal" />
                    </span>
                  ),
                )}
              </span>
            ))}
          </div>
        </div>

        {/* ---- How it works ---- */}
        <section id="how-it-works" className="flex flex-col gap-10 py-20 sm:py-28">
          <Reveal className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex flex-col gap-3">
              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-signal">
                How it works
              </span>
              <h2 className="font-display text-4xl leading-[0.95] tracking-[-0.025em] sm:text-6xl">
                Three steps.
                <br />
                <span className="italic text-ink/55">One live loop.</span>
              </h2>
            </div>
            <p className="max-w-sm text-sm leading-relaxed text-ink/60">
              The whole session runs on the stage screen: queue, live app, code
              stream, receipt and time machine in one broadcast frame.
            </p>
          </Reveal>

          <div className="grid gap-4 md:grid-cols-3">
            {STEPS.map((step, i) => {
              const Icon = step.icon;
              return (
                <Reveal key={step.n} delay={i * 0.1}>
                  <article className="group relative flex h-full flex-col gap-5 overflow-hidden rounded-2xl border border-ink/10 bg-ink/[0.025] p-6 transition-colors duration-300 hover:border-signal/40 sm:p-7">
                    <div className="flex items-center justify-between">
                      <span className="font-display text-5xl leading-none text-ink/25 transition-colors duration-300 group-hover:text-signal">
                        {step.n}
                      </span>
                      <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-ink/12 bg-ink/[0.03] text-signal">
                        <Icon className="h-5 w-5" />
                      </span>
                    </div>
                    <div className="flex flex-col gap-2">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-ink/55">
                        {step.tag}
                      </span>
                      <h3 className="text-xl font-semibold tracking-tight">
                        {step.title}
                      </h3>
                      <p className="text-sm leading-relaxed text-ink/60">
                        {step.body}
                      </p>
                    </div>
                  </article>
                </Reveal>
              );
            })}
          </div>
        </section>

        {/* ---- Fireworks Nexus ---- */}
        <section
          id="nexus"
          className="grid gap-10 border-t border-ink/10 py-20 sm:py-28 lg:grid-cols-[1fr_1.05fr] lg:items-center lg:gap-16"
        >
          <Reveal className="flex flex-col gap-7">
            <div className="flex flex-col gap-3">
              <span className="flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-cool">
                <span className="cool-dot h-1.5 w-1.5 rounded-full bg-cool" />
                Built and run on Fireworks Nexus
              </span>
              <h2 className="font-display text-4xl leading-[0.95] tracking-[-0.025em] sm:text-6xl">
                Every ship is
                <br />
                <span className="italic text-cool">routed and receipted.</span>
              </h2>
            </div>
            <p className="max-w-lg text-base leading-relaxed text-ink/65">
              Nexus Auto sits behind every model call. It reads the job: a quick
              safety gate, a plan, a full HTML build and a repair. Then it routes
              it to the right model on Fireworks and shows its work.
            </p>
            <ul className="flex flex-col gap-4">
              {NEXUS_POINTS.map((point, i) => (
                <li key={point.title} className="flex gap-4">
                  <span className="mt-0.5 font-mono text-[10px] font-bold text-cool/70">
                    0{i + 1}
                  </span>
                  <div className="flex flex-col gap-1">
                    <h3 className="text-base font-semibold tracking-tight">
                      {point.title}
                    </h3>
                    <p className="text-sm leading-relaxed text-ink/60">
                      {point.body}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </Reveal>

          <Reveal delay={0.12} y={30}>
            <ReceiptDemo />
          </Reveal>
        </section>
      </main>

      {/* ---- Footer ---- */}
      <footer className="border-t border-ink/10">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-5 py-10 sm:px-8 md:flex-row md:items-end md:justify-between">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2.5">
              <Logo className="h-6 w-6 text-signal" />
              <span className="font-mono text-[11px] font-bold uppercase tracking-[0.28em]">
                Crowd Ship
              </span>
            </div>
            <p className="font-display text-2xl leading-tight tracking-[-0.02em] text-ink/75">
              The audience votes. <span className="italic text-signal">Nexus ships.</span>
            </p>
          </div>
          <div className="flex flex-col gap-3 text-sm md:items-end">
            <nav className="flex flex-wrap items-center gap-x-5 gap-y-2 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-ink/55">
              <Link href="/host" className="whitespace-nowrap transition-colors hover:text-signal">
                Host a room
              </Link>
              <Link href="#how-it-works" className="whitespace-nowrap transition-colors hover:text-signal">
                How it works
              </Link>
              <Link href="#nexus" className="whitespace-nowrap transition-colors hover:text-signal">
                Nexus
              </Link>
            </nav>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink/50">
              Built for the Fireworks Ultra-fast Buildathon · 2026
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
