// Creators reply BY EMAIL. These tests feed an in-memory mailbox through the same code path the IMAP poller uses.
import { beforeEach, describe, expect, it } from "vitest";
import { LlmError } from "@/ports/llm";
import { makeHarness, summaryEmails, type Harness } from "../helpers/harness";

let h: Harness;
let runId: string;
let offerId: string; // Message-ID of the offer we sent to INV-001

const quoted = (fee = "INR 10,000") => `\n\nOn Tue, 1 Dec 2026 at 11:00, Glowleaf <outreach@example.com> wrote:\n> Hi Riya,\n> We are offering a fee of ${fee} for 1 Reel and 2 Stories.\n> Please reply with a clear yes.\n`;

beforeEach(async () => {
  h = makeHarness({ withInbox: true });
  const up = await h.upload("valid/02_campaign_12_creators.xlsx");
  runId = up.json.run_id;
  offerId = (await h.run(runId)).outbox.find((e) => e.invite_id === "INV-001")!.provider_id!;
});

const emailOf = (n: number) => ["riya.kapoor", "aanya.iyer", "zoe.dsouza", "kabir.malhotra"][n - 1] + "@example.com";

describe("outbound mail carries what routing needs", () => {
  it("every email has a unique Message-ID recorded on the outbox entry", async () => {
    const run = await h.run(runId);
    const ids = run.outbox.map((e) => e.provider_id);
    expect(ids.every((x) => typeof x === "string" && x.startsWith("<"))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("routing an incoming email to the right invitation", () => {
  it("by In-Reply-To (exact), with quoted history stripped before the AI reads it", async () => {
    h.inbox.push({ from: emailOf(1), subject: "Re: [INV-001] Collaboration invite: Glow Serum Launch", text: "Can you do 12000? Then I'm in." + quoted(), in_reply_to: offerId });
    const t = await h.tick();
    expect(t.json.inbound).toMatchObject({ checked: 1, handled: 1 });
    const run = await h.run(runId);
    expect(run.invitations[0]).toMatchObject({ status: "CONFIRMED", confirmed_fee: 12000 });
    expect(h.llm.classifyCalls.at(-1)).toEqual({ reply: "Can you do 12000? Then I'm in.", offered_fee: 10000 }); // the quoted 10,000 offer never reached the AI
    expect(run.outbox.find((e) => e.kind === "confirmation")).toMatchObject({ to: emailOf(1), subject: "[INV-001] Confirmed: Glow Serum Launch" });
  });

  it("by the [INV-xxx] tag in the subject plus the sender's address", async () => {
    h.inbox.push({ from: emailOf(2), subject: "RE: [INV-002] Collaboration invite: Glow Serum Launch", text: "Yes!" });
    await h.tick();
    expect((await h.run(runId)).invitations[1]).toMatchObject({ status: "CONFIRMED", confirmed_fee: 8000 });
  });

  it("a brand-new email with no tag still works when the sender has exactly one open invitation", async () => {
    h.inbox.push({ from: emailOf(3), subject: "hello", text: "Not interested, thanks." });
    await h.tick();
    expect((await h.run(runId)).invitations[2].status).toBe("DECLINED");
  });

  it("a sender is matched case-insensitively and with display-name addresses already reduced to the address", async () => {
    h.inbox.push({ from: emailOf(4).toUpperCase(), subject: "Re: [inv-004] x", text: "ok" });
    await h.tick();
    expect((await h.run(runId)).invitations[3]).toMatchObject({ status: "CONFIRMED", confirmed_fee: 9000 });
  });

  it("someone else cannot answer for a creator: In-Reply-To of INV-001 from another address is not routed", async () => {
    h.inbox.push({ from: emailOf(2), subject: "Re: [INV-001] x", text: "Yes!", in_reply_to: offerId });
    await h.tick();
    const run = await h.run(runId);
    expect(run.invitations[0].status).toBe("AWAITING_REPLY");
    expect(run.invitations[1]).toMatchObject({ status: "CONFIRMED" }); // creator 2 has exactly one open invitation, so a tagless fallback is allowed ONLY for their own
  });

  it("mail from unknown senders, bounces, auto-responders and our own mailbox is ignored and never answered", async () => {
    const before = (await h.run(runId)).outbox.length;
    h.inbox.push({ from: "stranger@example.com", subject: "Re: [INV-001] x", text: "yes" });
    h.inbox.push({ from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)", text: "550 manager@example.com not found" });
    h.inbox.push({ from: emailOf(1), subject: "Automatic reply: [INV-001]", text: "I am away", automated: true });
    h.inbox.push({ from: "outreach@example.com", subject: "[INV-001] copy", text: "yes", automated: true }); // a copy of our own mail (carries X-Glowleaf-Kind)
    const t = await h.tick();
    expect(t.json.inbound.handled).toBe(0);
    const run = await h.run(runId);
    expect(run.outbox).toHaveLength(before); // nothing sent in response to any of it
    expect(run.invitations.every((i) => i.status === "AWAITING_REPLY")).toBe(true);
  });

  it("with the same invite ID in two runs, In-Reply-To reaches the exact (older) run", async () => {
    const second = (await h.upload("valid/02_campaign_12_creators.xlsx")).json.run_id;
    h.inbox.push({ from: emailOf(1), subject: "Re: [INV-001] x", text: "Yes!", in_reply_to: offerId });
    await h.tick();
    expect((await h.run(runId)).invitations[0].status).toBe("CONFIRMED");
    expect((await h.run(second)).invitations[0].status).toBe("AWAITING_REPLY");
  });

  it("without In-Reply-To, the subject tag goes to the newest open run", async () => {
    const second = (await h.upload("valid/02_campaign_12_creators.xlsx")).json.run_id;
    h.inbox.push({ from: emailOf(1), subject: "Re: [INV-001] x", text: "Yes!" });
    await h.tick();
    expect((await h.run(second)).invitations[0].status).toBe("CONFIRMED");
    expect((await h.run(runId)).invitations[0].status).toBe("AWAITING_REPLY");
  });

  it("an ambiguous sender (two open invitations, no tag) is not guessed", async () => {
    await h.upload("valid/02_campaign_12_creators.xlsx"); // creator 1 now has two open invitations
    h.inbox.push({ from: emailOf(1), subject: "hi", text: "Yes!" });
    const t = await h.tick();
    expect(t.json.inbound.handled).toBe(0);
  });
});

describe("the whole story over email", () => {
  it("counter by email, accept by email, opt-out by email, escalation by email, then one summary", async () => {
    const id = (n: number) => `INV-${String(n).padStart(3, "0")}`;
    const mail = (n: number, text: string) => h.inbox.push({ from: ["riya.kapoor", "aanya.iyer", "zoe.dsouza", "kabir.malhotra", "meher.sheikh"][n - 1] + "@example.com", subject: `Re: [${id(n)}] Collaboration invite: Glow Serum Launch`, text: text + quoted() });

    mail(1, "I need 18000"); // above max 14000 -> counter
    await h.tick();
    let run = await h.run(runId);
    expect(run.invitations[0]).toMatchObject({ status: "AWAITING_REPLY", offered_fee: 14000 });
    const counter = run.outbox.find((e) => e.kind === "counter_at_max")!;
    expect(counter.to).toBe(emailOf(1));
    expect(counter.subject).toBe("[INV-001] Our best offer for Glow Serum Launch");
    expect(counter.body).toContain("INR 14,000");

    h.inbox.push({ from: emailOf(1), subject: "Re: [INV-001] Our best offer for Glow Serum Launch", text: "Fine, I'll take it." + quoted("INR 14,000"), in_reply_to: counter.provider_id });
    mail(2, "Please stop emailing me.");
    mail(3, "Yes but I'd want exclusivity for 3 months");
    await h.tick();
    run = await h.run(runId);
    expect(run.invitations[0]).toMatchObject({ status: "CONFIRMED", confirmed_fee: 14000 });
    expect(run.invitations[1]).toMatchObject({ status: "DECLINED", opted_out: true });
    expect(run.invitations[2]).toMatchObject({ status: "ESCALATED" });
    expect(run.outbox.filter((e) => e.to === emailOf(2)).map((e) => e.kind)).toEqual(["invitation"]); // never emailed again
    expect(run.outbox.filter((e) => e.kind === "escalation").map((e) => [e.to, e.subject])).toEqual([["manager@example.com", "ESCALATION [INV-003]"]]);
    expect(run.outbox.find((e) => e.kind === "escalation")!.body).toContain("Yes but I'd want exclusivity for 3 months");
    expect(run.outbox.find((e) => e.kind === "escalation")!.body).not.toContain("wrote:");

    for (let n = 4; n <= 12; n++) {
      h.inbox.push({ from: `${["kabir.malhotra", "meher.sheikh", "ishaan.nair", "tanvi.deshpande", "rohan.bhatia", "sana.qureshi", "devika.menon", "arjun.pillai", "naina.banerjee"][n - 4]}@example.com`, subject: `Re: [${id(n)}] x`, text: "no thanks" });
    }
    await h.tick();
    run = await h.run(runId);
    expect(run.complete).toBe(true);
    expect(summaryEmails(run)).toHaveLength(1);
    expect(summaryEmails(run)[0].body.split("\n").slice(0, 3)).toEqual(["INV-001 | CONFIRMED | 14000", "INV-002 | DECLINED | -", "INV-003 | ESCALATED | -"]);
  });
});

describe("the mailbox poller is safe", () => {
  it("each message is processed once, even if the same Message-ID shows up again (webhook + poller)", async () => {
    h.inbox.push({ from: emailOf(1), subject: "Re: [INV-001] x", text: "hmm", message_id: "<dup-1@mail>" });
    await h.tick();
    await h.call(h.routes.inboundPOST, new Request("http://localhost/api/inbound-email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: `Riya <${emailOf(1)}>`, subject: "Re: [INV-001] x", text: "hmm", message_id: "<dup-1@mail>" }) }));
    await h.tick();
    const run = await h.run(runId);
    expect(run.invitations[0].clarifications_sent).toBe(1);
    expect(run.invitations[0].status).toBe("AWAITING_REPLY");
    expect(run.outbox.filter((e) => e.kind === "clarification")).toHaveLength(1);
  });

  it("the cursor moves forward: a later poll does not re-read old mail", async () => {
    h.inbox.push({ from: emailOf(1), subject: "Re: [INV-001] x", text: "hmm" });
    await h.tick();
    const calls = h.llm.classifyCalls.length;
    await h.tick();
    await h.tick();
    expect(h.llm.classifyCalls.length).toBe(calls);
    expect((await h.store.getInboundCursor())?.uid).toBe(1);
  });

  it("a mailbox error is reported, does not crash, and the next tick catches up", async () => {
    h.inbox.push({ from: emailOf(1), subject: "Re: [INV-001] x", text: "Yes!" });
    h.inbox.failNext = new Error("IMAP: authentication failed");
    const t = await h.tick();
    expect(t.status).toBe(200);
    expect(t.json.inbound.error).toContain("authentication failed");
    expect((await h.store.getRun(runId))!.invitations[0].status).toBe("AWAITING_REPLY"); // not lost, not applied
    await h.tick();
    expect((await h.run(runId)).invitations[0].status).toBe("CONFIRMED");
  });

  it("an AI outage while reading mail queues the reply instead of losing it", async () => {
    h.llm.failures.push(new LlmError("http", "503", 503), new LlmError("http", "503", 503));
    h.inbox.push({ from: emailOf(1), subject: "Re: [INV-001] x", text: "Yes!" });
    await h.tick();
    let run = await h.run(runId);
    expect(run.pending_replies).toHaveLength(1);
    await h.advanceMinutes(1); // retry 2 fails
    expect((await h.store.getRun(runId))!.pending_replies[0].attempts).toBe(2);
    await h.advanceMinutes(1); // retry 3 succeeds
    run = await h.run(runId);
    expect(run.invitations[0].status).toBe("CONFIRMED");
  });

  it("with no open invitations the mailbox is not even opened", async () => {
    const quiet = makeHarness({ withInbox: true });
    const t = await quiet.tick();
    expect(t.json.inbound).toMatchObject({ note: "no open invitations" });
  });

  it("reading a run polls the mailbox lazily", async () => {
    h.inbox.push({ from: emailOf(1), subject: "Re: [INV-001] x", text: "Yes!" });
    const run = await h.run(runId); // GET -> lazy poll
    expect(run.invitations[0].status).toBe("CONFIRMED");
  });
});

describe("POST /api/inbound-email webhook", () => {
  const post = (data: Record<string, unknown>, ct = "application/json") =>
    h.call(h.routes.inboundPOST, new Request("http://localhost/api/inbound-email", { method: "POST", headers: { "content-type": ct }, body: ct.includes("json") ? JSON.stringify(data) : new URLSearchParams(data as Record<string, string>) }));

  it("processes a parsed email (JSON)", async () => {
    const r = await post({ from: `Riya Kapoor <${emailOf(1)}>`, subject: "Re: [INV-001] Collaboration invite", text: "Yes!" + quoted() });
    expect(r.json).toMatchObject({ status: "processed", invite_id: "INV-001", run_id: runId });
    expect((await h.run(runId)).invitations[0].status).toBe("CONFIRMED");
  });
  it("processes form-encoded mail with provider-style field names", async () => {
    const r = await post({ sender: emailOf(2), Subject: "Re: [INV-002] x", "body-plain": "Yes!" }, "application/x-www-form-urlencoded");
    expect(r.json.status).toBe("processed");
  });
  it("unmatched mail is acknowledged and ignored; bad requests are JSON 400s", async () => {
    expect((await post({ from: "nobody@example.com", subject: "x", text: "y" })).json).toMatchObject({ status: "ignored", handled: false });
    const bad = await post({ subject: "no sender" });
    expect(bad.status).toBe(400);
    expect(bad.json.code).toBe("INVALID_REQUEST");
    const junk = await h.call(h.routes.inboundPOST, new Request("http://localhost/api/inbound-email", { method: "POST", body: "{bad" }));
    expect(junk.status).toBe(400);
  });
});

describe("test setups with a few real inboxes (plus-aliases, Gmail dots, self-addressed)", () => {
  it("Gmail plus-aliases: offers go to tester+1@, the reply comes from tester@, and the subject tag still finds the right invitation", async () => {
    const hh = makeHarness({ withInbox: true });
    // Build a roster-like run through the store: two creators sharing one real inbox via aliases.
    const { newRun } = await import("@/core/engine");
    const { makeCreator, makeInvRow, NOW } = await import("../helpers/builders");
    const creators = [makeCreator({ creator_id: "C1", email: "tester+one@gmail.com" }), makeCreator({ creator_id: "C2", email: "tester+two@gmail.com" })];
    const invitations = [makeInvRow({ invite_id: "INV-001", creator_id: "C1" }), makeInvRow({ invite_id: "INV-002", creator_id: "C2" })];
    let run = newRun("run_alias", NOW, { creators, invitations }, []);
    run = { ...run, invitations: run.invitations.map((i) => ({ ...i, status: "AWAITING_REPLY" as const, last_outbound_at: NOW.toISOString() })) };
    await hh.store.createRun(run);

    // A reply from the base address, tagged for INV-002 only
    hh.inbox.push({ from: "tester@gmail.com", subject: "Re: [INV-002] Collaboration invite: Glow Serum Launch", text: "Yes!" });
    await hh.tick();
    const after = (await hh.store.getRun("run_alias"))!;
    expect(after.invitations.map((i) => i.status)).toEqual(["AWAITING_REPLY", "CONFIRMED"]);

    // Without a tag and with two open aliases it is ambiguous: ignored, never guessed
    const hh2 = makeHarness({ withInbox: true });
    await hh2.store.createRun(run);
    hh2.inbox.push({ from: "tester@gmail.com", subject: "hello", text: "Yes!" });
    const t = await hh2.tick();
    expect(t.json.inbound.handled).toBe(0);
  });

  it("Gmail ignores dots and googlemail.com is gmail.com", async () => {
    const { canonicalEmail } = await import("@/core/text");
    expect(canonicalEmail("Te.St.er+news@GoogleMail.com")).toBe("tester@gmail.com");
    expect(canonicalEmail("a.b@company.com")).toBe("a.b@company.com"); // dots matter outside Gmail
    expect(canonicalEmail("a+x@company.com")).toBe("a@company.com");
  });

  it("a reply typed by the same person who owns the app's mailbox is processed (only mail carrying our header is skipped)", async () => {
    const hh = makeHarness({ withInbox: true });
    const up = await hh.upload("valid/01_official_sample.xlsx");
    const run = await hh.run(up.json.run_id);
    // creator address is riya.kapoor@example.com; pretend it is also the mailbox owner replying to us
    hh.inbox.push({ from: "riya.kapoor@example.com", subject: "Re: [INV-001] x", text: "Yes!", in_reply_to: run.outbox[0].provider_id });
    await hh.tick();
    expect((await hh.run(up.json.run_id)).invitations[0].status).toBe("CONFIRMED");
  });
});
