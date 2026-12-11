# Decisions log

Newest last. Each entry: what, why.

## Pre-phase: owner changes to the stack (2026-12-01)
The owner said the grading script uploads rosters containing **real email addresses**, that the app must really email them, and that those people's replies come back **by email** to the app. The owner also has an **OpenRouter** key and no Anthropic key. This overrides docs/03 (Resend, `@anthropic-ai/sdk`) and promotes `/api/inbound-email` from stretch goal to required.

- **LLM:** OpenRouter (OpenAI-compatible `/api/v1/chat/completions`, plain `fetch`, no SDK). Default model `anthropic/claude-sonnet-5.5` (checked in OpenRouter's public model list on 2026-12-01; supports JSON `response_format`). Env: `OPENROUTER_API_KEY`, `LLM_MODEL`. The `LLMPort` interface is unchanged, so core and tests are unaffected.
- **Outbound email:** SMTP via `nodemailer` using a Gmail / Google Workspace mailbox and an App Password (`MAIL_USER`, `MAIL_APP_PASSWORD`). The owner's school domain's MX records point at Google, so a MESA mailbox is expected to work if the admin allows App Passwords. No domain or paid API needed.
- **Inbound email:** the app polls that mailbox over IMAP (`imapflow` + `mailparser`) on every tick, lazy tick and cron. Replies are routed to the exact run and invitation by (1) `In-Reply-To`/`References` matching the `Message-ID` we stored for each sent email, (2) `[INV-xxx]` in the subject plus the sender's address (newest incomplete run first), (3) failing that, the sender's address when they have exactly one open invitation. Anything unmatched is logged and ignored. (A `+tag` plus-address in Reply-To was considered and rejected: if the mailbox did not support it, replies would bounce.) We never reply to unmatched mail, so there are no mail loops.
- Outbox recording is unchanged: every email is always recorded in the app, in both modes.
- Dropped packages: `@anthropic-ai/sdk`, `resend`.
- `npm audit` reports a moderate `uuid` advisory inside `exceljs` (only for v3/v5/v6 with a caller-supplied buffer, which `exceljs` does not use). Not exploitable here; left as is rather than downgrading `exceljs`.
- TypeScript pinned to 5.9.3, not 7.x (the native rewrite), for Next.js/ESLint tooling safety.

## Phase 1: scaffold, roster, validation (done)
- `src/core/roster.ts` uses `exceljs` (parsing bytes is deterministic, no network), so the "core has no SDKs" rule is kept in spirit: no I/O, no env, no network.
- Reads cached formula values only. Zip central directory is inspected first so a tiny zip that expands to gigabytes is rejected before `exceljs` sees it.
- New problem code `FILE_TOO_LARGE` (file > 5 MB or absurd unzipped size), separate from `TOO_MANY_ROWS` (> 500 invitations, > 5000 creator rows).
- Error objects always carry `sheet`, `row`, `field` (null when not applicable), plus `invite_id` when known.
- A malformed email on any creator row is an error (even if uninvited); a **missing** email is an error only for invited creators (A8).
- Blank fee on an uninvited creator is still `MISSING_VALUE` (spec 3.2 lists fees as required on every creator row).
- Fees may be decimals; `formatPlain` prints integers without a decimal point.
- vitest config is `.mts` (Vite's native config loader warned about CJS).

## Phase 2: engine, templates, summary, draft guard (done)
- `decide()` follows spec 6 line by line. Added safe repairs for contradictory classifier output: `decline` that also names a fee, or a zero/negative/non-finite fee, is treated as **unclear** (ask once) rather than closing the thread or confirming. Never silently a "no".
- Plain `accept` with a fee uses that fee; plain `accept` with no fee confirms the fee currently on offer (so after a counter it is the max, never the standard fee).
- Timers: the NO_RESPONSE wait counts from the **latest** email we sent (max of `reminder_at`, `last_outbound_at`), not only the reminder. Same as spec in the normal case; stops a clarification sent after the reminder from being cut short.
- Tick sends the reminder at `now` and the final wait runs from then, so a single big time jump gives reminder first, NO_RESPONSE on the next tick. Matches the UI buttons (+35 then +65 minutes).
- Opt-out is tracked per run in `opted_out_emails` as well as per invitation, so a creator invited twice in one run is not emailed after opting out on one. Scope is the run (assumption A19 in docs/09).
- Draft guard extras beyond the spec's list: also blocks `cap`, `ceiling`, `limit`, `negotiable`, free-form money (k, lakh, rupee signs), emoji, own greeting/sign-off, links, and requires the exact fee string for fee kinds. Numbers inside the campaign name are allowed (the creator already sees them).
- The drafting model sees one fee string (`INR 14,000`) with no label, never the words max or standard. For `counter_at_max` that string is the max's value, which is unavoidable and is exactly what the creator is told. The AI never sees the standard fee on a counter, nor `max_fee` as a field.
- Mutation-checked: loosening the fee limit or the opt-out guard makes the tests fail.

## Phase 3: ports and AI (done)
- Ports: `Store` (memory, Redis, one lock helper), `Clock` (store-backed offset, fake), `EmailPort` (outbox + SMTP over a shared base that blocks opted-out creators and retries live sends twice), `InboundPort` (IMAP + in-memory), `LLMPort` (OpenRouter + rule-based fake).
- Redis layout follows docs/03. Differences: `invite:{ID}` is a short list of run IDs (newest first), not a single run ID, because routing needs "newest *incomplete* run"; plus `runs:active`, `mail:log` (global mail log so rejection notices, which belong to no run, are visible), `msgid:*`, `inseen:*`, `inbound:cursor`.
- IMAP polling never changes the mailbox (no flags, no deletes). Progress is a UID cursor in the store; first poll looks back to the oldest active run. Only senders who are creators in active runs are downloaded in full.
- OpenRouter adapter: `json_schema` response format first, plain JSON mode if the provider rejects it; temperature 0; 15 s classify timeout; zod validation; one repair retry for invalid output; one quick retry for 5xx/429/network errors (timeouts are left to the queue). Creator text is wrapped in `<reply>` tags and cannot close the tag. Max 8000 characters of the reply reach the model.
- Draft timeout is 8 s with no retry; any failure falls back to the template.
- **Not verified here:** the real OpenRouter call. No key is available in this environment, so `npm run eval` has not been run against the live model, and the response-format behaviour of `anthropic/claude-sonnet-5.5` on OpenRouter is untested. Adapter behaviour is tested against a scripted `fetch`. The owner must run `npm run eval` once the key is in `.env.local`.
- Likewise the SMTP and IMAP adapters are written against the libraries' documented APIs but have not been run against a real mailbox.

## Phase 4: services and API (done)
- `services/runs.ts` uses a two-phase step for every mutation: (1) outside the lock, run the pure engine step once to learn which emails are needed, classify replies, and ask the AI for drafts; (2) inside the per-run lock, re-read the run, run the same step again on fresh state, send, and save once. AI work is never done while holding the lock, and a stale AI result cannot be applied to changed state (a draft is only used if it matches the recomputed action and passes the guard).
- Replies to closed invitations and empty replies skip the AI (late replies are logged, nothing else happens).
- Lazy ticks: `GET /api/runs/:id` ticks that run; `GET /api/runs` and upload tick up to 30 active runs; a reply ticks its own run first (so a reply that arrives after the final wait is a late reply). Each of these also polls the mailbox, throttled to once per 8 s per instance (`INBOUND_POLL_THROTTLE_MS`). Explicit `POST /api/tick` always polls.
- Added routes beyond the spec: `GET /api/outbox` (global mail log, so rejection notices, which belong to no run, are visible) and `POST /api/inbound-email` (promoted from stretch: now required).
- Status codes: files supplied but invalid -> 422 (even zero bytes / not Excel, as fixtures require); no file part or a clearly wrong declared type (JSON, text, CSV, PDF) -> 400; > 5 MB -> 413; reply > 1 MB -> 413; busy run lock -> 503 `BUSY`; crash -> 500 `INTERNAL`, never HTML.
- Upload response adds `email_mode`, `manager_notified` (on rejection) and `delivery_errors` (if offers could not be delivered; those invitations stay `PENDING_SEND`).
- Failed first offers are retried on tick, spaced 60 s apart (`offerRetryDelayMs`) so that reading a page cannot burn the attempts; after 3 failures: `ESCALATED` with `delivery_failed`.
- Found and fixed while testing: Message-ID indexing and the global mail log were designed but not wired into the send path; the exact `In-Reply-To` routing now works (tests cover two runs with the same invite IDs).
- Real-time race noted, accepted: a reply that arrives after a reminder was already due can be preceded by that reminder (the lazy tick runs first). At most one reminder is ever sent.

## Phase 5: UI (done)
- Pages: `/` (upload form with plain-English errors and row numbers, last 10 runs), `/runs/[runId]` (status badges, counters, outbox with expandable bodies, events timeline, auto-refresh every 6 s while open, test controls only when `ENABLE_TEST_CONTROLS=true`), `/docs` (curl examples, exact strings), `not-found`. Light and dark themes, usable at phone width. Server components read through the same services as the API, so a view also runs the lazy tick and mailbox poll.
- Verified in a browser: home loads with no console errors; uploaded a roster, simulated a reply from the UI (INV-001 -> CONFIRMED, confirmation in the outbox), docs page readable on a phone-width viewport. The bad-file upload path was verified over HTTP and in tests, not by clicking the file chooser.
- Found by hitting the live server and fixed: unknown `/api/*` paths returned Next's HTML 404 and wrong methods an empty 405. Added a JSON catch-all (`/api/[[...path]]`) and JSON 405s on every route, with a test.
- The Turbopack "whole project traced" warning came from a second fallback path in the prompt loader; it now reads only `process.cwd()/prompts/...`, and the build output was checked to confirm all three prompt files are traced into the API routes.

## Phase 6: deploy-readiness (done, as far as possible without the owner's accounts)
- `vercel.json` has only a **daily** cron to `/api/tick`: Vercel Hobby allows cron once per day and fails the deploy on anything more frequent (checked in Vercel's docs). Timers and mailbox polling are therefore driven by (1) lazy ticks on every read, reply and upload, (2) explicit `POST /api/tick`, (3) a free external pinger the owner sets up (README step 7). `maxDuration` is set per route (120 s for upload/reply/tick; Hobby allows up to 300 s with Fluid Compute), so `vercel.json` has no `functions` block that could fail to match.
- Added `npm run check:llm` and `npm run check:mail` so the owner can verify the two things this environment could not: the OpenRouter key and the mailbox login.
- `scripts/smoke.ts` runs the official sample end to end, an escalation, a counter at the max, an opt-out, the timers (when test controls are on), and the bad-input cases; 26 checks. Run against a local production build with `LLM_MODE=fake`.
- The fake classifier now ignores audience sizes ("400k followers") so a demo behaves like the real prompt on the fixture cases.
- ESLint (flat config, `eslint-config-next`) is clean.

### Preflight (docs/08), what was actually run
- `npm test`: 607 passed. `npm run build`: clean, no warnings. `npm run lint`: clean.
- Local production build + `npm run smoke`: 26/26. All 17 invalid fixtures over real HTTP: 422, expected codes, `emails_sent: 0`, no creator email recorded, `/api/health` ok afterwards.
- Secrets: no env files tracked, no key-shaped strings in the tree or in git history, `.env.example` values are empty.
- NOT run (needs the owner's accounts): `npm run eval` against the real model, `npm run check:mail`, any live email, Vercel/Upstash deployment, the smoke test against the deployed URL, logged-out check, demo video.

## Model change: Gemini via OpenRouter (owner's key is a Gemini OpenRouter key)
- Default `LLM_MODEL` is now `google/gemini-3.8-flash` (OpenRouter public model list, checked 2026-12-01: supports `response_format`, structured outputs and reasoning; ~$0.83 / $4.13 per million tokens in/out). Alternatives on the same key if it is cheaper or faster to prefer: `google/gemini-3.5-flash-lite`, `google/gemini-2.5-flash`.
- Gemini models think before answering and that counts against `max_tokens`, so classify now has a 2000-token budget (draft 1500) and asks for `reasoning: {effort: "low"}`.
- The adapter steps down on any 400/422 from the provider: level 0 strict JSON schema + low reasoning, level 1 plain JSON mode, level 2 nothing extra (the prompt plus zod validation still hold). The level is remembered for the process. Covered by unit tests on a scripted fetch; the live behaviour on Gemini is still unverified until `npm run check:llm` / `npm run eval` are run with the key.
- Earlier entries mentioning `anthropic/claude-sonnet-5.5` describe the original default.

## Pre-publish hardening pass
- Owner said the MESA Workspace has no 2-Step Verification, so App Passwords are unavailable there. The app is unchanged (it needs only SMTP/IMAP credentials), but the setup is now a dedicated Gmail account (README step 2, A20).
- Baseline cold-start timing on a production build was already small (`/` 0.19 s, first upload < 0.1 s), so lazy imports were not added.
- AI drafting now has a total budget per operation (`LLM_DRAFT_BUDGET_MS`, default 7 s, concurrency 8); when it runs out, templates are used. A slow model can no longer slow an upload past that.
- Redis `createRun` indexes invite IDs in parallel; `tickAll` ticks runs 6 at a time.
- The home page reads runs without ticking timers or polling the mailbox (`recentRuns`), so `/` always loads instantly even if IMAP is slow or down.
- Inbound sender matching uses a canonical address (Gmail `+tag` and dots ignored) so test setups with a few real inboxes work. It is used only to recognise who a reply is from; the opt-out list and sending still use exact addresses. Ambiguity (two open invitations behind one canonical address, no tag, no In-Reply-To) is never guessed.
- Our own mail is recognised by its `X-Glowleaf-Kind` header, not by sender address, so a creator who replies from the app's own mailbox address is still read.

## Independent review: findings and what was done
A fresh reviewer audited the code against the brief and spec (read-only; it reproduced several issues with throwaway tests). Each finding was checked against the code before acting.
Fixed, each with a regression test (`tests/integration/review-fixes.test.ts`):
- **Webhook dedupe:** mail posted to `/api/inbound-email` without a Message-ID all shared the key `uid:0`, so only the first per run was processed. Now no id means no dedupe (a real Message-ID or a real mailbox UID still dedupes).
- **Lost summaries/escalations:** a send that failed after retries was only logged. Failed non-offer emails now go to a durable `resend_queue` on the run, retried on tick 60 s apart up to 3 attempts (creator mail is still blocked if they opt out meanwhile), and a finished run with pending re-sends stays on the tick list.
- **Mailbox poll limits:** the IMAP envelope scan is one batched command, capped at 200 messages, with a time budget (8 s for read-triggered polls, 25 s for explicit ticks) and a hard timeout; the cursor only advances as far as mail was actually handled, and a first poll that finds nothing keeps using the date search.
- **Stale mail:** a message dated more than 5 minutes before its run started is ignored (old threads, wiped store); the test-control clock offset is accounted for.
- **Bottom-posted replies** (reply written below a `>` quote) are now read instead of becoming "empty".
- **Run lock** TTL raised from 20 s to 60 s (wait 30 s), because live sends can outlast 20 s. Lock timeouts anywhere return JSON 503 `BUSY`.
- **Rejection notices** are capped at 5 managers.
- **Opt-out in a late reply** to a closed invitation is now remembered (the AI is asked only to spot the opt-out; its failure is ignored).
- **Fractional fees:** a fee the creator names is rounded to a whole unit and anything below 1 is treated as unclear, so summary lines always match `\d+`.
- **Clock:** zero or negative `advance_seconds` is ignored.
- A21 in docs/09 updated to the Gemini default.
Not changed, by decision: the external pinger (needed because Hobby cron is daily; README step 7); very large rosters (hundreds of invitations; the brief says 12 to 15) and Vercel's 4.5 MB request-body limit are documented as known limits; opt-out scope stays per run (A19); an uninvited creator with no email stays a warning (A8, required by fixture 06).
Noted: the classifier receives `offered_fee` (the standard fee at first, the max after a counter) and drafts receive the one fee the email states. CLAUDE.md says the model never sees `max_fee` or `standard_fee`; what it never sees is those as labelled values or any cap/limit concept. These numbers are what the creator was already told, per spec 7.1.

## Live checks run with the owner's credentials (2026-12-01)
- `npm run check:redis`: Upstash write, read and lock all work (about 0.6 s round trip).
- `npm run check:llm`: `google/gemini-3.8-flash` via OpenRouter returned a valid classification for the test reply in about 3 s and a drafted paragraph.
- `npm run eval` (46 real cases): **EVAL PASSED**. All checked fields agree on 40/42 non-borderline cases (95.2%); the engine outcome matched the fixture on 42/42; 0 invariant failures (nothing confirmed above max). The two disagreements were `accept_and_optout` (model said `propose_fee` with the same fee, same outcome) and `unclear_and_optout` (model said `decline`, same outcome: DECLINED, no email), plus one borderline case (`unclear_two_fees`, the model escalated it as an "other ask"). The prompt was not changed.
- Not yet run: `check:mail` (needs the mailbox login), any live email, deploy.

## Google OAuth for the mailbox
- The owner reported that others log in to Google via OAuth. Added it beside the App Password: if `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REFRESH_TOKEN` are all set, SMTP uses nodemailer's OAuth2 (it refreshes tokens itself) and IMAP uses an access token we refresh (`src/ports/mail-auth.ts`, cached until 60 s before expiry). OAuth needs no 2-Step Verification, so it may work for the MESA account unless the Workspace admin blocks third-party apps.
- Scope is `https://mail.google.com/`, the one Gmail SMTP/IMAP accept for OAuth.
- `npm run oauth:google` does the one-time consent (loopback redirect on 127.0.0.1:53682, Desktop-app client) and writes `GOOGLE_REFRESH_TOKEN` into `.env.local` without printing it. `/api/health` reports `mail_auth`.
- Caveat documented in README: an External app in Testing mode has refresh tokens that expire after 7 days. Internal apps (Workspace) do not.
- Unit-tested against a scripted fetch only; the real Google calls have not been run.

## First real end-to-end run with live services (2026-12-01)
Local app in live mode: Upstash Redis, `google/gemini-3.8-flash` via OpenRouter, mailbox login by App Password (SMTP + IMAP). The owner's MESA account became usable once 2-Step Verification was switched on.
- `check:mail`: SMTP and IMAP login OK, one test email sent.
- Uploaded a copy of the official sample with the owner's address as creator and manager: real offer delivered (`[INV-001] Collaboration invite: Glow Serum Launch`, INR 10,000).
- The owner replied by email. One poll read the mailbox, matched the reply to the invitation, classified it (`accept`), confirmed at the standard fee (10000), sent `[INV-001] Confirmed: Glow Serum Launch`, then sent the single summary with subject `Creator outreach summary` and body exactly `INV-001 | CONFIRMED | 10000`; the run was `complete`, `summary_sent`, no errors, empty resend queue.
- The app also saw copies of its own outgoing mail in the INBOX (creator = mailbox owner in this test) and correctly skipped them via the `X-Glowleaf-Kind` header.
- Observation: the earlier `check:mail` test email (sent from the same address as the creator, no `[INV-]` tag) was routed to the sole open invitation by the sender-only fallback and produced one clarification email. That is the designed fallback (a creator mailing about nothing else still gets asked to clarify once), but it means unrelated mail from a creator with exactly one open invitation counts as a reply.

## Redis command budget (found when the owner set up the every-minute pinger)
- Upstash's free plan is 500K commands a month (from its pricing page). One tick a minute is 43,200 ticks a month. Measured against a counting Redis client, an idle tick cost 10 commands with one open run and 20 with six (about 430K to 860K a month): too much for the free plan, and past the limit Redis calls would fail.
- Fixes: (1) tick, list and poll read the open runs in ONE batched `MGET` and share them instead of loading each run two or three times; (2) the open-run list is a single `SMEMBERS`; (3) with nothing open a tick stops there (no lock, no mailbox, no per-run reads); (4) the clock caches its offset for 2 s instead of a `GET` per call; (5) the poll decides whether anything is open before taking its lock; (6) ids of runs whose data has expired are dropped from the active set.
- Result, same measurement: idle tick 1 command (about 43K a month); any number of open runs 6 commands (about 260K a month even if runs stayed open all month). Regression tests in `tests/integration/redis-budget.test.ts` fail if a tick starts costing more per run again.
- Supabase was considered and not needed: the cost was how state was read, not where it is stored.
- Trade-off: `activeRunIds()` no longer returns runs newest-first (it is one cheap read).

## Classifier tail latency (found while recording the demo video)
- Timing the AI-backed reply path showed most replies take 3 to 8 s but one took 63.6 s and ended up queued: the provider (OpenRouter -> Gemini) stalls now and then. `gemini-3.8-flash` measured median 2.1 s, max 2.6 s over six calls; `gemini-3.5-flash-lite` hung once for 70 s; `gemini-2.5-flash` is not available on the owner's key (404).
- Kept `google/gemini-3.8-flash` and fixed the adapter instead: (1) one overall deadline (`classifyTimeoutMs`, 15 s) now covers every attempt, repair and hedge together, so one reply can no longer take a minute; (2) a hedged request: if the first call has not answered after `LLM_HEDGE_MS` (default 5 s) a second identical call starts and the first success wins; a fast failure (bad key) returns at once with no hedge. Quick replies cost nothing extra. Unit-tested on a scripted fetch.

## Demo video kit
- The brief requires the demo to be explained in the student's own voice, so no synthetic voice is produced. Instead: `npm run demo:video` records a SILENT screen video (real Chrome, scripted, with a visible cursor and step captions) of the app running on a local safe-mode copy (memory store, email outbox only, real AI), encodes it small with Apple's AVFoundation (no downloads), and builds a teleprompter page. `npm run demo:record` serves it on localhost, shows each narration line at its on-screen cue and records the student's microphone in sync (WAV). `npm run demo:merge -- narration.wav` muxes the voice onto the video as AAC 64 kbps and keeps the file under 10 MB.
- Narration lives in `scripts/video/script.ts` (committed as `docs/voiceover-script.md`); each line is tied to an on-screen moment and the recorder paces itself so every line gets time to be read at a calm speed. Rewording a line only needs the teleprompter rebuilt, not a re-record.
- The interactive part is recorded on a local copy because the live site sends real email; the narration says so. The live site, its docs and the GitHub repo are shown at the end.

## Manager conversation view (UX fix)
Feedback: it was not evident how a creator gets feedback or how a manager follows a conversation. The creator only ever gets email (by design); the manager had a pipeline but no per-creator thread. Added `src/core/thread.ts` (pure: merges the outbox emails and the invitation events into one oldest-first thread, plus a plain-English "what happens next"), a page `/runs/[runId]/[inviteId]`, clickable pipeline cards with the creator's latest reply, a "who sees what" panel and a "Needs the manager" list on the run page, and a "How it works" strip on the home page. No behaviour of the engine changed. Reply text shown is the stored event text (first 300 characters).

## Upload file type: trust the bytes, not the name
CSV, TSV, JSON, PDF and similar are rejected (400/422 JSON `NOT_AN_EXCEL_FILE`, nothing sent). The brief is Excel only, so CSV is deliberately not supported. The check used to go by file name and content type, which also turned away a genuine .xlsx called `roster.csv` or sent as `text/csv`. It now looks at the first bytes (`src/core/filetype.ts`): a ZIP/xlsx container is always opened; anything else with a bad name or type is rejected up front; a non-workbook called `.xlsx` is rejected when it cannot be read.

## CSV rosters (owner instruction, assumption A22)
Excel stays the documented format (the brief says so). A CSV is accepted as an extra: one flat table, one row per invitation, creator details repeated on each row (`src/core/roster-csv.ts`). It is turned into the same two row sets an Excel file gives and then goes through the same validator, so no rule is duplicated. A creator whose details differ between rows is reported (`DUPLICATE_CREATOR_ID`), never guessed. Error messages say "CSV row N" instead of naming sheets. Text that is not roster-shaped (JSON, PDF, a CSV with no known column name) is still `NOT_AN_EXCEL_FILE`.
