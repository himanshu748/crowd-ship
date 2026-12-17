# Nexus prompt pack

All Crowd Ship app code is written by Claude Code running through **Fireworks Nexus** with **Nexus Auto** as the model. Run these prompts in order on your laptop. Each one is one session. They take roughly 10 to 30 minutes each.

## 0. One-time setup (your terminal)

```bash
# Nexus CLI (needs Node 22+)
curl -fsSL https://nexus.fireworks.ai/install.sh | bash
nexus login            # sign in with the account you registered for the buildathon
nexus claude           # connects Claude Code to Nexus, Nexus Auto is the default model

# the repo
git clone https://github.com/himanshu748/crowd-ship.git
cd crowd-ship
claude                 # then type /model and pick Nexus Auto
```

Create `.env.local` in the repo root (it is git-ignored, never commit it):

```bash
SUPABASE_URL=https://elatdpmkqbwjiengllrg.supabase.co
SUPABASE_SERVICE_ROLE_KEY=   # Supabase dashboard > project crowd-ship > Project Settings > API Keys > secret key
FIREWORKS_API_KEY=           # a Fireworks API key from your Nexus / Fireworks account
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

Before each prompt:
- Check the status line shows Nexus (it shows cost and tokens/sec).
- Use auto mode (Shift+Tab until it says auto) so it doesn't stop for every command.

After each prompt finishes:
- Run `nexus claude usage` and paste the output under that prompt's heading in `docs/BUILD_LOG.md`. This is your proof of Nexus use for the judges and the video.
- Make sure the session pushed to `main`. Then tell me "pushed P1" (or P2 and so on) in the Crowd Ship task. I review it, apply the database migration and check the Vercel deploy.

Take a screenshot or a short screen recording of at least one session while code streams. You'll want it for the walkthrough part of the video.

---

## P1. Scaffold, database and rooms

```text
Read docs/SPEC.md fully. You are building Crowd Ship from scratch in this repo.

Do this session's scope only:
1. Scaffold a Next.js app (App Router, TypeScript, Tailwind, ESLint, src/ directory off, import alias @/*) in the repo root. Keep the existing docs/ folder, README.md and .gitignore. If create-next-app refuses the non-empty folder, scaffold into a temp folder and move the files in.
2. Add dependencies: @supabase/supabase-js, openai, acorn, qrcode, zod, nanoid. Dev: vitest, @types/qrcode.
3. Write supabase/migrations/0001_init.sql exactly per spec section 7: tables, checks, indexes on (room_id, status) and (room_id, n), RLS enabled on every table with no policies, and the vote() SQL function (security definer, search_path set to public).
4. lib/db.ts: a server-only Supabase client from SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Import "server-only".
5. lib/hostkey.ts: generate a host key (24 random bytes, base64url) and hash it with SHA-256. Constant-time compare.
6. seeds/: the three seed apps from spec section 8, each a complete single HTML file under 8 KB with no external resources. Make snack-catcher genuinely fun: falling snacks, a paddle that follows mouse or finger, score, increasing speed.
7. API routes:
   - POST /api/rooms {title, seed} -> creates room with a 5-letter code (no ambiguous letters), version 0 = seed HTML with status live, returns {code, hostKey}
   - GET /api/rooms/[code]/state -> {room, live: {n, html}, queue (pending+queued+shipping, sorted by votes desc), recent (last 10 shipped/failed/rejected), versions (n, status, feature title), turns for the last 5 ships}
8. Pages: / landing (pitch, Host a room, Join with code), /host (pick seed, title, create, then store hostKey in localStorage under crowdship:host:<code> and go to /stage/<code>), /stage/[code] and /r/[code] as simple placeholders that render the live HTML in the sandboxed iframe from spec section 5 (write lib/sandbox.ts that injects the CSP meta and the error reporter into the HTML).
9. vitest unit tests for lib/sandbox.ts and room code generation. Add "test": "vitest run" to package.json.
10. .env.example with the variables from spec section 10.

Run npm run build and npm test, fix everything until both pass. Commit with message "P1: scaffold, schema, rooms, seeds, sandbox" and git push origin main.
```

## P2. Suggestions, gate and voting

```text
Read docs/SPEC.md. P1 is done. This session: suggestions, the Nexus Auto gate and voting.

1. lib/nexus.ts: the OpenAI client pointed at https://api.fireworks.ai/inference/v1 with FIREWORKS_API_KEY and model "auto" (spec section 6). Export a helper chat({kind, messages, maxTokens, timeoutMs, stream}) that measures latency, first-token time, output tokens (from usage, or estimated from characters/4 if missing) and tokens/sec, and records a row in turns with the served model name from the response. Throw a typed error when the key is missing.
2. lib/prompts.ts: the gate prompt. Input: room seed description, current live app title, the new suggestion, and the titles of queued features. Output strict JSON {verdict: "accept"|"reject"|"merge", title (max 60 chars, imperative, cleaned up), reason (one short line), merge_into (feature id or null)}. Reject rules from spec section 5. Parse with zod; on bad JSON retry once, then mark the suggestion pending with reason "review later".
3. POST /api/rooms/[code]/features {text, author, voterId}: validate (zod, 140 chars, strip control chars), rate limit 3 per voterId per 5 minutes (query features table), insert as pending, run the gate, then set queued, rejected or merged (merge adds a vote to the target). Return the final feature.
4. POST /api/rooms/[code]/features/[id]/vote {voterId}: calls the vote() SQL function.
5. Host-only: POST /api/rooms/[code]/features/[id]/reject and DELETE-like removal, checking the host key from the x-host-key header.
6. /r/[code] viewer page, mobile first: live app on top (aspect 4:3, full width), suggestion box with character counter and a name field (saved in localStorage), queue list with vote counts and an upvote button (disabled once voted), recent ships with status chips. Poll state every 1.5 s. voterId = random id saved in localStorage.
7. Unit tests for the gate JSON parsing and the input cleaning.

npm run build and npm test must pass. Commit "P2: suggestions, Nexus Auto gate, voting" and push.
```

## P3. Ship pipeline

```text
Read docs/SPEC.md section 4 carefully. P1 and P2 are done. This session: the ship pipeline, the heart of the product.

1. lib/checks.ts: pure static checks from spec section 4 step 4 (fence stripping, doc shape, size, external resource scan, acorn parse of every inline script). Return {ok, html, errors[]}. Thorough vitest tests including tricky cases (data: URIs allowed, http in a comment inside a script is still rejected, module scripts).
2. lib/prompts.ts: plan prompt (short numbered plan, under 120 words) and build prompt (return ONLY the complete updated HTML file, keep all existing features working, no external resources, keep it under 60 KB, keep touch support). Repair prompt: given the candidate HTML and the runtime or static errors, return the full fixed HTML.
3. POST /api/rooms/[code]/ship (host key): pick the top queued feature, lock it (update status to shipping only if no other feature in the room is shipping), run plan then build with streaming, then static checks; on static failure run one repair turn. Stream Server-Sent Events: {type:"stage", stage:"plan"|"build"|"check"|"repair"}, {type:"token", text}, {type:"turn", kind, model, latency_ms, tps}, {type:"candidate", n}, {type:"failed", reason}. Save the candidate version. export const maxDuration = 120.
4. POST /api/rooms/[code]/versions/[n]/promote (host key): candidate -> live, previous live -> retired, room.live_version = n, feature -> shipped with version_n.
5. POST /api/rooms/[code]/versions/[n]/repair (host key) {errors}: one repair turn on that candidate with the runtime errors, re-run checks, save as a new candidate, stream like ship. Only once per feature; second failure marks version and feature failed with reason.
6. POST /api/rooms/[code]/rollback {n} (host key): make version n live again.
7. Stage canary in a client component: when a candidate arrives, render it in a hidden sandboxed iframe for 2.5 s, collect reporter messages. Clean -> promote. Errors -> repair (once) -> canary again -> promote or give up.
8. Auto-ship: a toggle on the stage (stored on the room). When on and nothing is shipping, the stage triggers a ship every 20 s if the queue has a feature with at least 2 votes.

npm run build and npm test must pass. Commit "P3: ship pipeline with canary, repair and rollback" and push.
```

## P4. The stage (demo screen)

```text
Read docs/SPEC.md section 3. P1 to P3 are done. This session makes /stage/[code] the best-looking screen of the project. It will be screen-recorded at 1920x1080 for a demo video.

Layout: dark theme, bold. Left 60%: the live app in a large framed iframe with a "v12 live" badge and a flash animation when a new version goes live. Right 40%, stacked: (a) Queue with animated vote bars and the Ship button, Auto-ship toggle, (b) Code stream panel showing the build tokens as they arrive in a monospace pane with a live tokens/sec meter and the current stage (Plan, Build, Check, Canary, Live), (c) Nexus Receipt for the latest ship: each turn as a row with kind, model name chip, latency, tokens/sec, and a total "idea to live" time.
Top bar: room title, join QR code (qrcode package, links to /r/<code>), the room code in huge letters, viewer count (count distinct voter ids active in the last 60 s; add a lightweight heartbeat to the state poll).
Bottom: Time Machine, a horizontal strip of version chips; clicking shows that version in the iframe with a "viewing v5, back to live" banner; host can roll back from there.
A "shipped" moment: when a feature goes live, show a toast with the feature title, author name and idea-to-live seconds.
Empty and error states: no queue yet ("scan the QR to suggest the first feature"), missing FIREWORKS_API_KEY, a failed ship with its reason.
Also polish / landing and /r/[code] to match the same visual style. Make sure every page works on a 390px wide phone.

npm run build and npm test must pass. Commit "P4: stage, receipt, time machine, polish" and push.
```

## P5. Hardening and a crowd simulator

```text
Read docs/SPEC.md. P1 to P4 are done. This session hardens the app for a live demo.

1. scripts/crowd.ts (run with npx tsx): simulates N viewers against a URL (default http://localhost:3000) for a room code: they submit a set of fun feature ideas from a list, upvote each other with random delays. Flags: --url, --code, --viewers, --minutes. Document it in README.
2. Review every API route for: missing host key checks, missing zod validation, unhandled promise rejections, and DB errors that would leak details. Return clean JSON errors.
3. Make sure two hosts pressing Ship at once can't double-ship (test it with the DB status lock).
4. If a ship has been "shipping" for more than 3 minutes (crashed function), the next state poll resets it to queued.
5. Add a /api/health route that checks DB access and whether FIREWORKS_API_KEY is set (never print the key).
6. Add tests for the stale-ship reset logic.
7. Run the app locally against the real Supabase and Nexus, run the crowd simulator with 10 viewers for 3 minutes with auto-ship on, and fix whatever breaks. Write what you found and fixed into docs/BUILD_LOG.md under "P5 findings".

npm run build and npm test must pass. Commit "P5: hardening and crowd simulator" and push.
```

## If something breaks

Paste this, with the error:

```text
Read docs/SPEC.md. This error happens: <paste error and what you did>. Find the root cause, fix it, add a test that would have caught it, run npm run build and npm test, commit "fix: <short summary>" and push.
```
