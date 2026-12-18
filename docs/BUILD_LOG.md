# Build log

Crowd Ship was started on Dec 17 2026 for the Fireworks Ultra-fast Buildathon. All app code is written by Claude Code through Fireworks Nexus with Nexus Auto, from the prompts in `docs/NEXUS_PROMPTS.md`.

After each session, paste the output of `nexus claude usage` and one line on what shipped.

## Planning (Dec 17)
- Spec, prompt pack and demo script written in `docs/`.
- Supabase project and Vercel project created.

## P1. Scaffold, database and rooms

## P2. Suggestions, gate and voting
- `lib/nexus.ts` (Nexus Auto chat helper with turn telemetry), `lib/prompts.ts` (gate prompt + strict JSON parsing), `lib/suggestions.ts` (input cleaning and validation), `lib/gate.ts` (gate with one retry, then pending "review later").
- API: `POST /api/rooms/[code]/features` (rate limit 3 per voter per 5 min, pending -> queued/rejected/merged, merge adds a vote to the target), `POST .../features/[id]/vote`, host-only `POST .../reject` and `DELETE .../features/[id]` with `x-host-key`.
- `/r/[code]` viewer: 4:3 live app, suggest box with counter and saved name, queue with upvotes disabled after voting, recent ships with status chips, 1.5 s polling, "your idea shipped" toast.
- Unit tests for gate JSON parsing and input cleaning (42 tests total).

## P3. Ship pipeline

## P4. The stage

## P5. Hardening and crowd simulator
