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
- `/stage/[code]` rebuilt for a 1920x1080 recording: 60/40 split with a framed live app ("vN live" badge, flash on promote), queue with animated vote bars, Ship button and Auto-ship toggle, streaming code pane with live tokens/sec meter and Plan → Build → Check → Canary → Live stepper, and the Nexus Receipt (kind, model chip, latency, tokens, tok/s, idea → live total).
- Top bar with join QR (`/api/qr` using `qrcode`), huge room code and viewer count; presence heartbeat in `GET /state?voter=` backed by `supabase/migrations/0002_presence.sql` (distinct voters seen in the last 60 s).
- Time Machine strip: click any version to view it in the frame with a "viewing vN / back to live" banner; host can roll back from there. Shipped toast with feature, author and idea-to-live seconds. Empty queue, missing `FIREWORKS_API_KEY` and failed-ship states.
- Landing, `/host` and `/r/[code]` restyled to match; viewer page sends the presence heartbeat. All pages responsive down to 390px. 11 new unit tests for stage formatting helpers (81 total).

## P5. Hardening and crowd simulator
