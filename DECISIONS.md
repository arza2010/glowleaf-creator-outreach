# Decisions log

Newest last. Each entry: what, why.

## Pre-phase: owner changes to the stack (2026-12-01)
The owner said the grading script uploads rosters containing **real email addresses**, that the app must really email them, and that those people's replies come back **by email** to the app. The owner also has an **OpenRouter** key and no Anthropic key. This overrides docs/03 (Resend, `@anthropic-ai/sdk`) and promotes `/api/inbound-email` from stretch goal to required.

- **LLM:** OpenRouter (OpenAI-compatible `/api/v1/chat/completions`, plain `fetch`, no SDK). Default model `anthropic/claude-sonnet-5.5` (checked in OpenRouter's public model list on 2026-12-01; supports JSON `response_format`). Env: `OPENROUTER_API_KEY`, `LLM_MODEL`. The `LLMPort` interface is unchanged, so core and tests are unaffected.
- **Outbound email:** SMTP via `nodemailer` using a Gmail / Google Workspace mailbox and an App Password (`MAIL_USER`, `MAIL_APP_PASSWORD`). The owner's school domain's MX records point at Google, so a MESA mailbox is expected to work if the admin allows App Passwords. No domain or paid API needed.
- **Inbound email:** the app polls that mailbox over IMAP (`imapflow` + `mailparser`) on every tick, lazy tick and cron. Replies are routed to the exact run and invitation by (1) `In-Reply-To`/`References` matching the `Message-ID` we stored on the outbox record, (2) the `+run_xxx` plus-address tag in `Reply-To`, (3) `[INV-xxx]` in the subject plus the sender address. Anything unmatched is logged and ignored. We never reply to unmatched mail, so there are no mail loops.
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
