# Glowleaf build pack for Claude Code

Everything Claude Code needs to build the Glowleaf creator-outreach app (MESA Term 2 AI mid-term), pre-loaded with the spec, test data and the two runtime AI prompts.

## Use it
1. Copy this folder somewhere on your machine and open a terminal in it.
2. `git init` (Claude Code will commit after each phase).
3. Run `claude`, then paste the block from **`PROMPT.md`** as your first message.
4. Let it work through the six phases. When it asks for credentials or account steps, those are the ones in the list below.

## What is in the pack

| Path | What it is |
|---|---|
| `PROMPT.md` | The kickoff prompt to paste into Claude Code |
| `CLAUDE.md` | Rules Claude Code keeps in mind for the whole project |
| `docs/02-spec.md` | **Single source of truth** for behaviour: rules, state machine, API, validation |
| `docs/03-architecture.md` | Stack, folders, env vars, persistence, serverless timers, deploy steps |
| `docs/04-nine-checks-and-cut.md` | Nine Checks and The Cut for this brief |
| `docs/05-component-map.md` | Component Map (for the in-class test) |
| `docs/06-test-plan.md` | Test layers, invariants, end-to-end scenarios |
| `docs/07-demo-video-outline.md` | What to show in the 20-mark demo video |
| `docs/08-submission-checklist.md` | The pre-submission check, link by link |
| `docs/09-assumptions-and-open-questions.md` | Every decision the brief left open, with the risk if wrong |
| `docs/source/` | The two Mesa PDFs and the input template |
| `prompts/` | Runtime prompts for the AI classifier and email drafter, plus the JSON schema |
| `fixtures/rosters/` | 8 valid and 17 invalid Excel files plus `expected.json` |
| `fixtures/replies/replies.json` | 46 creator-reply cases with expected classification and outcome |
| `scripts/` | Fixture generators (Python) |
| `.env.example` | Environment variables |

## What only you can do
1. **Anthropic API key** for the AI steps. Put it in `.env.local` locally and in Vercel's env vars. Never commit it.
2. **GitHub**: create a **public** repo and push.
3. **Vercel**: import the repo, then turn **off** Deployment Protection / Vercel Authentication so the app opens without a login.
4. **Redis**: add the Upstash Redis integration from the Vercel Marketplace to the project.
5. **Env vars on Vercel**: see `.env.example`. Set `ENABLE_TEST_CONTROLS=true`.
6. **Test logged out**: open the live URL in a private window.
7. **Record the demo video** in your own voice using `docs/07-demo-video-outline.md`, and set it to viewable by link.
8. If you can, ask the course team the open questions at the bottom of `docs/09-...`.

## Heads-up
- The schedule PDF dates the build due 29 Nov 2026. Check you are still within an extension if that has passed.
- Replace the placeholder `manager@example.com` style addresses in your own tests with ones you control if you turn on live email.
