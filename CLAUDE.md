# CLAUDE.md: Glowleaf creator outreach

Mid-term assessment build (MESA, AI course). **An automated script will test this app.** Read `docs/02-spec.md` before changing behaviour. Authority order: brief in `docs/source/` > `docs/02-spec.md` > other docs.

## Non-negotiables
- **Code decides, the model only reads and writes.** All fee limits, counters, statuses and recipients come from `src/core/engine.ts`. The model never sees `max_fee` or `standard_fee`.
- **Never above `max_fee`.** Never confirm a fee over it, however the creator words the reply.
- **Exact strings** (assert them in tests): `ESCALATION [INV-004]`, `Creator outreach summary`, `INV-001 | CONFIRMED | 12000`. Creator subjects start `[INV-001]`.
- **Summary body = only the lines**, in sheet order. No greeting, no signature.
- **Bad file: collect ALL errors, send NOTHING to creators**, return `422` JSON.
- **Never crash. Never return HTML or stack traces from `/api`.** Always JSON with `code` and `message`.
- **Never treat an AI failure as "no".** Queue, retry, then escalate (spec 7.1).
- **Opt-out means never email again**, enforced inside `EmailPort` too.
- **No login wall anywhere.** No secrets in the repo.
- **Production state is Redis.** Memory store is for dev/tests.

## Architecture in one breath
`src/core` is pure (no I/O, env, or SDKs). `src/ports` are the I/O edges (store, email, llm, clock). `src/services/runs.ts` wires them. Routes are thin. See `docs/03-architecture.md`.

## Commands (keep this list accurate as you build)
```
npm run dev       # local dev server
npm test          # unit + integration (no network, no API key)
npm run eval      # opt-in: real-LLM classifier eval over fixtures/replies
npm run build
npm run smoke -- <base-url>
python3 scripts/make_fixtures.py && python3 scripts/make_reply_cases.py   # regenerate fixtures
```

## Working agreements
- Tests first or alongside. Fixtures in `fixtures/` are the test data; load, do not retype.
- Commit after each green phase; log decisions in `DECISIONS.md`.
- Verify current docs before using any package, model ID, Vercel limit or Marketplace product. Pin versions.
- New assumption? Add a row to `docs/09-assumptions-and-open-questions.md`. Do not silently change a default.
- Ask the user only for credentials, account steps, or a conflict between the brief and the spec.
- Prefer boring readable code. The user must be able to explain it on camera.
