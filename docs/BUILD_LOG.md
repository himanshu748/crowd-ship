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
- API review and hardening: every route handler is wrapped so unexpected throws/rejections return clean JSON errors (details logged server-side only); DB errors are generic to clients; added zod validation for room codes, feature ids, version numbers, the reject body and the QR query; all host routes verified to require `x-host-key`; presence heartbeat failures are contained.
- Double-ship prevention: `supabase/migrations/0003_ship_lock_and_stale.sql` adds a partial unique index on `features(room_id) where status = 'shipping'` plus `features.shipping_at`. `acquireShipLock` moves queued → shipping conditionally and maps a 23505 unique violation (or lost row) to 409.
- Stale-ship recovery: `GET /api/rooms/[code]/state` resets features stuck in `shipping` for more than 3 minutes (or with no `shipping_at`) back to `queued` before returning the queue.
- `GET /api/health`: checks DB access, reports `FIREWORKS_API_KEY` presence, and lists missing env var names without ever returning secret values.
- `scripts/crowd.ts`: simulator for N viewers with `--url`, `--code`, `--viewers`, `--minutes`; documented in README.
- Tests: added unit tests for crowd argument parsing and request building, the ship lock (concurrent Ship presses against a fake DB enforcing the partial unique index), stale-ship reset boundaries/rooms/errors, and health env checks.
- P5 findings: this machine has no Supabase or Fireworks keys, so nothing was exercised against live services; verification is `npm run build` + `npm test` plus unit tests for the pure/fake-DB logic. Without keys `/api/health` returns 503 with `missing_env` naming `FIREWORKS_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `NEXT_PUBLIC_APP_URL`. Migration `0003` must be applied to the Supabase project before the live demo for the DB-level lock and stale timestamp to take effect.
