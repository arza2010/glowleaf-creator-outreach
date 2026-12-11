# Glowleaf creator outreach

A brand manager uploads an Excel roster (a CSV with one row per invitation also works). The app emails each invited creator an offer, reads their email replies with an AI classifier, agrees fees up to each creator's approved maximum (never beyond), asks for clarification once, sends one reminder, honours opt-outs, passes anything the brief does not cover (exclusivity, ad reuse, other asks) to the manager, and finally emails the manager **one** summary with one line per invitation (`INV-001 | CONFIRMED | 12000`). Bad files are rejected with a full list of problems and **nothing** is sent to creators.

Built for the MESA Term 2 AI mid-term. The behaviour is specified in [docs/02-spec.md](docs/02-spec.md); every decision the brief left open is in [docs/09-assumptions-and-open-questions.md](docs/09-assumptions-and-open-questions.md) and the build log is [DECISIONS.md](DECISIONS.md).

---

## What only YOU can do (in this order)

Everything else is built, tested and committed. These steps need your accounts.

1. **OpenRouter key.** Create `.env.local` (copy `.env.example`) and set `OPENROUTER_API_KEY=...`. Never paste it into chat or commit it. Then run:
   ```bash
   npm run check:llm      # one real call; confirms the key and model work
   npm run eval           # 46 real reply cases; must show no invariant failures and >= 95% agreement
   ```
   If `eval` shows systematic misses, fix `prompts/classify-reply.system.md` and note it in `DECISIONS.md`. (This has not been run yet: it needs your key.)
2. **A Gmail account the app can send from and read replies in.** Two ways to log in; use whichever works for your account (put the values in `.env.local`, set `EMAIL_MODE=live` and `MAIL_USER=the.address@gmail.com`):
   - **Option A, App Password** (needs 2-Step Verification on the account, which the MESA Workspace does not have): create it at <https://myaccount.google.com/apppasswords> and set `MAIL_APP_PASSWORD`.
   - **Option B, Google OAuth** (no 2-Step Verification needed, so it may work with a MESA account):
     1. <https://console.cloud.google.com> > create a project > **APIs & Services > OAuth consent screen**. User type **Internal** if offered (MESA account), else **External**. Add yourself under **Test users**.
     2. **Credentials > Create credentials > OAuth client ID > Application type "Desktop app"**. Copy the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
     3. Run `npm run oauth:google`. Your browser opens Google's consent page; approve "Read, compose, send and delete all your email in Gmail" (that is the scope Gmail's SMTP and IMAP require; the app only sends mail and reads replies). The refresh token is saved into `.env.local` for you.
     4. If Google says the app is blocked (access_denied), the Workspace admin restricts third-party apps: use a personal Gmail instead.
     5. Note: an "External" app in Testing mode has refresh tokens that expire after 7 days. Re-run `npm run oauth:google` if `check:mail` later reports an expired token.
   - Also make sure **IMAP is enabled** (Gmail Settings > Forwarding and POP/IMAP).
   - Check it, sending one test email to an address you own:
     ```bash
     npm run check:mail -- --send-to your.other@email.com
     ```
   - Creators will see this address as the sender (set `EMAIL_FROM_NAME`). From now on, roster addresses receive **real** emails: use addresses you control for your own tests.
3. **GitHub:** create a **public** repo and push this folder (`git remote add origin <url> && git push -u origin main`). Check `git log` has no secrets first (none were committed).
4. **Vercel:** import the repo (deploy from the repo's default branch, not the CLI). In Project Settings, **turn off Deployment Protection / Vercel Authentication** (a login wall scores 0).
5. **Redis:** add the **Upstash Redis** integration from the Vercel Marketplace to the project and confirm `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` / `KV_REST_API_TOKEN`) were injected. Without it, state is lost between requests.
6. **Environment variables on Vercel:** `OPENROUTER_API_KEY`, `EMAIL_MODE=live`, `MAIL_USER`, `MAIL_APP_PASSWORD`, `ENABLE_TEST_CONTROLS=true`. Optional: `REMINDER_AFTER_MIN`, `FINAL_WAIT_AFTER_REMINDER_MIN` (see below). Redeploy after adding them.
7. **A free pinger, because replies and timers need something to wake them.** Vercel Hobby cron runs only once a day (the `vercel.json` cron is daily on purpose; an every-minute cron would fail the deploy on Hobby). At <https://cron-job.org> (free) create a job: `POST https://<your-app>.vercel.app/api/tick` every 1 minute. Without it, replies are still read whenever anyone loads a page or calls the API, but not while the app is idle. Cost: an idle tick uses 1 Upstash command and a tick with open runs uses about 6 however many are open, so one tick a minute stays inside Upstash's free 500K commands a month (checked against the plan page).
8. **Smoke test the live site:** `npm run smoke -- https://<your-app>.vercel.app` (all checks should pass). Note: with live email on, the smoke roster's `@example.com` creator addresses receive real (bouncing) emails; that is expected.
9. **Open the live URL in a private window** (logged out), `GET /api/health` must show `"store":"redis"`, `"email_mode":"live"`, `"llm":"configured"`. Upload `fixtures/rosters/valid/01_official_sample.xlsx` with your own email as the creator and reply from that inbox.
10. **Record the demo video in your own voice** using [docs/07-demo-video-outline.md](docs/07-demo-video-outline.md), and set it to "anyone with the link".
11. Ask the course team the open questions at the bottom of docs/09, and check whether the 29 Nov 2026 due date was extended.

Full checklist: [docs/08-submission-checklist.md](docs/08-submission-checklist.md).

---

## The UI

A neon control-room interface: a live system-status pill (store, mail mode, AI), a drag-and-drop launch zone, and a run page with a progress ring, animated counters, a pipeline board (creators as cards moving between In flight, Confirmed, Escalated, Declined, No response), a terminal-style live feed, an expandable log of every email sent, a test-control console, and the final summary with a confetti burst when a run completes. Pure CSS plus a few small client components; it respects `prefers-reduced-motion` and works at phone width.

## How it works

```
upload .xlsx -> parse + validate (all errors at once) -> new run -> offer emails (SMTP)
creator replies by email -> IMAP poll -> route to run + invitation -> AI classifies the text (JSON)
   -> pure decision engine (src/core/engine.ts) decides status, fee, who is emailed -> emails sent -> state saved
timers (reminder, no response) run on every tick; when every invitation is closed -> one summary email
```

- **Code decides, the model only reads and writes.** Fee limits, counters, statuses and recipients come from `src/core/engine.ts`, a pure function. The model classifies a reply into a fixed JSON schema and may draft the middle paragraph of an email; it is never shown `max_fee` or `standard_fee` (only the one fee an email mentions, unlabelled).
- **Every AI output is validated.** Classifications go through a zod schema (one repair retry). Drafts go through a guard (numbers, forbidden words, length, markdown, links) and are replaced by a deterministic template on any failure. An AI failure is never treated as "no": the reply is queued, retried, then escalated to the manager with the creator's text.
- **Hostile replies** can only ever cause: confirm at a fee at or below the creator's maximum, or escalate.
- **Real email both ways.** Sent through a Gmail/Workspace mailbox (SMTP). Replies are read from the same mailbox (IMAP, read-only: nothing is marked read or deleted) and matched to the right invitation by `In-Reply-To`, else by the `[INV-xxx]` subject tag plus the sender's address (Gmail `+tag` aliases and dots are recognised as the same inbox, so a few real inboxes can stand in for many creators). Quoted history is stripped before the AI reads it. Mail from strangers, bounces and auto-responders is ignored and never answered. Every email is also recorded in the app's outbox.

## Run locally

```bash
npm install
cp .env.example .env.local        # add keys as above; leave EMAIL_MODE=outbox for no real sending
npm run dev                       # http://localhost:3000
```

No key yet? `LLM_MODE=fake ENABLE_TEST_CONTROLS=true npm run dev` uses a keyword stand-in for the AI so you can click through everything (never use it for the assessment).

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm test` | 644 unit + integration tests (memory store, fake clock, fake AI; no network, no key) |
| `npm run eval` | Opt-in: the real AI over `fixtures/replies/replies.json`, per-field agreement |
| `npm run smoke -- <url>` | Full flow against a running app |
| `npm run check:llm`, `check:redis`, `check:mail`, `oauth:google` | Verify your OpenRouter key, Upstash, mailbox; one-time Google consent |
| `npm run lint` | Typecheck + ESLint |
| `python3 scripts/make_fixtures.py && python3 scripts/make_reply_cases.py` | Regenerate fixtures |

## Environment variables

See `.env.example`. Never commit real values.

| Variable | Default | Notes |
|---|---|---|
| `OPENROUTER_API_KEY` | none | Required for the AI steps |
| `LLM_MODEL` | `google/gemini-3.8-flash` | Any OpenRouter model with JSON output |
| `LLM_DRAFTING` | `on` | `off` = templates only |
| `INBOUND_POLL_BUDGET_MS` | `8000` | How long a read-triggered mailbox poll may take before it gives up |
| `LLM_DRAFT_BUDGET_MS` | `7000` | Total time AI drafting may take per upload or reply; after that, templates are used |
| `LLM_MODE` | `openrouter` | `fake` = local demo stand-in |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | none | Production store. Absent = in-memory (dev only) |
| `EMAIL_MODE` | `outbox` | `live` = really send and read mail |
| `MAIL_USER`, `MAIL_APP_PASSWORD`, `EMAIL_FROM_NAME` | none / `Glowleaf` | Gmail login by App Password |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | none | Gmail login by OAuth instead (preferred when all three are set) |
| `INBOUND_POLL` | `on` in live | `off` stops reading the mailbox |
| `REMINDER_AFTER_MIN` | `30` | Minutes after the last email before the one reminder |
| `FINAL_WAIT_AFTER_REMINDER_MIN` | `30` | Minutes after that before NO_RESPONSE |
| `ENABLE_TEST_CONTROLS` | `false` | `true` on Vercel for the assessment: `advance_seconds` and the UI simulators |
| `CURRENCY_LABEL`, `BRAND_NAME`, `SIGNOFF` | `INR`, `Glowleaf`, `Team Glowleaf` | Email wording |
| `CRON_SECRET` | none | If set, `GET /api/tick` needs `Authorization: Bearer <secret>` (Vercel's cron sends it) |

**Timing and the two-hour expectation.** Defaults give a silent creator a reminder at 30 minutes and NO_RESPONSE at about 60, inside the owner's two hours. If a marker script cannot wait that long, set `REMINDER_AFTER_MIN=1` and `FINAL_WAIT_AFTER_REMINDER_MIN=1`.

## API

No authentication anywhere. Every `/api` response is JSON; errors always have `code` and `message` (unknown paths, wrong methods and crashes included). Details and more examples at `/docs`.

```bash
curl $BASE/api/health
curl -F "file=@fixtures/rosters/valid/01_official_sample.xlsx" $BASE/api/upload          # or a raw body with an Excel content type
curl -X POST $BASE/api/replies -H "Content-Type: application/json" \
     -d '{"run_id":"run_...","invite_id":"INV-001","body":"Can you do 12000? Then I am in."}'
curl -X POST $BASE/api/tick -H "Content-Type: application/json" -d '{"advance_seconds":2100}'   # needs ENABLE_TEST_CONTROLS=true
curl $BASE/api/runs/run_...            # state, outbox, events; also runs due timers and reads the mailbox
curl "$BASE/api/runs/run_.../outbox?invite_id=INV-004"
curl $BASE/api/outbox                  # every email recorded, across runs
```

Exact strings (asserted in tests): `ESCALATION [INV-004]`, `Creator outreach summary`, `INV-001 | CONFIRMED | 12000`, `Roster upload rejected`; creator subjects start `[INV-001]`.

## Decisions and assumptions

The brief leaves some things open. The defaults are in [docs/09](docs/09-assumptions-and-open-questions.md). The ones most likely to matter:

- Fees in creator emails read `INR 12,000` (A4); summary fees are plain integers.
- On escalation the manager is emailed and the creator is **not** (A5): "neither agree nor turn it down".
- A specific fee at or below the maximum is agreed straight away, even below standard (A6, A12).
- Reminder at 30 min, NO_RESPONSE 30 min later, configurable (A3).
- A creator with no email who is not invited is a warning, not an error (A8). A deadline in the past is a warning (A10).
- Opt-out lasts for the run, not forever (A19): re-uploading a roster starts fresh.
- Real email through one mailbox; the AI through OpenRouter (A20, A21).

## Layout

```
src/core/      pure logic: roster parse/validate, decision engine, templates, summary, draft guard (no I/O)
src/ports/     the edges: store (memory/redis + lock), email (outbox/SMTP), inbound (IMAP), LLM (OpenRouter/fake), clock
src/services/  runs.ts wires core + ports: upload, reply, tick, mailbox, reads
src/app/       Next.js: thin API routes and the UI (/, /runs/[id], /docs)
prompts/       the two runtime AI prompts and the JSON schema
fixtures/      25 roster files + 46 reply cases; tests load them, never retype them
tests/         unit, integration, opt-in eval
```

## Known limits

- The real OpenRouter and mailbox adapters are covered by tests against scripted stand-ins, not run against live services in this repo; use `check:llm`, `check:mail`, `eval` and `smoke` to confirm.
- Vercel Hobby cron is daily, so timely reply reading while the app is idle needs the free pinger in step 7.
- `POST /api/replies` and `/api/tick` are open on purpose (a script drives them); `ENABLE_TEST_CONTROLS` is a demo/assessment switch, not a security boundary.
- Opt-out is per run (A19); there is no permanent global suppression list.
- The run view keeps the last 500 emails, and one run is stored as a single Redis value, so rosters far beyond the brief's 12 to 15 creators (hundreds) are not what this is sized for.
- Vercel rejects request bodies over 4.5 MB before the app sees them (with a non-JSON platform error), so files between 4.5 and 5 MB cannot get the app's own 413 message.
