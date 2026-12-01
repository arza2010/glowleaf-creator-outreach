# Nine Checks and The Cut: Glowleaf creator outreach

(MESA PGP-SLE format. Every claim traces back to the brief or the template.)

## PART 1: THE NINE CHECKS – DOES THIS DESERVE TO BE BUILT?

Verdict: build, as a narrowing. Weakest check: 08, because the brief gives no build cost and no ₹ figure for the loss.

### ⚡ KILL SWITCHES – "Any No means: don't build it."

**01 Problem real? YES, on approximate figures**
*In plain English: is something actually going wrong today?*
A campaign takes about nine days to lock and the launch window is often gone by then. About one deal in four closes above the approved rate. Both numbers are given as "about", with no source.

**02 Workflow repeated? YES**
*In plain English: does this happen again and again, not just once?*
About four campaigns a month, each needing 12 to 15 creators. That is roughly 48 to 60 invitations a month (arithmetic from the brief's figures).

**03 Input available? YES, with one gap to confirm**
*In plain English: does the data exist today, and can a system get to it?*
The roster is an Excel file with a provided template (`Creators` and `Invitations` sheets). Creators are reachable by email. The invitation sheet has no exclusivity or ad-reuse field, so those asks are always outside the brief. Gap: the brief does not say which mailbox the system sends from and reads replies in.

### 📊 SIZING – "Any No means: build something smaller."

**04 Output valuable? YES**
*In plain English: is what we produce more useful than what they have now?*
Today the manager emails each creator, reads replies and negotiates fee by fee. Instead she gets separate emails only for cases that need her decision, plus one summary with a line per invitation. That targets the stated bottleneck: her involvement in every fee.

**05 Impact measurable? YES, with a limit**
*In plain English: can we say where we are now and where we want to get to?*
- Baseline: about 9 days to lock a campaign (recurring, per campaign). About 1 deal in 4 closes above the approved rate (recurring rate).
- Target: deals close "in a day" and the summary arrives within two hours of the upload. No numeric overspend target is set in the brief, but the constraint implies none above the approved maximum.

Limit: the brief does not say how long to wait for a reply or a reminder, and that wait decides whether the one-day and two-hour targets can both hold.

**08 ROI worth it? YES, on reasoning rather than numbers**
*In plain English: is the benefit worth the cost and effort?*
The brief gives no build cost and no ₹ loss. The benefit is nine days down to one, 48 to 60 hand-run email threads a month removed, and no fee above the approved maximum. The brief does not show how much overspend that avoids.

### 🚧 BOUNDARY – "Any No means: put a human exactly here."

**06 Failure risk OK? YES for fees within the approved maximum and routine replies. NO for terms outside the brief and anything above the maximum**
*In plain English: when the system is wrong, how bad is it, and will anyone notice?*
Within the maximum, the fee is bounded and every outcome appears as a line in the summary. Agreeing to exclusivity or ad reuse is a binding commitment the brief calls "the manager's call". A fee above the maximum is the failure the one-in-four baseline already shows to be costly. Both land on an outsider by email and cannot be unsent.

**07 Judgment protected? YES, with a limit**
*In plain English: does the person still make the important decisions?*
The manager decides everything outside the brief. Her fee judgment moves up front into the standard and maximum numbers on the roster. She sees confirmations only afterwards, which is what the owner asked for.

**09 Owner clear? YES, with a gap to confirm**
*In plain English: is a named person accountable for each decision?*
Every invitation carries the brand manager's email to report to, and escalations go to her. That is a role, not a name. The brief does not say who sets or owns the approved maximums.

## PART 2: THE CUT

This Cut is a narrowing, not a big removal.

**1. What the owner asked for**
The brief has no direct quote from a person. It states the owner's want like this: "The owner wants deals to close in a day, without the brand manager being the bottleneck on every fee." The implied request is for the system to run outreach from upload to summary.

**2. Killed by Check 06**
- The system agreeing to or refusing exclusivity or ad reuse. A wrong yes or no is a commitment to an outsider, so it goes to the brand manager.
- Any discretion above a creator's approved maximum, whatever the creator says about audience or other offers. It stays a hard stop, because the brief already shows overspend is the costly failure.

**3. What gets built instead**
What gets automated:
- Validating the file before anything goes out.
- Sending invitations at the standard fee.
- Reading replies written in the creator's own words.
- Agreeing to fees up to the maximum, countering once at the maximum, and a polite no beyond it.
- One clarification then treat as no, and one reminder then no response.
- Honouring opt-outs, tagging every subject with the invite ID, sending the escalation emails and the single summary.

What stays human:
- Exclusivity and ad-reuse decisions, by the brand manager.
- Setting the standard and maximum fees on the roster, by an owner the brief does not name.
- Fixing a bad file.
- Any conversation with a creator after an escalation.

**4. To the brand manager and the owner**
"The system chases every creator and closes every fee you have already approved, so you stop being the bottleneck on routine deals. You hear back once, with every invitation accounted for. We deliberately keep the out-of-brief asks with you and never let a fee go above the maximum, because a wrong yes there is a promise to an outsider that you cannot take back."

## How the Cut shows up in the code
| Cut decision | Where it is enforced |
|---|---|
| Never above max | `core/engine.ts` compares the creator's number to `max_fee`; the model never sees `max_fee` |
| Out-of-brief asks go to the manager | `engine.decide`: asks_exclusivity / asks_ad_reuse / other_ask → ESCALATED, no reply to the creator |
| Human stays in the loop where the machine is unsure | classifier failure → ESCALATED (`reply_unreadable`) |
| Opt-outs honoured | engine, plus a last-line check inside `EmailPort` |
