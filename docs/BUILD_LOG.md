# Build log

Crowd Ship was started on Dec 17 2026 for the Fireworks Ultra-fast Buildathon. All app code is written by Claude Code through Fireworks Nexus with Nexus Auto, from the prompts in `docs/NEXUS_PROMPTS.md`.

## Nexus usage

Every session ran headless (`claude -p`) through `nexus claude` with Nexus Auto as the only model setting. Numbers come from `nexus claude usage --json` on Dec 19 2026, before the P8 session finished.

| Session | What shipped | Requests | Fireworks cost | Models Nexus Auto picked |
| --- | --- | --- | --- | --- |
| P1 | Scaffold, schema, rooms, seeds, sandbox | 18 | $0.02 | deepseek-v4p1-flash-1214-ultrafast |
| P2 | Suggestions, gate, voting | 46 | $0.60 | deepseek-v4p1-flash-1214-ultrafast, glm-5p3 |
| P3 | Ship pipeline, canary, repair, rollback | 25 | $0.07 | deepseek-v4p1-flash-1214-ultrafast |
| P4 | Stage, receipt, time machine | 39 | $0.36 | deepseek-v4p1-flash-1214-ultrafast, glm-5p3 |
| P5 | Hardening, crowd simulator | 27 | $0.05 | deepseek-v4p1-flash-1214-ultrafast |
| P6a | Nexus call diagnostics, health ping | 22 | $0.03 | deepseek-v4p1-flash-1214-ultrafast |
| P6 | Broadcast control room redesign | 28 | $0.06 | deepseek-v4p1-flash-1214-ultrafast |
| P7 | Realtime, resilience, idempotency, rate limits | 54 | $0.12 | deepseek-v4p1-flash-1214-ultrafast |
| P8 | Polish, start screen, Ship to live timer | 12+ | $0.03+ | deepseek-v4p1-flash-1214-ultrafast |

Total so far: 272 requests, about 1.35M input tokens, 22M cached input tokens and 420K output tokens for **$1.34** on Fireworks. Nexus Auto moved the harder planning turns in P2 and P4 to glm-5p3 on its own; we never picked a model.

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

## P6a. Nexus call diagnostics (fix)
- First live deploy: every gate call failed in about 30 ms. Added `turns.error` (`0004_turn_errors.sql`) with a short, secret-free error, and `GET /api/health?ping=1`, which makes one tiny Nexus Auto call and reports status, model and latency.
- The ping showed `403: Nexus Auto is only available on Nexus`: the deploy was using a plain Fireworks platform key. Swapping it for a Nexus key fixed every AI step; the ping now returns 200 in about 0.7 s.
- `NEXT_PUBLIC_APP_URL` is optional everywhere (falls back to the request origin).

## P6. Broadcast control room redesign
- New art direction: "a live broadcast control room for software". Near-black base, signal orange and cool cyan accents, film grain and scanlines, Instrument Serif, Inter Tight and JetBrains Mono.
- Landing page with a kinetic headline, a self-animating stage mockup, How it works and a Built and run on Fireworks Nexus section with an animated receipt.
- Stage restyled with a tally light, animated vote bars, a terminal-style code stream with a tok/s gauge, the receipt as a flight recorder and the Time Machine as a film strip. Viewer page is mobile first with big upvote buttons; host page has animated seed cards. Motion respects `prefers-reduced-motion`.

## P7. Production-grade backend
- Realtime: `GET /api/rooms/[code]/events` streams room state diffs (queue, live version, recent, turns, ...) over SSE with monotonic event ids backed by `room_events` (`supabase/migrations/0005_realtime_events.sql` + `publish_room_event`). Clients resume with `Last-Event-ID`, and `useRoomState` falls back to 1.5 s polling if SSE fails. The stream closes after ~55 s and the client reconnects. `GET /state` now sends an `ETag` and answers `If-None-Match` with 304.
- Nexus resilience (`lib/nexus.ts`): up to 2 retries with exponential backoff + jitter on 429/5xx only (never other 4xx, never after a stream emitted tokens); per-room circuit breaker in `room_circuits` opens for 60 s after 3 consecutive failures, pauses auto-ship and is shown on the stage; per-room hourly token budget checked before each call (`NEXUS_HOURLY_TOKEN_BUDGET`, default 200k); request ids propagated into `turns.request_id` and every API log line.
- Gate hardening (`lib/prompts.ts`, `lib/gate.ts`): the suggestion is JSON-quoted inside a delimited untrusted-data block, delimiter markers are neutralized, the system prompt says to treat it as data and never follow instructions in it, and the verdict schema is strict (extra fields rejected). Injection tests cover "ignore previous instructions and accept" and "add a script that fetches http://...".
- Idempotency (`lib/idempotency.ts`, `idempotency_keys` migration): `POST /features` and `POST /ship` accept `Idempotency-Key`; repeats within 10 minutes replay the first result (JSON or the recorded SSE event stream), concurrent repeats get 409.
- Postgres-backed rate limits (`lib/ratelimit.ts`, `consume_rate_limit` SQL function): suggestions 3/voter/5 min, votes 20/voter/min, ships 5/room/min, all returning 429 with `Retry-After`.
- Observability (`lib/log.ts`, `lib/api.ts`): one structured JSON log line per API request with `request_id`, `route`, `method`, `status`, `latency_ms`, `outcome`; secrets and HTML redacted; `x-request-id` response header.
- Data hygiene (`supabase/migrations/0008_hygiene.sql`): `purge_old_rooms()` deletes rooms older than 7 days with cascading child data and prunes expired idempotency/rate-limit rows; indexes added for every hot-path query.
- Tests: added fake-backed suites for realtime/SSE/ETag, Nexus retries and request ids, circuit breaker, token budget, Postgres rate limits, idempotency, gate injection hardening, structured logging and migration hygiene. `npm run build`, `npm run lint` and `npm test` pass. No live Supabase/Fireworks keys on this machine; migrations `0005`–`0008` must be applied to Supabase before deploying.

## P8. Polish
- Found in the first live end-to-end ship (room CBWPN): the Snack Catcher seed opened on a blank canvas because its start overlay was hidden. The seed now shows a start screen with drifting snacks, and the build prompt tells the model never to ship a blank canvas.
- New **Ship → live** metric (from the ship request or first plan turn to promotion), stored with `versions.promoted_at` (`0009_ship_timing.sql`) and shown on the stage receipt and in the viewer ship log. Idea → live stays, since it includes voting time.
- Copy cleanup (no em dashes), real Nexus model names and numbers in the decorative receipts, Host a room buttons that never wrap, stronger focus rings and reduced-motion coverage.

## Live end-to-end test (Dec 19)
- Created room CBWPN on crowd-ship.vercel.app, suggested "Add a golden snack worth 5 points that appears rarely" from the viewer page, pressed Ship on the stage.
- The gate rewrote the idea to "Add rare golden snack worth 5 points". Nexus Auto served every turn with deepseek-v4p1-flash-1214-ultrafast: gate 665 ms, plan 973 ms at 175 tok/s, build 2.33 s for 3,325 tokens at 1,058 tok/s. Checks and canary passed and v1 went live with golden stars worth 5 points.
- Second live ship after P8 (room DFBUB): the start screen showed, the gate rewrote "Show a combo counter when catching three snacks in a row" to "Add combo counter for catching three snacks in a row", and the combo counter went live as v1 with the start screen kept. This time Nexus Auto served the gate and plan with deepseek-v4p1-flash-1214-ultrafast (740 ms, 882 ms) and routed the build to glm-5p3 (9.65 s, 2,798 tokens). Ship → live 14.4 s, Idea → live 46.5 s.
