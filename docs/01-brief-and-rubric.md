# Brief and rubric, at a glance

The original brief and assessment-format PDFs are not published in this repo (course material); keep your local copies in `docs/source/`. The input template `Glowleaf_Input_Template.xlsx` is there. Read the PDFs if anything here seems off.

## The task
Glowleaf (DTC skincare, Mumbai) runs about 4 influencer campaigns a month, each needing 12 to 15 micro-creators. Today the brand manager emails every creator and negotiates fee by fee: about **9 days** to lock a campaign, and about **1 deal in 4** closes above the approved rate. The owner wants deals closed in **a day**, without the manager being the bottleneck.

## What gets marked (Build Submission, 100 marks, 80% of the AI mid-term)

| Part | Marks | What it means for the build |
|---|---|---|
| Link opens | 10 | Live URL loads with no error and **no login wall** |
| Case tests pass | 20 | A **script** uploads new rosters and drives replies; the app must go start to finish without breaking. Only the template and one example are shared in advance |
| Output as expected | 15 | For valid cases: right statuses, right fees, right email subjects, summary lines in the exact format |
| Exceptions as expected | 15 | Invalid, missing or edge-case inputs: the **right error or fallback**, and the app **keeps running** |
| Demo video | 20 | Short screen recording, app working end to end, **in your own voice** |
| GitHub repo | 10 | **Public**, complete code |
| Vercel deployment | 10 | Live on Vercel, running **the same code** as the repo |

**0 marks for any link that is wrong, inaccessible, or behind a login.** This applies to the app, the video, GitHub and Vercel.

## Strings a script will likely check
- Subject of escalation: `ESCALATION [INV-004]`
- Subject of summary: `Creator outreach summary`
- Summary lines: `INV-001 | CONFIRMED | 12000` / `INV-002 | DECLINED | -` / `INV-003 | NO_RESPONSE | -` / `INV-004 | ESCALATED | -`
- Every creator-facing subject starts with `[INV-xxx]`
- Bad file: manager told what is wrong, **nothing** to creators

## Dates in the schedule PDF
In-class Component Map test: 23 Nov 2026. Build due: 29 Nov 2026. Check with the course team whether these were extended.
