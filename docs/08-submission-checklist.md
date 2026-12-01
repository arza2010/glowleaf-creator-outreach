# Submission checklist (tick every box, in a logged-out private window)

**Links (0 marks for any link that is wrong, not accessible, or behind a login)**
- [ ] Live app URL opens from a private window, no login, no Vercel "protected" page
- [ ] `GET <url>/api/health` returns `{"ok":true,...}`
- [ ] GitHub repo is **public** (open it in a private window)
- [ ] Vercel deployment is the **same code** as the repo's default branch (check the commit hash in Vercel against GitHub)
- [ ] Demo video opens in a private window without signing in

**Build**
- [ ] `npm test` passes
- [ ] `npm run build` passes
- [ ] `npm run smoke -- <live url>` passes against the **deployed** app
- [ ] Official sample file (`fixtures/rosters/valid/01_official_sample.xlsx`) works end to end on the live app
- [ ] Every file in `fixtures/rosters/invalid/` gives the right error code, and the outbox shows no creator emails
- [ ] Redis is connected in production (`/api/health` says `"store":"redis"`)
- [ ] `ANTHROPIC_API_KEY` is set on Vercel and **not** in the repo (search the git history too)
- [ ] `ENABLE_TEST_CONTROLS=true` on Vercel
- [ ] README has: what it does, how to run locally, env vars, API examples, the decisions in `docs/09-...`

**Contents of the repo**
- [ ] `docs/` includes the spec, Nine Checks and The Cut, and Component Map
- [ ] No `.env`, no keys, no `node_modules`, no build output

**Demo**
- [ ] Recorded in your own voice, under about 5 minutes, shows the flow in `docs/07-demo-video-outline.md`
