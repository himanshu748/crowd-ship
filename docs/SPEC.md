# Crowd Ship: product and architecture spec

**One line:** the audience votes on features and Fireworks Nexus ships each winning one into a live app, in seconds, while everyone watches.

This file is the source of truth for every Nexus build session. Read it fully before changing code.

## 1. Who it is for

- **Live streamers, meetup hosts and teachers** who want an audience to build something together instead of watching passively.
- **Hackathon and demo-day hosts** who want a crowd game that shows what fast coding models can do.
- **Product teams** running a feature-voting session where ideas become a clickable prototype on the spot.

The problem today: feature voting ends in a spreadsheet. Nobody sees the idea working until days later, so the crowd loses interest.

## 2. Core loop

1. A **host** opens a room and picks a seed app. The room gets a 5-letter code and a QR code.
2. **Viewers** join on their phones with the code. They see the live app, suggest features (max 140 characters) and upvote other suggestions.
3. Every suggestion passes a **Gate** (a Nexus Auto call) that accepts, rejects (unsafe, off-topic, needs network access) or merges duplicates.
4. The host presses **Ship** (or turns on **Auto-ship**). The top-voted feature goes through the **Ship pipeline**: plan, build, check, canary, promote. Everyone sees the new version within seconds.
5. If a build breaks, the **Repair** turn gets the error and tries once more. If that fails, the live app stays on the last good version and the feature is marked failed with a reason. The live app never goes down.
6. The **Nexus Receipt** shows every model turn behind each ship: which model Nexus Auto picked, latency, output tokens and tokens per second.
7. The **Time Machine** lets anyone scrub through every version. The host can roll back.

## 3. Screens

| Route | Who | What |
| --- | --- | --- |
| `/` | everyone | Landing page: pitch, "Host a room", "Join with code" |
| `/host` | host | Pick a seed app and room title, create the room, get host key |
| `/stage/[code]` | host, big screen | Live app (large), queue with live vote bars, Ship button, Auto-ship toggle, streaming code panel with tokens/sec, Nexus Receipt, Time Machine, QR code to join |
| `/r/[code]` | viewers, mobile first | Live app preview, suggest box, queue with upvote buttons, "your idea shipped" toast, ship log |

The stage is the demo surface. Design it for a 1920x1080 screen recording.

## 4. Ship pipeline (server)

Route `POST /api/rooms/[code]/ship` (host key required). Streams progress as Server-Sent Events so the stage can show code being written live.

1. **Pick** the queued feature with the most votes (ties: oldest). Mark it `shipping`. Only one ship per room at a time (DB lock or status check).
2. **Plan turn** (Nexus Auto, non-streaming, max 300 output tokens): given current HTML and the feature, return a short plan of the change.
3. **Build turn** (Nexus Auto, streaming): return the complete new HTML file. Stream tokens to the stage.
4. **Static checks** (pure functions, unit tested):
   - output is one HTML document (`<!doctype html>` or `<html`), under 80 KB
   - strip markdown fences if the model added them
   - no external resources: no `http://` or `https://` in `src`, `href`, `url()`, `import`, `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`
   - every inline `<script>` parses (use `acorn`, ecmaVersion latest, module or script)
5. **Candidate** saved as a version with status `candidate`.
6. **Canary** runs on the stage page in a hidden sandboxed iframe for 2.5 seconds. The injected reporter posts `window.onerror` and `unhandledrejection` events to the parent. Clean run: the stage calls `POST /api/rooms/[code]/versions/[n]/promote`. Errors: the stage calls the repair endpoint.
7. **Repair turn** (Nexus Auto, streaming, max 1 per ship): current candidate + error list + feature, returns a fixed full HTML. Back to step 4.
8. On final failure: version `failed`, feature `failed` with a one-line reason, live version unchanged.

Every model call records a **turn** row: kind (`gate`, `plan`, `build`, `repair`), `model` (from the response's `model` field, this is the model Nexus Auto chose), latency ms, output tokens, tokens/sec.

Timeouts: gate 15 s, plan 20 s, build 90 s, repair 90 s. Route `maxDuration = 120`.

## 5. Sandbox and safety

- Every app version renders in `<iframe sandbox="allow-scripts" srcdoc=...>`, never `allow-same-origin`.
- Before rendering, inject a CSP meta tag: `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:`. Viewer ideas can't make network calls or exfiltrate anything.
- Inject the error reporter script first in `<head>`.
- Gate rejects: harassment, sexual content, hate, anything needing network or external libraries, requests to change Crowd Ship itself.
- Viewer limits: 1 vote per feature per device (`voter_id` from localStorage), max 3 suggestions per device per 5 minutes, max 140 characters, trimmed and stripped of control characters.
- Host actions require the host key (random 24 bytes, only a SHA-256 hash stored in the DB).
- All DB access happens server-side with the Supabase service role key. Row Level Security is on with no anon policies, so the browser never talks to the DB directly.

## 6. Nexus Auto at runtime

All model calls use the OpenAI SDK pointed at Fireworks with model `auto` (Nexus Auto):

```ts
import OpenAI from "openai";
export const nexus = new OpenAI({
  apiKey: process.env.FIREWORKS_API_KEY,
  baseURL: "https://api.fireworks.ai/inference/v1",
});
// nexus.chat.completions.create({ model: "auto", messages, stream: true, stream_options: { include_usage: true } })
```

- `response.model` (or the `model` field on stream chunks) names the model that served the turn. Store it and show it.
- Tokens per second = output tokens / seconds from first token to last token.
- Keep prompts in `lib/prompts.ts` so they are easy to tune.
- If `FIREWORKS_API_KEY` is missing, show a clear setup error on the stage. There is no fake model mode in the deployed app.

## 7. Data model (Supabase Postgres)

Migration in `supabase/migrations/0001_init.sql`.

- `rooms`: id uuid pk, code text unique, title text, seed text, host_key_hash text, auto_ship boolean default false, live_version int default 0, created_at
- `features`: id uuid pk, room_id fk, title text, raw_text text, author text, voter_id text, status text check in (`pending`,`queued`,`shipping`,`shipped`,`failed`,`rejected`,`merged`), reason text, votes int default 1, version_n int, created_at
- `votes`: feature_id fk, voter_id text, primary key (feature_id, voter_id)
- `versions`: id uuid pk, room_id fk, n int, html text, feature_id fk null, status text check in (`live`,`candidate`,`failed`,`retired`), created_at, unique (room_id, n)
- `turns`: id uuid pk, room_id fk, version_n int null, feature_id fk null, kind text, model text, latency_ms int, output_tokens int, tps numeric, ok boolean, created_at
- SQL function `vote(p_feature uuid, p_voter text)` that inserts the vote and increments `features.votes` atomically, ignoring duplicates.

Version 0 is the seed app.

## 8. Seed apps

Hand-sized single HTML files in `seeds/`, each under 8 KB, no external resources, work with mouse and touch:

- `snack-catcher`: a tiny canvas game. Catch falling snacks with a paddle, score in the corner.
- `focus-timer`: a 25 minute focus timer with start, pause and reset.
- `blank-stage`: an empty page with a title "Built by the crowd".

## 9. Stack

- Next.js (App Router, TypeScript), Tailwind CSS, deployed on Vercel (Hobby, free).
- Supabase Postgres (free) via `@supabase/supabase-js` on the server only.
- `openai` SDK for Nexus Auto, `acorn` for script checks, `qrcode` for the join QR.
- `vitest` for unit tests.
- Polling for live state (`GET /api/rooms/[code]/state` every 1.5 s): simple and stable on serverless. SSE only for the ship stream.

## 10. Environment variables

| Name | Where it comes from | Exposed to browser |
| --- | --- | --- |
| `FIREWORKS_API_KEY` | Fireworks / Nexus dashboard, added by Himanshu | no |
| `SUPABASE_URL` | Supabase project crowd-ship | no |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase dashboard, API keys, secret key, added by Himanshu | no |
| `NEXT_PUBLIC_APP_URL` | the Vercel URL | yes |

## 11. Definition of done

- A viewer on a phone suggests "make the snacks rain faster when score > 10", it passes the gate, gets votes, the host ships it, and the stage shows the new version live in under 30 seconds with a Nexus Receipt.
- A deliberately broken build gets repaired or rolled back without the live app ever showing an error.
- `npm run build` and `npm test` pass. Deployed on Vercel.
