import Link from "next/link";
import JoinForm from "@/components/JoinForm";

const STEPS = [
  {
    n: "01",
    title: "Suggest",
    body: "The audience scans the QR and pitches features from their phones. A Gate keeps them safe and on-topic.",
  },
  {
    n: "02",
    title: "Vote",
    body: "Live vote bars climb as the crowd upvotes. The top idea wins the next ship.",
  },
  {
    n: "03",
    title: "Ship",
    body: "Fireworks Nexus plans, builds and checks the change, then it goes live in seconds — with a receipt for every model turn.",
  },
];

export default function Home() {
  return (
    <main className="relative flex flex-1 flex-col items-center overflow-hidden px-5 py-10 sm:px-6 sm:py-16">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_50%_0%,rgba(255,204,74,0.16),transparent_55%),radial-gradient(circle_at_85%_75%,rgba(197,140,255,0.13),transparent_50%)]" />

      <div className="flex w-full max-w-5xl flex-col items-center gap-10 text-center">
        <div className="flex flex-col items-center gap-5">
          <span className="flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-white/70 sm:text-sm">
            <span className="animate-live-dot h-2 w-2 rounded-full bg-emerald-400" />
            Live audience-built apps
          </span>
          <h1 className="text-5xl font-black tracking-tight sm:text-7xl lg:text-8xl">
            Crowd{" "}
            <span className="bg-gradient-to-r from-amber-300 via-orange-400 to-fuchsia-400 bg-clip-text text-transparent">
              Ship
            </span>
          </h1>
          <p className="max-w-2xl text-base leading-relaxed text-white/65 sm:text-xl">
            Your audience suggests features and votes. Fireworks Nexus ships the
            winning idea into a live app in seconds, while everyone watches.
          </p>
        </div>

        <div className="flex w-full flex-col items-center gap-6 sm:flex-row sm:justify-center sm:gap-8">
          <Link
            href="/host"
            className="w-full rounded-2xl bg-gradient-to-r from-amber-300 to-orange-400 px-8 py-4 text-lg font-extrabold text-slate-950 shadow-xl shadow-orange-500/20 transition hover:brightness-110 active:scale-[0.98] sm:w-auto"
          >
            Host a room
          </Link>
          <div className="flex flex-col items-center gap-2 sm:items-start">
            <span className="text-xs font-bold uppercase tracking-[0.2em] text-white/45">
              Join with code
            </span>
            <JoinForm />
          </div>
        </div>

        <div className="grid w-full gap-3 text-left sm:grid-cols-3 sm:gap-4">
          {STEPS.map((step) => (
            <div
              key={step.n}
              className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5"
            >
              <span className="font-mono text-xs font-bold text-amber-300/80">
                {step.n}
              </span>
              <h2 className="mt-1 text-lg font-bold">{step.title}</h2>
              <p className="mt-1 text-sm leading-relaxed text-white/55">
                {step.body}
              </p>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
