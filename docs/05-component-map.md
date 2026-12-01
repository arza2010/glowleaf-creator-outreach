# Component Map: Glowleaf creator outreach

For the in-class test (a one-page hand-drawn grid). The rubric asks for: six stages as columns, one row per actor with its role, one box per step in the right cell, arrows for the flow, context sources, processing kept separate from AI, and a human review gate.

Columns: **Trigger → Input → Context → Processing → AI → Output**

| Actor (role) | Trigger | Input | Context | Processing | AI | Output |
|---|---|---|---|---|---|---|
| **Manager** (brand manager) | Uploads roster file | | | | | **Decides escalations** (human gate) |
| **Roster** (Excel file) | | Creators + Invitations sheets | Std + max fee, what to deliver, deadline | | | |
| **App** (rules, code) | | Parse both sheets | Add thread history + counters | Validate, fee limit, opt-out | | Check draft, build summary |
| **AI model** (LLM) | | | | | Read reply, draft email | |
| **Email** (mail service) | Reply arrives or timer fires | | | | | Send email, subject starts `[INV-xxx]` |
| **Creator** (micro-creator) | Replies by email | Reply in own words | | | | Receives email, may reply |

## Arrows (the flow)
1. Manager uploads roster → Roster sheets (Input)
2. Roster sheets → App parses both sheets
3. Roster Context (fees, deliverables, deadline) → App adds thread history and counters
4. App Context → App Processing (validate, fee limit, opt-out)
5. App Context → AI (purple arrow in the drawn map: **context given to the AI**; note the AI is **not** given the max fee)
6. App Processing → AI (draft email / read reply)
7. AI → App **Check draft** (a second code check after the AI, before sending)
8. Check draft → Send emails → Creator
9. Check draft → Manager (escalations and the summary): **human gate** on escalations
10. Creator reply → Email trigger → App parse (loop: every reply restarts the flow)
11. Dashed red: bad file → Manager told, **nothing sent to creators**

## Where each requirement of the rubric lives
- **A** six stage columns: header row above
- **B** one row per actor with role: first column
- **C** one box per step, right cell: table cells
- **D** arrows: list above
- **E** context sources: Roster Context box and App Context box, with the arrow into the AI
- **F** processing separate from AI: validate / fee limit / opt-out sit in Processing; the AI only drafts and reads; a second check runs after the AI
- **G** human review gate: the manager decides escalations. The gate is **only** on out-of-brief cases because the owner wants the manager out of routine fees. If the marker expects a gate before every outgoing email, say so on the page and explain why.

## Likely questions to be ready for
- Why is the fee limit in code, not in the prompt? Because a prompt can be talked around by the creator; a rule cannot.
- What is the worst a hostile reply can do? Confirm at the fee already on offer (never above max) or escalate.
- Why does the AI not see the maximum fee? It cannot leak or be persuaded about a number it never receives.
- What happens if the AI is down? The reply is queued and retried, then escalated to the manager with the text. Nothing is silently treated as a no.
