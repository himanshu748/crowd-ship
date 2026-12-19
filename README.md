# Crowd Ship

**The audience votes. Nexus ships.**

Crowd Ship turns any audience into a product team. Viewers join a room from their phones, suggest features and upvote each other. The host presses Ship, and Fireworks Nexus builds the winning feature into a live app in seconds, while everyone watches.

**Live:** [crowd-ship.vercel.app](https://crowd-ship.vercel.app). Host a room, open the room code on your phone and ship something.

Built for the [Fireworks Ultra-fast Buildathon](https://ultra-fast-buildathon.fireworks.ai/) (Indie track), Dec 14 to 20 2026.

## How it works

1. **Host a room** and pick a seed app (a tiny snack-catching game, a focus timer or a blank page).
2. **Viewers join** with a 5-letter code or the QR code on the stage.
3. **Every idea passes a gate**: a Nexus Auto call that accepts it, rejects unsafe or impossible ideas, or merges duplicates.
4. **Ship**: the top-voted idea goes through plan, build, static checks and a 2.5 second canary run in a sandbox. A failed build gets one repair turn. If that fails too, the live app stays on the last good version.
5. **Nexus Receipt**: every ship shows which model Nexus Auto picked for each turn, with latency and tokens per second, plus **Ship → live** (press to promoted) and **Idea → live** (suggestion to promoted, voting included).
6. **Time Machine**: scrub through every version, and roll back if the crowd went too far.

## How Nexus is used

- **Built with Nexus.** All application code was written by Claude Code running through Fireworks Nexus with Nexus Auto, one session per prompt in [`docs/NEXUS_PROMPTS.md`](docs/NEXUS_PROMPTS.md). Session usage is in [`docs/BUILD_LOG.md`](docs/BUILD_LOG.md).
- **Runs on Nexus.** Every gate, plan, build and repair turn calls Nexus Auto (`model: "auto"` on `api.fireworks.ai/inference/v1`). The served model comes back in each response, and Crowd Ship shows it in the receipt.

### Numbers

- **Building it:** 9 Claude Code sessions through `nexus claude`, 272 model requests, about $1.34 of Fireworks usage in total. Nexus Auto picked `deepseek-v4p1-flash-1214-ultrafast` for most turns and moved some harder planning turns to `glm-5p3` by itself. Per-session table in the [build log](docs/BUILD_LOG.md#nexus-usage).
- **Running it:** in the first live ship, the gate took 665 ms, the plan 973 ms and the full HTML build 2.33 s at about 1,058 tokens per second on `deepseek-v4p1-flash-1214-ultrafast`. In the second, Nexus Auto sent the build to `glm-5p3` instead (9.65 s) and Ship → live was 14.4 s, checks and canary included.

### Production details

Realtime updates over Server-Sent Events with polling fallback, retries with backoff and a per-room circuit breaker around every Nexus call, a per-room hourly token budget, idempotency keys on suggest and ship, Postgres-backed rate limits, a database lock against double ships, prompt-injection hardening on the gate and structured JSON logs with request ids. See [SPEC.md](docs/SPEC.md).

## Safety

Crowd-written code runs in an `iframe` with `sandbox="allow-scripts"` (no same origin) and a strict Content Security Policy, so it can't make network requests. Ideas that need the network, external libraries or harmful content are rejected at the gate. Host actions need a host key that is stored only as a hash.

## Stack

Next.js on Vercel, Supabase Postgres, Fireworks Nexus Auto through the OpenAI SDK, `acorn` for script checks, Vitest.

## Run it locally

```bash
npm install
cp .env.example .env.local   # fill in Supabase and Fireworks keys
npm run dev
```

Apply `supabase/migrations/*.sql` to your Supabase project first.

Check the server setup at [`/api/health`](http://localhost:3000/api/health): it reports whether the DB is reachable, whether `FIREWORKS_API_KEY` is configured, and the names of any missing env vars (never the values).

## Crowd simulator

`scripts/crowd.ts` simulates a crowd of viewers against a running room: each viewer suggests a few fun feature ideas from a built-in list, then upvotes other viewers' ideas with random delays. Use it to fill a demo room or stress-test voting and the gate.

```bash
npx tsx scripts/crowd.ts --code ABCDE --viewers 10 --minutes 2
```

| Flag | Default | What it does |
| --- | --- | --- |
| `--url` | `http://localhost:3000` | Base URL of the running app |
| `--code` | (required) | 5-letter room code to join |
| `--viewers` | `8` | Number of simulated viewers (1-200) |
| `--minutes` | `2` | How long to keep submitting and voting (max 120) |

The simulator respects the app's viewer limits (each viewer sends at most 3 suggestions per run, matching the 3-per-5-minutes rate limit) and stops cleanly on Ctrl+C. It needs a room created through `/host` and a configured `FIREWORKS_API_KEY` so suggestions can pass the gate.

## Docs

- [Spec and architecture](docs/SPEC.md)
- [Nexus prompt pack](docs/NEXUS_PROMPTS.md)
- [Build log](docs/BUILD_LOG.md)
- [Demo script](docs/DEMO_SCRIPT.md)
