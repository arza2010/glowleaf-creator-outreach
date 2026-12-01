---
description: Run the submission preflight (docs/08-submission-checklist.md) as far as possible without the user's accounts
---
Work through docs/08-submission-checklist.md.

1. Run `npm test` and `npm run build`. Report failures and fix them.
2. Start the app locally and run `npm run smoke -- http://localhost:3000`.
3. For every file in fixtures/rosters/invalid/, upload it and confirm a 422 with the codes in fixtures/rosters/expected.json, an empty creator outbox, and that GET /api/health still returns ok afterwards.
4. Search the working tree AND git history for secrets (ANTHROPIC_API_KEY values, tokens, .env files). Report any hit.
5. Check README.md contains the numbered "what only you can do" list.
6. Print the checklist with each item marked DONE (you verified it), NOT DONE, or USER (needs the user's accounts). Never mark something DONE that you did not run.
