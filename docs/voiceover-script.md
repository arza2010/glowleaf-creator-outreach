# Voiceover script

This is what you say over the silent screen recording. Say it in your own words and your own pace; the wording below is a starting point, not a script to recite.
Times depend on each recording: run `npm run demo:video`, then open the teleprompter with `npm run demo:record`; it shows each line at its cue.

## 1. The problem

- Meet Glowleaf, a skincare brand in Mumbai. For every campaign, the manager emails each creator and negotiates fees one by one.
- It takes about nine days, and roughly one deal in four closes above the approved rate.
- This app does that outreach automatically, and it can never go above the approved maximum.

## 2. One Excel file is the input

- The manager only provides one Excel file. The Creators sheet lists each creator, with a standard fee and the maximum fee the brand has approved.
- The Invitations sheet says who is invited, for which campaign, what to deliver, the deadline, and which manager to report to.

## 3. Upload and launch

- I drop the file in and click upload.
- Twelve offers go out straight away, one per creator, each at their own standard fee.
- Every subject starts with the invite ID, so a thread is easy to find, and the creator never sees their maximum.

## 4. Fees agreed in code

- Creators reply in their own words. An AI reads each reply and turns it into structured data, but it never decides anything.
- A plain yes is confirmed at the standard fee.
- Here someone asks for ten thousand, which is above their standard but within their approved maximum, so the code agrees to it.

## 5. Never above the maximum

- Now the key rule. If a creator asks for more than the maximum, the system comes back once with the maximum, and never goes beyond it, whatever they say about their audience or other offers.
- If they still want more, it is a polite no.
- Another creator asks for too much, and gets the same single counter.
- When they accept the maximum, that is a deal.

## 6. Out-of-brief asks go to the manager

- Exclusivity is not in the brief, so the system neither agrees nor refuses.
- It emails the manager separately, with the subject ESCALATION, and the creator's exact words, and the manager decides.

## 7. Unclear replies and opt-outs

- An unclear reply gets one clarification.
- If it is still unclear, it counts as a no.
- And when someone asks to stop being emailed, they are never emailed again. That is enforced inside the email layer itself.

## 8. Silence, then one summary

- Some creators simply stay silent.
- I am moving the clock forward, so we do not wait an hour. Each silent creator gets exactly one reminder.
- Then they are marked no response, and are never contacted again.
- When everyone is resolved, the manager gets one email, with the subject Creator outreach summary, and one line per invitation, in exactly this format.

## 9. Bad files are rejected clearly

- If the file is wrong, for example a creator who is not on the list, or a missing manager email,
- the manager is told every problem at once, with the row number, and nothing is sent to any creator. The app keeps running.

## 10. Built to be trusted

- This walkthrough ran on a local copy of the same code, so no real emails were sent. The app itself is live on Vercel, with API docs and curl examples.
- The code is public on GitHub.
- The AI only reads and drafts. Code decides every fee and every email, so the worst a hostile reply can do is confirm a fee at or below the maximum, or go to the manager. Replies from a real mailbox are read over email, and over six hundred automated tests cover the rules.
