# Crowd Ship

**The audience votes. Nexus ships.**

Crowd Ship turns any audience into a product team. Viewers join a room from their phones, suggest features and upvote each other. The host presses Ship, and Fireworks Nexus builds the winning feature into a live app in seconds, while everyone watches.

Built for the [Fireworks Ultra-fast Buildathon](https://ultra-fast-buildathon.fireworks.ai/) (Indie track), Dec 14 to 20 2026.

## How it works

1. **Host a room** and pick a seed app (a tiny snack-catching game, a focus timer or a blank page).
2. **Viewers join** with a 5-letter code or the QR code on the stage.
3. **Every idea passes a gate**: a Nexus Auto call that accepts it, rejects unsafe or impossible ideas, or merges duplicates.
4. **Ship**: the top-voted idea goes through plan, build, static checks and a 2.5 second canary run in a sandbox. A failed build gets one repair turn. If that fails too, the live app stays on the last good version.
5. **Nexus Receipt**: every ship shows which model Nexus Auto picked for each turn, with latency and tokens per second.
6. **Time Machine**: scrub through every version, and roll back if the crowd went too far.

## How Nexus is used

- **Built with Nexus.** All application code was written by Claude Code running through Fireworks Nexus with Nexus Auto, one session per prompt in [`docs/NEXUS_PROMPTS.md`](docs/NEXUS_PROMPTS.md). Session usage is in [`docs/BUILD_LOG.md`](docs/BUILD_LOG.md).
- **Runs on Nexus.** Every gate, plan, build and repair turn calls Nexus Auto (`model: "auto"` on `api.fireworks.ai/inference/v1`). The served model comes back in each response, and Crowd Ship shows it in the receipt.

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

## Docs

- [Spec and architecture](docs/SPEC.md)
- [Nexus prompt pack](docs/NEXUS_PROMPTS.md)
- [Build log](docs/BUILD_LOG.md)
- [Demo script](docs/DEMO_SCRIPT.md)
