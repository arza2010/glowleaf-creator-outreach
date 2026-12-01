import { describe, expect, it } from "vitest";
import { extractInviteTags, looksAutomated, stripQuotedReply } from "@/core/inbound";

describe("extractInviteTags", () => {
  it("finds the invite ID in a reply subject", () => {
    expect(extractInviteTags("Re: [INV-001] Collaboration invite: Glow Serum Launch")).toEqual(["INV-001"]);
    expect(extractInviteTags("RE: Fwd: [inv-004] Our best offer for X")).toEqual(["INV-004"]);
    expect(extractInviteTags("no tag here")).toEqual([]);
    expect(extractInviteTags("[A][B-2] two")).toEqual(["A", "B-2"]);
  });
});

describe("stripQuotedReply", () => {
  it("keeps only the new text above a Gmail-style quote", () => {
    const raw = "Yes, 12000 works for me!\n\nOn Tue, 1 Dec 2026 at 11:00, Glowleaf <team@example.com> wrote:\n> Hi Riya,\n> We would love to work with you. Fee of INR 10,000.\n";
    expect(stripQuotedReply(raw)).toBe("Yes, 12000 works for me!");
  });
  it("handles a wrapped 'wrote:' line", () => {
    const raw = "Sounds good.\n\nOn Tue, 1 Dec 2026 at 11:00 AM, Glowleaf Outreach\n<team@example.com> wrote:\n> old";
    expect(stripQuotedReply(raw)).toBe("Sounds good.");
  });
  it("handles Outlook blocks and signatures", () => {
    expect(stripQuotedReply("No thanks.\r\n\r\n-----Original Message-----\r\nFrom: x\r\nSent: y")).toBe("No thanks.");
    expect(stripQuotedReply("Ok\nFrom: Glowleaf\nSent: Tuesday\nTo: me\nquoted")).toBe("Ok");
    expect(stripQuotedReply("Fine.\n-- \nRiya Kapoor\n@riya")).toBe("Fine.");
    expect(stripQuotedReply("Fine.\nSent from my iPhone")).toBe("Fine.");
  });
  it("drops quoted lines in an inline reply but keeps the creator's lines", () => {
    expect(stripQuotedReply("> Do you accept?\nYes\n> deadline?\n15 Dec is fine")).toBe("Yes\n15 Dec is fine");
  });
  it("an unquoted plain reply is untouched; empty stays empty", () => {
    expect(stripQuotedReply("  Haan, done. 10000 mein pakka.  ")).toBe("Haan, done. 10000 mein pakka.");
    expect(stripQuotedReply("")).toBe("");
    expect(stripQuotedReply("> only quote")).toBe("");
  });
});

describe("looksAutomated", () => {
  it("flags bounces, auto-submitted and bulk mail but not people", () => {
    expect(looksAutomated({ from: "mailer-daemon@googlemail.com" })).toBe(true);
    expect(looksAutomated({ from: "riya@example.com", autoSubmitted: "auto-replied" })).toBe(true);
    expect(looksAutomated({ from: "riya@example.com", precedence: "bulk" })).toBe(true);
    expect(looksAutomated({ from: "riya@example.com", xAutoreply: true })).toBe(true);
    expect(looksAutomated({ from: "riya@example.com", autoSubmitted: "no" })).toBe(false);
    expect(looksAutomated({ from: "riya@example.com" })).toBe(false);
  });
});
