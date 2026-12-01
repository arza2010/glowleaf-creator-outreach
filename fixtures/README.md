# Fixtures

Regenerate everything with:
```
python3 scripts/make_fixtures.py
python3 scripts/make_reply_cases.py
```

## rosters/
- `valid/`: 8 files that must be accepted (some with warnings). Includes the official sample (`01_official_sample.xlsx`) and a 12- and 15-creator campaign.
- `invalid/`: 17 files that must be rejected with 422, the listed error codes, and **no email to any creator**.
- `expected.json`: for every file, `valid`, the expected `error_codes`, and (for valid files) expected `warning_codes` and invitation count. Compare **sets of codes**, not message text.

## replies/replies.json
46 cases. Each has a `context` (offered fee, standard, max, counters already used), the creator's `reply`, the `expected.classification` (what the AI should extract; `null` fields are not checked) and the `expected.outcome` (what the decision engine must do). Cases marked `borderline` are judgement calls: report, do not fail.

**Clock:** the roster fixtures use the deadline `2026-12-15`. Tests must use a fixed fake clock (2026-12-01) when comparing warning codes, otherwise `PAST_DEADLINE` appears after that date.
