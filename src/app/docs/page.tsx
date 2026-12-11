import Link from "next/link";

export const metadata = { title: "API docs - Glowleaf creator outreach" };

const Code = ({ children }: { children: string }) => <pre><code>{children}</code></pre>;

export default function Docs() {
  return (
    <>
      <h1>API docs</h1>
      <p className="lead">
        No login anywhere. Every <code>/api</code> response is JSON, errors always carry <code>code</code> and <code>message</code>. Replace <code>$BASE</code> with this site&apos;s address.
      </p>

      <h2>Exact strings</h2>
      <ul>
        <li>Escalation email subject: <code>ESCALATION [INV-004]</code></li>
        <li>Summary email subject: <code>Creator outreach summary</code>, body lines like <code>INV-001 | CONFIRMED | 12000</code>, <code>INV-002 | DECLINED | -</code>, <code>INV-003 | NO_RESPONSE | -</code>, <code>INV-004 | ESCALATED | -</code></li>
        <li>Creator email subjects start with the invite ID, for example <code>[INV-001] Collaboration invite: Glow Serum Launch</code></li>
        <li>Rejected file notice to the manager: <code>Roster upload rejected</code> (nothing goes to creators)</li>
      </ul>

      <h2>GET /api/health</h2>
      <Code>{`curl $BASE/api/health
{"ok":true,"version":"abc1234","store":"redis","email_mode":"live","inbound":"imap","llm":"configured","test_controls":true}`}</Code>

      <h2>POST /api/upload</h2>
      <p>Multipart (field <code>file</code>, also <code>roster</code> or <code>upload</code>) or a raw body with an Excel or <code>application/octet-stream</code> content type. The roster is an Excel <code>.xlsx</code> (two sheets, Creators and Invitations). A <code>.csv</code> with one row per invitation is also accepted (<code>/Glowleaf_Input_Template.csv</code>). Add <code>Idempotency-Key</code> to make a retry return the same run.</p>
      <Code>{`curl -F "file=@Glowleaf_Input_Template.xlsx" $BASE/api/upload
curl -H "Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" --data-binary @Glowleaf_Input_Template.xlsx $BASE/api/upload`}</Code>
      <p>Valid file: <code>200</code></p>
      <Code>{`{"status":"started","run_id":"run_8f3k...","invitations":12,"warnings":[],"emails_sent":12,
 "run_url":"/runs/run_8f3k...","invites":[{"invite_id":"INV-001","status":"AWAITING_REPLY"}]}`}</Code>
      <p>Bad file: <code>422</code>, all problems at once, nothing sent to creators. No file or wrong type: <code>400</code>. Over 5 MB: <code>413</code>.</p>
      <Code>{`{"status":"rejected","run_id":null,"emails_sent":0,
 "errors":[{"code":"UNKNOWN_CREATOR","sheet":"Invitations","row":4,"field":"creator_id","invite_id":"INV-003",
            "message":"INV-003 (row 4) refers to creator C999, who is not on the Creators sheet. ..."}],
 "warnings":[]}`}</Code>

      <h2>POST /api/replies</h2>
      <p>Simulate a creator reply (real replies arrive by email, see below). <code>run_id</code> is optional: without it the reply goes to the newest run that contains the invite and is not complete. The text may be in <code>body</code>, <code>text</code> or <code>reply</code>; empty means unclear.</p>
      <Code>{`curl -X POST $BASE/api/replies -H "Content-Type: application/json" \\
  -d '{"run_id":"run_8f3k...","invite_id":"INV-001","body":"Can you do 12000? Then I am in."}'
{"run_id":"run_8f3k...","invite_id":"INV-001","status":"CONFIRMED","confirmed_fee":12000,
 "emails":[{"kind":"confirmation","to":"...","subject":"[INV-001] Confirmed: Glow Serum Launch"}],
 "run_complete":false,"summary_sent":false}`}</Code>
      <p>Errors: <code>404 UNKNOWN_INVITE</code>, <code>404 RUN_NOT_FOUND</code>, <code>400 INVALID_REQUEST</code>. A reply to a closed invitation returns <code>200</code> with <code>&quot;ignored&quot;: true</code>.</p>

      <h2>POST /api/tick</h2>
      <p>Runs due timers (one reminder, then NO_RESPONSE), retries unreadable replies, and reads the mailbox. Also called lazily by every read, and by cron. <code>advance_seconds</code> (or <code>advance_minutes</code>) moves the app clock forward, only when test controls are on.</p>
      <Code>{`curl -X POST $BASE/api/tick -H "Content-Type: application/json" -d '{"advance_seconds":2100}'`}</Code>

      <h2>GET /api/runs, /api/runs/:run_id, /api/runs/:run_id/outbox?invite_id=INV-001, /api/outbox</h2>
      <Code>{`curl $BASE/api/runs/run_8f3k...
curl "$BASE/api/runs/run_8f3k.../outbox?invite_id=INV-004"
curl $BASE/api/outbox        # every email recorded, across runs (includes rejection notices)`}</Code>

      <h2>Email, both ways</h2>
      <p>With <code>EMAIL_MODE=live</code> the app really sends from its mailbox and reads replies from the same mailbox. A reply is matched to its invitation by the email it answers (<code>In-Reply-To</code>), else by the <code>[INV-xxx]</code> tag in the subject plus the sender&apos;s address. Quoted history is cut away before the reply is read. Every email is also recorded in the outbox either way.</p>
      <p><code>POST /api/inbound-email</code> accepts a parsed email from any inbound provider (<code>from</code>, <code>subject</code>, <code>text</code>) as JSON or form fields.</p>

      <h2>Rules the system never breaks</h2>
      <ul>
        <li>A fee is never agreed above the creator&apos;s approved maximum, whatever the reply says.</li>
        <li>A deal exists only when a creator clearly says yes to a specific fee.</li>
        <li>Exclusivity, ad reuse or any other extra ask: the manager is told (escalation); the creator gets no reply.</li>
        <li>Unclear reply: one clarification, then treated as a no. Silence: one reminder, then NO_RESPONSE.</li>
        <li>A creator who asks not to be emailed is never emailed again.</li>
      </ul>
      <p className="small"><Link href="/">&larr; Back</Link></p>
    </>
  );
}
