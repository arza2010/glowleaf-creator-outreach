# Kickoff prompt for Claude Code

Open a terminal in this folder (after `git init`), start `claude`, and paste everything inside the block below as your first message.

---

````text
You are building the Glowleaf creator-outreach system for a university mid-term assessment. It will be tested by an AUTOMATED SCRIPT, so correctness on exact formats and behaviour under bad input matter more than polish.

## Step 0. Read before you write anything
Read these files in this order, completely:
1. CLAUDE.md
2. docs/01-brief-and-rubric.md
3. docs/02-spec.md            <- single source of truth for behaviour
4. docs/03-architecture.md
5. docs/09-assumptions-and-open-questions.md
6. docs/06-test-plan.md
7. prompts/ (the two runtime AI prompts and the JSON schema)
8. fixtures/ (rosters, expected.json, replies/replies.json)
Skim docs/04 and docs/05 (the Nine Checks and Component Map; they explain WHY the design is shaped this way).
The original brief and the input template are in docs/source/. If anything contradicts, the order of authority is: the brief in docs/source > docs/02-spec.md > everything else.

## What you are building (one paragraph)
A Next.js (TypeScript) app deployed on Vercel. A brand manager uploads an Excel roster (sheets "Creators" and "Invitations", format fixed by docs/source/Glowleaf_Input_Template.xlsx). The system emails each invited creator an offer at their standard fee, reads their free-text replies with an AI classifier, agrees fees up to each creator's approved maximum (never beyond), counters once at the maximum, escalates anything the brief does not cover (exclusivity, ad reuse, other asks) to the manager, asks for clarification once, sends one reminder, honours opt-outs, and finally emails the manager ONE summary with one line per invitation ("INV-001 | CONFIRMED | 12000"). Bad files are rejected with a clear list of problems and NOTHING is sent to creators.

## Non-negotiable design rules
1. Code decides, the model only reads and writes. The AI classifies a reply into the JSON schema and drafts email bodies. All decisions (fee limits, counters, statuses, who gets emailed) are made by a pure function in src/core/engine.ts. The model is never shown max_fee or standard_fee.
2. Every AI output is validated. Invalid or failed AI output must never be treated as "no". Follow spec section 7.
3. Every email kind has a deterministic template; LLM drafts are validated by the draft guard and replaced by the template on any failure.
4. Exact strings from the brief are tested with exact assertions: subjects `ESCALATION [INV-004]` and `Creator outreach summary`; summary lines `INV-001 | CONFIRMED | 12000`; creator subjects start with `[INV-001]`.
5. The app must never crash and never return HTML errors from /api routes. Collect ALL validation errors, not just the first.
6. Production state lives in Redis (Upstash). The memory store is for local dev and tests only.
7. No auth, no login wall, anywhere.
8. No secrets in the repo. Ever.

## How to work
- Work in the phases below. After each phase: run the tests, fix failures, commit with a clear message, and append a short note to DECISIONS.md. Do not start a phase until the previous one is green.
- Write tests FIRST or alongside, never after. The fixtures in fixtures/ are your test data: load them, do not retype them.
- Keep src/core/ free of I/O, env access and SDK imports (see docs/03-architecture.md "Dependency rule").
- Before using any package, model ID, Vercel limit or Marketplace product, check the current documentation rather than relying on memory. Pin versions.
- When the spec leaves something open, use the default in docs/09 and keep going. If you must make a NEW assumption, add a row to docs/09 and mention it in your phase summary. Only stop and ask the user for: missing credentials, account steps you cannot perform, or a conflict between the brief and the spec.
- Prefer boring, readable code over clever code. The user will explain it in a demo video.

## Phases and acceptance criteria

### Phase 1. Scaffold, roster parsing, validation
- Next.js App Router + TypeScript + vitest + zod + exceljs. Scripts: dev, build, test, eval, smoke, lint.
- src/core/types.ts, roster.ts, validate.ts, money.ts per spec sections 3 and 5.
- DONE when: a parametrised test loads every file in fixtures/rosters, runs parse+validate, and the error/warning CODES equal fixtures/rosters/expected.json for all 25 files; error objects carry sheet, row, field, message; multiple_problems.xlsx reports all four problems.

### Phase 2. Decision engine, templates, summary (all pure)
- src/core/engine.ts (decide, tick, completion), summary.ts, templates.ts, draft-guard.ts per spec sections 6 and 7.2.
- DONE when: a test iterates fixtures/replies/replies.json, feeds each case's EXPECTED classification into decide() under the case's context, and asserts expected.outcome (status, fee, email kind, escalation) for every case; the ten invariants in docs/06 are asserted with property-style tests (include random classifier outputs, including hostile ones); template and summary output match the exact formats.

### Phase 3. Ports and AI
- src/ports/*: Store (memory + redis + lock), EmailPort (outbox + resend), LLMPort (anthropic + fake), Clock.
- Anthropic adapter: classify() using prompts/classify-reply.system.md and prompts/classification.schema.json with temperature 0, 15 s timeout, one repair retry, zod validation; draft() using prompts/draft-email.system.md then the draft guard. Load the prompts from the files (bundle them so they exist on Vercel).
- DONE when: unit tests with a fake LLM cover valid JSON, invalid JSON, timeout, 500, and hostile draft content; `npm run eval` (opt-in, needs ANTHROPIC_API_KEY) runs the replies fixtures through the real classifier and prints per-field agreement, listing failures; no invariant failures and at least 95% agreement on non-borderline cases. Fix the PROMPT (prompts/*.md) if the eval shows systematic misses, and note the change in DECISIONS.md.

### Phase 4. Services and API
- src/services/runs.ts (upload, reply, tick, summary dispatch) with the per-run lock and the "classify outside the lock, apply inside" shape; src/app/api/* routes exactly as in spec section 9, including multipart AND raw-body upload, field aliases (file/roster/upload; body/text/reply), run_id resolution, lazy tick, test-control advance_seconds, Idempotency-Key.
- DONE when: integration tests (memory store, fake clock, fake LLM) pass the 12-creator end-to-end scenario in docs/06, every invalid fixture (422, right codes, zero creator emails, server still healthy after), the concurrency cases, and the robustness cases listed in docs/06.

### Phase 5. UI
- Pages per spec section 10: upload, run dashboard with outbox and events, simulate-reply form and advance-time buttons (only when ENABLE_TEST_CONTROLS), docs page with curl examples. Plain, fast, readable.
- DONE when: the user can run `npm run dev`, upload fixtures/rosters/valid/02_campaign_12_creators.xlsx, simulate every outcome from the UI, and see the single summary.

### Phase 6. Deploy-readiness
- vercel.json (cron to /api/tick, function maxDuration), .env.example kept in sync, scripts/smoke.ts (uploads the official sample, posts a reply, ticks, checks the summary; takes a base URL), README.md for the repo (what it does, local run, env vars, API with curl examples, the decisions in docs/09, deploy steps from docs/03).
- Run docs/08-submission-checklist.md as far as you can WITHOUT the user's accounts, and write the remaining account steps for the user at the top of README.md as a numbered list.
- DONE when: `npm test`, `npm run build` and the local smoke test pass, and the user has a short numbered list of what only they can do (GitHub, Vercel, Upstash, API key, demo video).

## Final report
When finished, reply with: what is built, test results, what you assumed beyond docs/09, known gaps, and the user's remaining steps. Do not claim anything is verified that you did not run.
````
