# Architecture

## Stack (decided; do not re-litigate)

| Concern | Choice | Why |
|---|---|---|
| Framework | **Next.js (App Router) + TypeScript** | Vercel-native, API routes and UI in one repo |
| Excel parsing | **exceljs** | Maintained, reads cached values, handles .xlsx from a Buffer |
| Validation | **zod** | Roster rows, API bodies, classifier output |
| AI | **@anthropic-ai/sdk** | Reply classification and email drafting |
| Persistence | **Upstash Redis** via `@upstash/redis` (Vercel Marketplace) | Vercel functions are stateless, so state must live outside them |
| Email | Outbox (default) + **Resend** (optional, `EMAIL_MODE=live`) | Script cannot read a real inbox, so every email is recorded in the app |
| Tests | **vitest** | Fast, TypeScript-native |
| Styling | Plain CSS or a tiny stylesheet | UI is minimal, no component library needed |

> Before using any package, SDK model name, Vercel plan limit or Marketplace product, **check the current docs** (they change). In particular verify: the current Anthropic model IDs, Vercel function `maxDuration` and cron limits on the user's plan (Hobby cron is limited), and the current name of the Upstash/Redis integration in the Vercel Marketplace.

## Layout

```
/
  CLAUDE.md                    project memory (already in the pack)
  docs/                        spec and plans (already in the pack)
  prompts/                     runtime AI prompts (already in the pack)
  fixtures/                    test data (already in the pack)
  src/
    app/
      page.tsx                 upload + recent runs
      runs/[runId]/page.tsx    run dashboard (+ test controls)
      docs/page.tsx            API docs page
      api/
        health/route.ts
        upload/route.ts
        replies/route.ts
        tick/route.ts
        runs/route.ts
        runs/[runId]/route.ts
        runs/[runId]/outbox/route.ts
        inbound-email/route.ts   (stretch)
    core/                      PURE logic, no I/O, no env, no network
      types.ts                 Run, Invitation, Classification, Action, errors
      roster.ts                parse + normalise workbook -> RawRoster
      validate.ts              RawRoster -> { errors, warnings, roster }
      engine.ts                decide(), tick(), completion check
      summary.ts               formatSummary(), formatEscalation()
      templates.ts             deterministic email templates for all 8 kinds
      draft-guard.ts           validate LLM drafts, else fallback to template
      money.ts                 parse/format fees
    ports/                     interfaces + adapters (the I/O edge)
      store.ts                 Store interface; memory.ts; redis.ts; lock helper
      email.ts                 EmailPort; outbox.ts; resend.ts
      llm.ts                   LLMPort { classify(), draft() }; anthropic.ts; fake.ts
      clock.ts                 Clock; system + fake
    services/
      runs.ts                  orchestrates: upload, reply, tick (lock -> load -> engine -> perform actions -> save)
    lib/
      http.ts                  json responses, error wrapper, CORS
      env.ts                   typed env with defaults
  tests/
    unit/                      core/* with no mocks needed
    integration/               routes + services with memory store, fake clock, fake LLM
    eval/                      real-LLM classifier eval over fixtures/replies (opt-in)
  scripts/
    make_fixtures.py           (already in the pack)
    make_reply_cases.py        (already in the pack)
    smoke.ts                   hits a deployed URL end to end
```

## Dependency rule
`core/` imports nothing from `ports/`, `services/`, `app/`, or any SDK. Everything in `core/` is deterministic and unit-testable without mocks. `services/runs.ts` is the only place that wires core + ports together. Routes are thin: parse request, call a service, return JSON.

## The orchestration loop (services/runs.ts)

```
handleReply(run_id?, invite_id, body):
  resolve run                             (spec section 4)
  acquire run lock
    run = store.get(run)
    cls = llm.classify(body, offered_fee)     # may fail -> queue + retry (spec 7.1)
    { run', actions } = engine.decide(run, invite_id, cls, clock.now())
    for action in actions:  email.send(...) | record escalation | ...
    run'' = engine.checkCompletion(run')      # may add summary actions, set summary_sent
    perform summary actions
    store.save(run'')
  release lock
  return state
```
Rules for this loop:
- **Decide first, send second, save once.** Actions are values returned by `core`; only `services` performs them.
- If sending an email throws after state changed, record the failure on the outbox entry and continue; never lose the state change.
- The LLM call happens **inside** the lock but the lock TTL (20 s) must exceed the classify timeout + retries. If that is too tight, classify first (outside the lock, it only needs the text and the offered fee), then lock and apply. **Prefer this second shape.**
- `tick` follows the same shape per run.

## Persistence layout (Redis)

| Key | Value |
|---|---|
| `run:{run_id}` | the whole run as JSON (invitations, outbox, events, flags). One key, because it is updated together. |
| `runs:recent` | list/sorted set of recent run IDs |
| `invite:{invite_id}` | latest `run_id` containing this invite ID (for reply routing) |
| `lock:run:{run_id}` | lock token, `SET NX PX 20000`, released only by its owner |
| `clock:offset` | seconds added by test controls |
| `idem:{key}` | stored response for Idempotency-Key |

Keep keys under 200 chars, no spaces. Set a TTL (e.g. 14 days) on runs so the store does not grow forever.

## Environment variables (`.env.example` is in the pack)

| Var | Default | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | required for the AI steps |
| `LLM_MODEL` | `claude-sonnet-5-5` | verify against current docs; any Claude model that supports structured JSON output |
| `LLM_DRAFTING` | `on` | `off` = deterministic templates only |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | none | if absent, use the memory store and log a loud warning (never in production) |
| `EMAIL_MODE` | `outbox` | `live` adds real sending through Resend |
| `RESEND_API_KEY`, `EMAIL_FROM` | none | only for live mode |
| `REMINDER_AFTER_MIN` | `30` | minutes after the last outbound email |
| `FINAL_WAIT_AFTER_REMINDER_MIN` | `30` | minutes after the reminder |
| `CURRENCY_LABEL` | `INR` | used in creator emails only |
| `BRAND_NAME` | `Glowleaf` | |
| `SIGNOFF` | `Team Glowleaf` | |
| `ENABLE_TEST_CONTROLS` | `false` locally, **`true` on Vercel for the assessment** | enables `advance_seconds` and the UI simulators. Harmless here, since nothing real is at stake; document it. |
| `CRON_SECRET` | none | optional, for Vercel cron calls to `/api/tick` |

## Time-based steps on a serverless host

Vercel functions do not run in the background. Reminders and NO_RESPONSE therefore need something to wake them. Do all three:
1. **Lazy tick**: any `GET /api/runs*`, `POST /api/replies` and `POST /api/upload` runs due timers first.
2. **Explicit `POST /api/tick`**: callable by anyone (script, person, scheduler).
3. **Cron** (`vercel.json`): call `/api/tick` on the shortest schedule the user's Vercel plan allows. If the plan limits cron to daily, that is fine because 1 and 2 cover the gap, but state it in the README.

## Deployment (the user does the account steps)

Claude Code cannot log in to the user's accounts. Prepare everything so the user's steps are minimal, and write them in `README.md` in this order:
1. Create a **public** GitHub repo and push.
2. Import it in Vercel. **Turn off Deployment Protection / Vercel Authentication** for this project (a login wall scores 0).
3. Add the Upstash Redis integration from the Vercel Marketplace; confirm the env vars were injected.
4. Add `ANTHROPIC_API_KEY`, `ENABLE_TEST_CONTROLS=true`, and the timing vars.
5. Deploy. Run `npm run smoke -- https://<their-app>.vercel.app`.
6. Open the live URL in a **private window** (logged out) and complete one flow.
The Vercel deployment must run the same code as the GitHub repo: deploy from the repo's default branch, do not deploy from a local folder with the CLI.
