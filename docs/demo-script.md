# Demo video script (about 4.5 minutes)

The brief asks for a screen recording of the app working end to end, **explained in your own voice**. This script is a set of talking points with suggested wording. Read each "Say" line once, then say it your way: short sentences, your own words, your own pace. Pause on screen changes. Mistakes are fine: just repeat the sentence and trim it later.

## Before you record (10 minutes)

1. **Build the demo rosters** (they send everything to your own inbox, so nothing bounces):
   ```bash
   npm run demo:roster -- your.address@domain.com
   ```
   This writes `.demo/glowleaf-demo-12.xlsx` and `.demo/glowleaf-demo-bad-file.xlsx`. They are gitignored.
2. **Make sure no other run is open.** The "advance time" buttons move the whole app's clock, so any other open run would fire reminders too. Check the home page: every run should say *complete*. Open runs close by themselves within about an hour (the pinger does it).
3. **Tabs, left to right:** the live app home page, your Gmail inbox, the Excel template (`docs/source/Glowleaf_Input_Template.xlsx`), the GitHub repo, and (last) `/docs` on the live app. Close everything else, silence notifications, set the browser zoom to about 110%.
4. **Record** with QuickTime (File > New Screen Recording, choose your microphone) or Loom. Do a 10 second test and play it back to check the sound.
5. After recording, **reset the app clock** (the time buttons leave an offset). Ask me, or run the reset yourself.
6. Upload to YouTube (Unlisted), Loom or Drive, set to **anyone with the link can view**, and open the link in a private window before you submit.

## The script

### 0:00 The problem (live app home page, 25 s)
**Show:** the home page hero.
**Say:** "This is Glowleaf, a skincare brand in Mumbai. They run about four influencer campaigns a month, and locking one takes around nine days because the manager emails every creator and negotiates fee by fee. About one deal in four also closes above the approved rate. I built a system that does the outreach automatically, and never goes above the approved maximum."

### 0:25 The input (the Excel template, 25 s)
**Show:** the template: the Creators sheet, then the Invitations sheet.
**Say:** "The manager only gives us one Excel file. One sheet lists the creators with their standard fee and the maximum fee the brand approved. The other sheet lists the invitations: which creator, the campaign, what to deliver, the deadline, and which manager to report to."

### 0:50 Upload and launch (home page, then the run page, 40 s)
**Show:** drag `glowleaf-demo-12.xlsx` onto the drop zone, click *Upload and start outreach*, open the run. Point at the progress ring, the pipeline board and the "Transmissions" list. Open one offer. Switch to Gmail and show the real offer email.
**Say:** "I drop the file here and click upload. Twelve offers go out immediately, one per creator, at their standard fee. Every subject starts with the invite ID, like INV-001, so each thread is easy to find. This is a real email in a real inbox. The creator sees their fee, the deliverables and the deadline, but nothing about their maximum."

### 1:30 Fees agreed in code (the console, 45 s)
**Show:** in the *Command console*, simulate these replies (pick the invitation, paste the text, *Send reply*):
- INV-001: `Yes!` → card moves to **Confirmed** at 10,000.
- INV-002: `Can you do 10000?` → **Confirmed** at 10,000 (above their 8,000 standard, below their 11,000 maximum).
**Say:** "Creators reply in their own words. An AI reads the reply and turns it into structured data, but it never decides anything. This 'Yes' is confirmed at the standard fee. Here someone asks for ten thousand, which is more than their standard but within the approved maximum, so it's agreed. The decision is made by code against the maximum, not by the AI."

### 2:15 Never beyond the maximum (45 s)
**Show:** INV-003: `I need 18000. My audience is 400k and I have other offers.` → stays *In flight*, offer becomes 16,000 (counter 1). Then `Still not enough, 18000 or nothing.` → **Declined**. INV-004: `I want 15000` → counter at 12,000, then `ok` → **Confirmed** at 12,000.
**Say:** "If someone asks for more than the maximum, the system comes back once with the maximum and never goes beyond it, whatever they say about their audience or other offers. If they still want more, it's a polite no. If they accept the maximum, that's confirmed. The AI could be talked into anything, but the code can't."

### 3:00 Things the brief doesn't cover (45 s)
**Show:** INV-005: `I need exclusivity` → **Escalated**; open the `ESCALATION [INV-005]` transmission and the Gmail copy. INV-006: `maybe`, then `dunno` → clarification email, then **Declined**. INV-007: `Please stop emailing me.` → **Declined**, no email.
**Say:** "Exclusivity isn't in the brief, so the system neither agrees nor refuses. It sends the manager a separate email with the subject ESCALATION and the creator's exact words, and the manager makes the call. An unclear reply gets one clarification, and if it's still unclear it counts as a no. And when someone asks to stop being emailed, they're never emailed again. That is enforced inside the email layer itself, as a last line of defence."

### 3:45 Silence, then the summary (45 s)
**Show:** INV-008: `No thanks`. Then click *Advance time +35 min*: reminders go out to the four silent creators. Then *Advance time +65 min*: they become **No response**, the confetti fires, and the **Final summary** panel appears. Show the same summary in Gmail.
**Say:** "Creators who don't reply get exactly one reminder, then they're marked no response and never contacted again. I'm moving the clock forward here, so we don't wait an hour. When every invitation is resolved, the manager gets one email, with the subject Creator outreach summary and one line per invitation in exactly this format."

### 4:30 Bad files (30 s)
**Show:** upload `glowleaf-demo-bad-file.xlsx` → the red list of four problems with row numbers; open the home page's run list to show no new run; optionally show the Gmail rejection notice.
**Say:** "If the file is wrong, say a creator who isn't on the list or a missing manager email, the manager is told every problem at once, with the row number. Nothing at all is sent to creators, and the app keeps running."

### 5:00 How it's built (25 s)
**Show:** GitHub repo, then the live Vercel URL, then `/docs`.
**Say:** "The code is public on GitHub and deployed on Vercel. The key design choice is that the AI only reads replies and drafts the wording. Code decides every fee and every email, so the worst a hostile reply can do is confirm a fee at or below the maximum, or go to the manager. Replies from real inboxes are read over email, state lives in Redis, and there are over six hundred automated tests, including ones that try to trick it."

(If you need to stay near 4 minutes, cut the INV-006 and INV-008 examples; the story still holds.)

## If something goes wrong while recording
- **A reply is slow:** the AI call takes a second or two. Wait for the card to move; talk through it.
- **A card didn't move as expected:** the AI occasionally words a classification differently. Just continue; everything shown is real. Or retake that segment.
- **You need to start over:** upload the roster again. Every upload is a fresh, independent run.
- **Gmail shows no email yet:** it can take a few seconds; refresh.

## Numbers worth knowing for questions
Nine days to lock a campaign; about one deal in four above the approved rate; 12 to 15 creators per campaign; summary within two hours; reminder after 30 minutes, no response after 60; one reminder, one clarification, one counter, never more.
