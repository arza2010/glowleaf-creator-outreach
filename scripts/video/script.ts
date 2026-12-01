// The demo narration: what YOU say. One segment per part of the demo.
// Each line is tied to a moment on screen: `mark` is the index of a recorded on-screen moment inside the segment
// (see record.ts) and `delay` shifts it, so the line appears just as that thing happens. Line 0 starts with the segment.

export interface Line {
  text: string;
  mark?: number; // which on-screen moment of this segment triggers the line (omit for the first line)
  delay?: number; // seconds after (or, if negative, before) that moment
}
export interface Segment {
  id: string;
  title: string; // caption on screen
  lines: Line[];
}

export const segments: Segment[] = [
  {
    id: "problem",
    title: "The problem",
    lines: [
      { text: "Meet Glowleaf, a skincare brand in Mumbai. For every campaign, the manager emails each creator and negotiates fees one by one." },
      { text: "It takes about nine days, and roughly one deal in four closes above the approved rate.", delay: 10 },
      { text: "This app does that outreach automatically, and it can never go above the approved maximum.", delay: 18 },
    ],
  },
  {
    id: "excel",
    title: "One Excel file is the input",
    lines: [
      { text: "The manager only provides one Excel file. The Creators sheet lists each creator, with a standard fee and the maximum fee the brand has approved." },
      { text: "The Invitations sheet says who is invited, for which campaign, what to deliver, the deadline, and which manager to report to.", mark: 0, delay: -1 },
    ],
  },
  {
    id: "upload",
    title: "Upload and launch",
    lines: [
      { text: "I drop the file in and click upload." },
      { text: "Twelve offers go out straight away, one per creator, each at their own standard fee.", mark: 1, delay: -0.5 },
      { text: "Every subject starts with the invite ID, so a thread is easy to find, and the creator never sees their maximum.", mark: 2, delay: -1 },
    ],
  },
  {
    id: "agreed",
    title: "Fees agreed in code",
    lines: [
      { text: "Creators reply in their own words. An AI reads each reply and turns it into structured data, but it never decides anything." },
      { text: "A plain yes is confirmed at the standard fee.", mark: 0, delay: -1 },
      { text: "Here someone asks for ten thousand, which is above their standard but within their approved maximum, so the code agrees to it.", mark: 1, delay: -1 },
    ],
  },
  {
    id: "max",
    title: "Never above the maximum",
    lines: [
      { text: "Now the key rule. If a creator asks for more than the maximum, the system comes back once with the maximum, and never goes beyond it, whatever they say about their audience or other offers." },
      { text: "If they still want more, it is a polite no.", mark: 1, delay: -1 },
      { text: "Another creator asks for too much, and gets the same single counter.", mark: 2, delay: -1 },
      { text: "When they accept the maximum, that is a deal.", mark: 3, delay: -1 },
    ],
  },
  {
    id: "escalate",
    title: "Out-of-brief asks go to the manager",
    lines: [
      { text: "Exclusivity is not in the brief, so the system neither agrees nor refuses." },
      { text: "It emails the manager separately, with the subject ESCALATION, and the creator's exact words, and the manager decides.", mark: 1, delay: -1 },
    ],
  },
  {
    id: "unclear",
    title: "Unclear replies and opt-outs",
    lines: [
      { text: "An unclear reply gets one clarification." },
      { text: "If it is still unclear, it counts as a no.", mark: 1, delay: -1 },
      { text: "And when someone asks to stop being emailed, they are never emailed again. That is enforced inside the email layer itself.", mark: 2, delay: -1 },
    ],
  },
  {
    id: "summary",
    title: "Silence, then one summary",
    lines: [
      { text: "Some creators simply stay silent." },
      { text: "I am moving the clock forward, so we do not wait an hour. Each silent creator gets exactly one reminder.", mark: 0, delay: -1 },
      { text: "Then they are marked no response, and are never contacted again.", mark: 1, delay: -1 },
      { text: "When everyone is resolved, the manager gets one email, with the subject Creator outreach summary, and one line per invitation, in exactly this format.", mark: 2, delay: 0 },
    ],
  },
  {
    id: "badfile",
    title: "Bad files are rejected clearly",
    lines: [
      { text: "If the file is wrong, for example a creator who is not on the list, or a missing manager email," },
      { text: "the manager is told every problem at once, with the row number, and nothing is sent to any creator. The app keeps running.", mark: 1, delay: -1 },
    ],
  },
  {
    id: "built",
    title: "Built to be trusted",
    lines: [
      { text: "This walkthrough ran on a local copy of the same code, so no real emails were sent. The app itself is live on Vercel, with API docs and curl examples." },
      { text: "The code is public on GitHub.", mark: 1, delay: -0.5 },
      { text: "The AI only reads and drafts. Code decides every fee and every email, so the worst a hostile reply can do is confirm a fee at or below the maximum, or go to the manager. Replies from a real mailbox are read over email, and over six hundred automated tests cover the rules.", mark: 1, delay: 3.5 },
    ],
  },
];

export const segmentText = (s: Segment) => s.lines.map((l) => l.text).join(" ");
export const wordCount = (s: string) => s.trim().split(/\s+/).length;
/** Seconds a segment must last so the narration fits at about 2 words per second, plus a breathing buffer. */
export const minSeconds = (s: Segment) => Math.ceil(wordCount(segmentText(s)) / 2.0) + 2;
