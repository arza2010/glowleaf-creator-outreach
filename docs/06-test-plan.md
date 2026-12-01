# Test plan

The marker is a script. Our tests must behave like that script. Build the tests **before** or **with** each module, never after.

## Layers

| Layer | Folder | Needs | Runs in CI | Covers |
|---|---|---|---|---|
| Unit | `tests/unit` | nothing | yes | roster parsing, validation, money parsing, engine, templates, summary, draft guard |
| Integration | `tests/integration` | memory store, fake clock, fake LLM | yes | every route, run lifecycle, concurrency, timers, idempotency |
| Eval | `tests/eval` | real `ANTHROPIC_API_KEY` | no (opt-in: `npm run eval`) | classifier accuracy on `fixtures/replies/replies.json`, draft guard hit-rate |
| Smoke | `scripts/smoke.ts` | a deployed or local URL | manual | the full flow against the real deployment |

## Fixtures
- `fixtures/rosters/valid/*` and `invalid/*`, with `fixtures/rosters/expected.json` listing the expected error and warning **codes** for each. A single parametrised test loads every file and compares to `expected.json`. **Run it with a fixed fake clock of 2026-12-01** so the `PAST_DEADLINE` warning does not start appearing on the valid files once 2026-12-15 has passed.
- `fixtures/replies/replies.json`: 46 reply cases with `context`, `reply`, expected classification and expected engine outcome. Two uses: (1) the engine test feeds the **expected classification** into `decide()` and asserts the outcome, so the engine is verified with no AI; (2) the eval feeds `reply` to the real classifier and compares to `expected.classification`.
- Regenerate with `python3 scripts/make_fixtures.py` and `python3 scripts/make_reply_cases.py`.

## Invariants (property-style tests; must hold for every case, every run)
1. A confirmed fee is never above the creator's `max_fee`.
2. No email is ever recorded to a creator after `opted_out`.
3. No email to any creator when the upload was rejected.
4. A terminal invitation never changes status.
5. The summary is sent at most once per manager per run, only when every invitation is terminal.
6. Counters never exceed: counter 1, clarification 1, reminder 1 per invitation.
7. Every creator email subject starts with `[INV-` + the invite ID + `]`.
8. The summary body has exactly one line per invitation, in sheet order, matching `^INV-\d+ \| (CONFIRMED|DECLINED|NO_RESPONSE|ESCALATED) \| (\d+|-)$` (relax the ID pattern to the real IDs in the file).
9. No draft ever contains a number outside the allowed set or a forbidden word (draft guard).
10. No route ever returns HTML or a stack trace.

## Mapping tests to marks

| Marks | Make sure these pass |
|---|---|
| Link opens (10) | `GET /` and `GET /api/health` return 200 logged out, cold; no console errors |
| Case tests (20) | upload official sample + every valid fixture, drive replies for all outcomes, reach the summary |
| Output (15) | exact subjects, exact summary lines, right fees, right statuses |
| Exceptions (15) | every invalid fixture: 422 with the right codes, **zero** emails to creators, server still healthy afterwards; bad replies; unknown invite; empty reply; reply to terminal invite; wrong content type; huge file |

## The end-to-end scenarios (integration + smoke)
Use `02_campaign_12_creators.xlsx`. Drive these replies and assert the final summary:

| Invite | Reply | Expect |
|---|---|---|
| INV-001 | "Yes!" | CONFIRMED at standard fee |
| INV-002 | "Can you do <something within max>?" | CONFIRMED at that fee |
| INV-003 | asks above max → counter → "still not enough" | DECLINED |
| INV-004 | asks above max → counter → "ok" | CONFIRMED at max |
| INV-005 | "I need exclusivity" | ESCALATED + `ESCALATION [INV-005]` email |
| INV-006 | "maybe" → "dunno" | DECLINED |
| INV-007 | "stop emailing me" | DECLINED, no email |
| INV-008 | "no thanks" | DECLINED |
| INV-009..012 | silent; advance time past reminder then final wait | NO_RESPONSE, exactly one reminder each |

Then assert the summary arrives **once**, after the last one resolves, with 12 lines.

## Robustness cases to write explicitly
- Two replies posted concurrently to different invitations in one run: both applied.
- Same upload twice: two independent runs.
- Same invite ID in two runs: reply routes to the newest incomplete run; with `run_id` it routes exactly.
- Late reply after NO_RESPONSE: ignored, no email, summary unchanged.
- Reply with 100 KB of text, with HTML, with only emoji, with a null body: no crash.
- LLM returns invalid JSON, a timeout, a 500: reply queued, retried, then escalated; no counters consumed.
- LLM draft contains a wrong number or "exclusive": template used instead.
- Email adapter throws: state still saved, outbox records the error.
- Store lock contention: the second writer waits or retries, never corrupts.
- Cold start, memory store missing in production: `/api/health` reports it clearly.

## Done means
`npm test` green, `npm run build` green, `npm run eval` shows no invariant failures and at least 95% agreement on non-borderline classification fields, `npm run smoke` green against the deployed URL, and `docs/08-submission-checklist.md` fully ticked.
