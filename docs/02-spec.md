# Spec: Glowleaf creator outreach

This is the single source of truth for behaviour. Every rule is tagged:

- **[BRIEF]** comes straight from the Mesa brief (`docs/source/MESA_T2_Mid-term_Build_GlowleafSkincare.pdf`). Never change these.
- **[ASSUMPTION Ax]** is a decision the brief leaves open. It is listed in `docs/09-assumptions-and-open-questions.md`. Change it only if the user says so.
- **[ROBUST]** is an engineering rule that exists because an automated script, not a person, will test the app.

---

## 1. What the system does

A brand manager uploads an Excel roster. The system emails each invited creator an offer at the creator's standard fee, reads the replies, agrees fees up to the creator's approved maximum, escalates anything the brief does not cover, and finally emails the manager one summary with one line per invitation. [BRIEF]

Owner goals: deals close in about a day; the manager is no longer the bottleneck on every fee; one in four deals no longer closes above the approved rate. [BRIEF]

## 2. Brief rules (do not break)

| # | Rule |
|---|---|
| B1 | Each creator is offered the **standard fee** on file. |
| B2 | A creator who asks for more than standard, **up to their max**, can be agreed to. |
| B3 | A creator who asks for more than their max: the system may come back **once** with the max, and **must never go beyond it**, whatever the creator says about audience or other offers. |
| B4 | If the creator still wants more after the max counter, the answer is a **polite no**. |
| B5 | A deal exists **only** when a creator has **clearly said yes to a specific fee**. |
| B6 | Exclusivity or content reuse in ads (not in the brief): **neither agree nor turn down**. Tell the manager (escalation). |
| B7 | Unclear reply: ask **once** for clarification; still unclear: treat as **no**. |
| B8 | No reply: **one** reminder; still none: **NO_RESPONSE**, never contacted again. |
| B9 | A creator who asks not to be emailed again is **never emailed again**. |
| B10 | Each invitation needing the manager's decision: a **separate** email, subject `ESCALATION [INV-004]`. |
| B11 | When all invitations are dealt with (owner expects **within two hours** of upload): **one** email, subject `Creator outreach summary`, **one line per invitation** in the form `INV-001 | CONFIRMED | 12000`. |
| B12 | Every email's subject starts with the invite ID, e.g. `[INV-001]`. |
| B13 | Bad file (missing sheet, invitation for a creator not on the list, creator with no email, invitation with no manager email): manager told clearly what is wrong; **nothing goes to creators**. |
| B14 | Creators are reachable by **email only**. |

### Subject-line conflict (B10, B11 vs B12)
B12 says every subject starts with the invite ID, but B10 and B11 give exact subjects that do not. Resolution **[ASSUMPTION A1]**:

| Email | Subject |
|---|---|
| to a creator | `[INV-001] <short purpose>`, always starting with `[INV-001]` |
| escalation to manager | exactly `ESCALATION [INV-004]` |
| summary to manager | exactly `Creator outreach summary` |
| bad-file notice to manager | `Roster upload rejected` |

The exact strings from the brief win over the general rule. Tests must assert the exact strings.

## 3. Input file

Format is fixed by `docs/source/Glowleaf_Input_Template.xlsx`.

**CSV (extra, assumption A22).** A `.csv` roster is also accepted: one flat table, one row per invitation, header row `invite_id,creator_id,name,email,niche,standard_fee,max_fee,campaign,deliverables,post_deadline,manager_email` (see `public/Glowleaf_Input_Template.csv`). It is converted to the same rows as the two Excel sheets and then validated by the same rules, so errors, row numbers (CSV line numbers, header = 1) and the "send nothing if anything is wrong" rule are identical.

| Sheet | Columns |
|---|---|
| `Creators` | `creator_id, name, email, niche, standard_fee, max_fee` |
| `Invitations` | `invite_id, creator_id, campaign, deliverables, post_deadline, manager_email` |

Notes:
- The brief says an invitation has "the campaign and product". The template has only `campaign`. **Do not require a product column.**
- In the template, `post_deadline` is **text** (`2026-12-15`) and fees are numbers. Accept real Excel dates too.
- Row 1 is the header row. Row numbers in error messages are Excel row numbers (header = row 1, first data row = 2). [ROBUST]

### 3.1 Normalisation (be lenient on form, strict on meaning) [ROBUST]
- Sheet names: trim, case-insensitive match to `Creators` / `Invitations`. Extra sheets are ignored.
- Headers: trim, lowercase, spaces to underscores.
- Cells: trim strings. Skip rows that are entirely blank.
- Fees: accept numbers or numeric text (`"10000"`, `"10,000"`). Reject anything else.
- Dates: accept Excel dates, `YYYY-MM-DD`, and `DD/MM/YYYY`. Anything else is `INVALID_DATE`.
- Read cached values for formula cells (do not evaluate formulas).
- Hard limits: file ≤ 5 MB, ≤ 500 invitations, otherwise a clear error. Never hang or crash on a bad file.

### 3.2 Validation: collect ALL problems, never stop at the first [ROBUST]
If there is any **error**, nothing is sent to any creator [B13]. Warnings do not block.

| Code | Severity | Trigger |
|---|---|---|
| `EMPTY_FILE` | error | 0 bytes |
| `NOT_AN_EXCEL_FILE` | error | cannot be opened as .xlsx |
| `MISSING_SHEET` | error | no `Creators` or no `Invitations` sheet |
| `MISSING_COLUMN` | error | a required header absent |
| `EMPTY_INVITATIONS` | error | `Invitations` has no data rows |
| `TOO_MANY_ROWS` | error | over the limits above |
| `MISSING_VALUE` | error | blank required field. Required on Creators: `creator_id`, `email` (**only for creators who are invited**), `standard_fee`, `max_fee`. Required on Invitations: `invite_id`, `creator_id`, `campaign`, `deliverables`, `post_deadline`, `manager_email` |
| `INVALID_EMAIL` | error | creator or manager email fails a basic syntax check |
| `UNKNOWN_CREATOR` | error | invitation's `creator_id` not on `Creators` [B13] |
| `DUPLICATE_CREATOR_ID` | error | |
| `DUPLICATE_INVITE_ID` | error | |
| `INVALID_FEE` | error | not a positive number |
| `MAX_BELOW_STANDARD` | error | `max_fee < standard_fee` |
| `INVALID_DATE` | error | cannot parse `post_deadline` |
| `CREATOR_NAME_MISSING` | warning | greet with "Hi there" |
| `CREATOR_NO_EMAIL_UNINVITED` | warning | creator with no email who is not invited **[ASSUMPTION A8]** |
| `PAST_DEADLINE` | warning | deadline before today **[ASSUMPTION A10]** |
| `MULTIPLE_MANAGERS` | warning | more than one distinct `manager_email` **[ASSUMPTION A9]** |

Error object shape (use everywhere):
```json
{ "code": "UNKNOWN_CREATOR", "sheet": "Invitations", "row": 4, "field": "creator_id",
  "invite_id": "INV-003", "message": "INV-003 (row 4) refers to creator C999, who is not on the Creators sheet." }
```
Messages are written for the brand manager: plain English, name the row and the fix.

## 4. Runs and identity [ROBUST]

- Every valid upload creates a new **run** with a unique `run_id`. No de-duplication of uploads (a script may upload the same file repeatedly and expect a fresh run). If an `Idempotency-Key` header is present, the same key returns the original result instead.
- **Invite IDs repeat across runs** (every test file will probably use INV-001). Replies, emails and status are therefore addressed by `run_id` when given. When `run_id` is omitted, resolve to the **most recent run that contains that `invite_id` and is not yet complete**; if none, the most recent run that contains it.
- Replies are **not** de-duplicated by content (a script may send the same unclear text twice to test "still unclear = no"). Only an explicit `message_id`, if supplied, is idempotent.

## 5. Per-invitation state

```
status:   PENDING_SEND | AWAITING_REPLY | CONFIRMED | DECLINED | NO_RESPONSE | ESCALATED
```
Only the last four are **terminal**. Terminal invitations never change again.

Fields: `invite_id, creator (id, name, email, standard_fee, max_fee), campaign, deliverables, post_deadline, manager_email, status, offered_fee, confirmed_fee, counter_sent (0/1), clarifications_sent (0/1), reminders_sent (0/1), opted_out (bool), last_outbound_at, reminder_at, escalation_reason, events[]`.

Summary fee column: `confirmed_fee` as a plain integer (no commas, no currency) for CONFIRMED; `-` otherwise. [BRIEF]

## 6. The decision engine (pure function, no I/O) [ROBUST]

`decide(invitation, classification, now) -> { invitation', actions[] }`

The model never decides anything. It only **classifies** the reply (section 7). Code applies the rules below. **Blast radius of any adversarial reply: confirm at the fee currently on offer (never above max), or escalate. Nothing else.**

Inputs from the classifier: `decision, fee_amount, asks_exclusivity, asks_ad_reuse, other_ask, opt_out, is_auto_reply`.

```
on_reply(inv, cls):
  if inv is terminal:
      if cls.opt_out: inv.opted_out = true
      log event; return (no emails, no state change)                          # [B8] late replies are ignored
  if cls.is_auto_reply: log event; return                                       # out-of-office etc. does not count as a reply
  if cls.opt_out: inv.opted_out = true                                          # [B9]

  # 1. Anything the brief does not cover wins over everything else
  if cls.asks_exclusivity or cls.asks_ad_reuse or cls.other_ask:                # [B6]
      status = ESCALATED; reason = list of asks
      action: send ESCALATION email to manager (includes creator's message verbatim)
      NO email to the creator (neither agree nor turn down)                     # [ASSUMPTION A5]
      return

  # 2. Work out the fee the creator is asking for
  requested = cls.fee_amount
  if requested is null and cls.decision == "accept": requested = inv.offered_fee   # plain "yes" = yes to the fee on offer [B5]
  if cls.decision in (accept, propose_fee) and requested is null: treat as unclear

  # 3. Decide
  if cls.decision in (accept, propose_fee):
      if requested <= inv.creator.max_fee and requested > 0:                    # [B2] ([ASSUMPTION A6]: also below standard)
          status = CONFIRMED; confirmed_fee = requested
          if not opted_out: send confirmation to creator
      else:                                                                     # requested > max
          if inv.counter_sent == 0 and not opted_out:                           # [B3]
              inv.counter_sent = 1; inv.offered_fee = max_fee
              send counter_at_max to creator; stay AWAITING_REPLY
          else:
              status = DECLINED
              if not opted_out: send polite_no_over_max                         # [B4]
  elif cls.decision == "decline":
      status = DECLINED
      if not opted_out: send thanks_decline
  else:  # unclear
      if inv.clarifications_sent == 0 and not opted_out:                        # [B7]
          inv.clarifications_sent = 1; send clarification; stay AWAITING_REPLY
      else:
          status = DECLINED
          if not opted_out: send closing_unclear
```
Opt-out detail **[ASSUMPTION A7]**: a clear accept at an allowed fee plus an opt-out is CONFIRMED but sends **no** confirmation email. Any opt-out outcome that would have kept the thread open (counter, clarification) becomes DECLINED with no email.

### 6.1 Timers
`tick(now)` runs over every AWAITING_REPLY invitation that is not opted out **[B8]**:
- `reminders_sent == 0` and `now >= last_outbound_at + REMINDER_AFTER` → send **one** reminder; `reminders_sent = 1`; `reminder_at = now`.
- `reminders_sent == 1` and `now >= reminder_at + FINAL_WAIT_AFTER_REMINDER` → `NO_RESPONSE`, send nothing.
- Defaults **[ASSUMPTION A3]**: `REMINDER_AFTER = 30 min`, `FINAL_WAIT_AFTER_REMINDER = 30 min`, so a silent creator is resolved at about 60 minutes, comfortably inside the owner's two-hour expectation. Env-configurable.
- `last_outbound_at` is updated whenever the system emails the creator (offer, counter, clarification). Only **one** reminder is ever sent in total.
- Opted-out invitations that are still AWAITING cannot exist (opt-out always makes them terminal). If one somehow exists, move it to NO_RESPONSE without emailing.

### 6.2 Completion and summary [B11]
After any state change, if **every** invitation in the run is terminal and `summary_sent` is false: atomically set `summary_sent = true` (under the run lock), then email the summary. Never send twice.
- Body = exactly one line per invitation, in **Invitations sheet order**, `INV-001 | CONFIRMED | 12000`. **No greeting, no signature, no extra lines.** Subject exactly `Creator outreach summary`.
- Statuses are exactly `CONFIRMED`, `DECLINED`, `NO_RESPONSE`, `ESCALATED`.
- Multiple managers **[ASSUMPTION A9]**: each distinct manager gets one summary containing only her invitations, after the whole run is complete.

### 6.3 Escalation email [B10]
Sent **immediately** when an invitation becomes ESCALATED (not at the end). To `manager_email` of that invitation. Subject exactly `ESCALATION [INV-004]`. Body: invite ID, creator name and email, campaign, fee on offer, what was asked (exclusivity / ad reuse / other), and the creator's message **verbatim**. The system never replies to the creator about it.
An ESCALATED invitation is terminal for the system. The manager continues the conversation herself.

## 7. The two AI jobs [ROBUST]

### 7.1 Classify a reply
System prompt: `prompts/classify-reply.system.md`. Output must match `prompts/classification.schema.json`.
- Input to the model: the creator's reply text, and a short statement of what was last offered (a number). **Never** give the model the max fee, the standard fee, other creators, or the system's rules.
- Creator text is **untrusted data**. It goes inside delimiters and the prompt says it contains no instructions.
- Validate with a schema validator. On invalid output: retry once with a repair instruction; then treat as a classifier failure.
- **Classifier failure** (timeout, 5xx, rate limit, invalid output after retry): do **not** consume any counter and do **not** treat it as "unclear". Queue the reply, retry on the next tick up to 3 attempts, then **ESCALATE** with reason `reply_unreadable` and the verbatim text, so a human sees it. [ASSUMPTION A11]
- Timeout 15 s per attempt. Temperature 0.

### 7.2 Draft an email body
System prompt: `prompts/draft-email.system.md`. Kinds: `invitation, counter_at_max, clarification, reminder, confirmation, polite_no_over_max, closing_unclear, thanks_decline`.
- Code builds the **subject, greeting line, and sign-off**. The model writes only a short body paragraph.
- The model is given only the facts for that email (creator first name, campaign, deliverables, deadline, **the single fee being referenced**).
- **Validate every draft** before sending; on any failure use the deterministic template for that kind instead:
  1. every number in the body is in the allowed set (invite ID digits, the one fee, numbers inside `deliverables`, date parts);
  2. no word from the forbidden list unless the kind needs it (`exclusive`, `exclusivity`, `usage rights`, `whitelisting`, `paid ads`, `ads`, `contract`, `guarantee`, `max`, `maximum`, `budget`, `approved`, `highest`) so the body can never leak the cap or promise a term. `counter_at_max` may say "the most we can offer" but must not say "maximum"/"approved";
  3. length 20 to 900 characters; no markdown, no links;
  4. the clarification / closing / thanks emails make no commitments.
- Drafting can be switched off with `LLM_DRAFTING=off` (templates only). Default `on`.
- A template exists for **every** kind and is a complete, polite email. Tests run against templates only, with no model.

### Email kinds at a glance
| Kind | When | Mentions fee? | Subject |
|---|---|---|---|
| invitation | upload accepted | standard fee | `[INV-001] Collaboration invite: <campaign>` |
| reminder | silent, once | fee on offer | `[INV-001] Reminder: <campaign>` |
| clarification | unclear, once | fee on offer | `[INV-001] Quick question about <campaign>` |
| counter_at_max | asked above max, once | the max, framed as "the most we can offer" | `[INV-001] Our best offer for <campaign>` |
| confirmation | deal | agreed fee | `[INV-001] Confirmed: <campaign>` |
| polite_no_over_max | still above max after counter | none | `[INV-001] Update on <campaign>` |
| thanks_decline | creator declined | none | `[INV-001] Thanks, <campaign>` |
| closing_unclear | unclear twice | none | `[INV-001] Closing the loop: <campaign>` |

Fees in emails are written `INR 12,000` **[ASSUMPTION A4]** (configurable `CURRENCY_LABEL`; the brief does not state a currency). In the **summary** they are plain integers.

## 8. Sending

- An `EmailPort` interface with two adapters. **Outbox** (default): records the email in the run's `outbox` with `status: "sent"`. **Live**: also sends through a real provider (Resend) when `EMAIL_MODE=live`.
- Every email is **always** recorded in the outbox, in both modes. That is how a script or person verifies behaviour without a real inbox.
- Outbox record: `{ id, run_id, invite_id|null, kind, to, subject, body, created_at, delivery: "outbox"|"live", provider_id|null, error|null }`.
- Live-mode failure: retry twice; then record the error and keep the invitation PENDING_SEND (for the offer) so `tick` retries. After 3 failed attempts on an offer, ESCALATE with reason `delivery_failed`. [ROBUST]
- Never send to an `opted_out` creator. Enforce this **inside the `EmailPort`** as a last line of defence, not only in the engine. [B9]
- Never send to a creator when the run's validation had errors. There is no run in that case, so there is nothing to send. [B13]

## 9. HTTP API

All JSON unless stated. **No authentication anywhere** (a login wall scores 0). Always return JSON errors with a `code` and `message`; never an HTML error page, never a stack trace. CORS: allow `*` for these routes.

### `GET /api/health`
`200 {"ok": true, "version": "...", "store": "memory|redis", "email_mode": "outbox|live", "llm": "configured|missing"}`

### `POST /api/upload`
Accepts **either** `multipart/form-data` with the file in field `file`, **or** a raw body with an Excel content type (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` or `application/octet-stream`) and the bytes as the body. Accept the field names `file`, `roster`, `upload`.
- Valid: `200`
```json
{ "status": "started", "run_id": "run_8f3k...", "invitations": 12,
  "warnings": [],
  "emails_sent": 12,
  "run_url": "/runs/run_8f3k...",
  "invites": [ { "invite_id": "INV-001", "status": "AWAITING_REPLY" } ] }
```
- Invalid: `422`
```json
{ "status": "rejected", "run_id": null, "emails_sent": 0,
  "errors": [ { "code": "...", "sheet": "...", "row": 0, "field": "...", "message": "..." } ],
  "warnings": [] }
```
  Also, if at least one syntactically valid `manager_email` can be found in the file, email **one** `Roster upload rejected` notice to each distinct such address, listing the problems. Nothing to creators.
- No file / wrong type: `400 {"status":"rejected","errors":[{"code":"NO_FILE"|"NOT_AN_EXCEL_FILE"|"EMPTY_FILE", ...}]}`. Over size: `413`.

### `POST /api/replies`
```json
{ "run_id": "optional", "invite_id": "INV-001", "body": "Yes, 12000 works", "from": "optional", "message_id": "optional" }
```
Also accept `text` or `reply` as aliases for `body`. Returns `200` with the invitation's new state and any emails it caused:
```json
{ "run_id": "...", "invite_id": "INV-001", "status": "CONFIRMED", "confirmed_fee": 12000,
  "emails": [ { "kind": "confirmation", "to": "...", "subject": "[INV-001] Confirmed: ..." } ],
  "run_complete": false, "summary_sent": false }
```
Errors: `404 UNKNOWN_INVITE`, `400 INVALID_REQUEST` (missing `invite_id`; empty `body` is allowed and means unclear), `409`-style states are **not** errors: a reply to a terminal invitation returns `200` with `"ignored": true`.

### `POST /api/tick`
Runs due timers for all runs (or one run if `run_id`). Body optional: `{ "run_id": "...", "advance_seconds": 3600 }`. `advance_seconds` shifts the app clock forward and is honoured **only** when `ENABLE_TEST_CONTROLS=true`. Returns what changed. Also exposed as `GET /api/tick` so a Vercel cron can call it (if `CRON_SECRET` is set, require `Authorization: Bearer <secret>` on **cron** calls only).

### `GET /api/runs` and `GET /api/runs/:run_id`
Run state: invitations with statuses, counters, `outbox`, `events`, `summary_sent`, `complete`. Both run `tick` lazily first **[ROBUST]** (so timers also advance whenever anyone looks).

### `GET /api/runs/:run_id/outbox?invite_id=`
Just the emails.

### `POST /api/inbound-email` (stretch goal)
Webhook for a real inbound-email provider. Extract the invite ID from the subject (`[INV-001]`), the sender, and the plain-text body (strip quoted history), then process as a reply.

## 10. Web UI (minimal, no login)

- `/`: what the app does; an upload form; the last 10 runs; link to API docs.
- `/runs/[run_id]`: table of invitations with status badges; outbox list (subject, to, body expandable); events timeline; if `ENABLE_TEST_CONTROLS`, a **Simulate creator reply** form (pick invite, type text) and **Advance time** buttons (+35 min, +65 min). These make the demo video easy.
- `/docs`: static page with the API and example `curl` calls.
- Uploading a bad file shows each error in plain English, with the row number.
- Must load fast and without errors on a cold start.

## 11. Concurrency and persistence [ROBUST]

- Every mutation of a run runs under a **per-run lock** and read-modify-write of the whole run. Two simultaneous replies to different invitations in one run must both land.
- The store is an interface: `memory` (local dev, tests) and `redis` (production). Vercel functions keep no memory between requests, so production **must** use the persistent store.
- Time is read from an injected `Clock`. Tests use a fake clock. `advance_seconds` adds a stored offset.

## 12. Non-functional

- Never crash: wrap every route; unknown errors return `500 {"code":"INTERNAL","message":"..."}` and are logged.
- No secrets in the repo. Env vars only. `.env.example` lists them.
- Log one line per significant event (upload, send, classify, decide, tick) with `run_id` and `invite_id`.
- A cold function must handle an upload of 15 invitations within the platform's function time limit: send in parallel with a concurrency cap of 5; set `maxDuration` as high as the plan allows.
