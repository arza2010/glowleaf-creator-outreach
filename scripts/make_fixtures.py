#!/usr/bin/env python3
"""Regenerates every roster fixture in fixtures/rosters/ plus expected.json.

Run from the repo root:  python3 scripts/make_fixtures.py
Requires: openpyxl (pip install openpyxl)

Formats mirror docs/source/Glowleaf_Input_Template.xlsx exactly:
  sheets  : Creators, Invitations
  Creators: creator_id, name, email, niche, standard_fee, max_fee
  Invites : invite_id, creator_id, campaign, deliverables, post_deadline, manager_email
Dates are TEXT like '2026-12-15' (as in the template). Fees are numbers.
"""
import json, os, shutil
from openpyxl import Workbook
from openpyxl.styles import Font

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
ROOT = os.path.join(BASE, "fixtures", "rosters")
VALID = os.path.join(ROOT, "valid")
INVALID = os.path.join(ROOT, "invalid")
os.makedirs(VALID, exist_ok=True)
os.makedirs(INVALID, exist_ok=True)

CH = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"]
IH = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"]
MGR = "manager@example.com"
CAMPAIGN = "Glow Serum Launch"

NAMES = [
    ("Riya Kapoor", "Skincare", 10000, 14000),
    ("Aanya Iyer", "Skincare", 8000, 11000),
    ("Zoë D'Souza", "Wellness", 12000, 16000),
    ("Kabir Malhotra", "Lifestyle", 9000, 12000),
    ("Meher Sheikh", "Beauty", 15000, 20000),
    ("Ishaan Nair", "Fitness", 7000, 9500),
    ("Tanvi Deshpande", "Skincare", 11000, 15000),
    ("Rohan Bhatia", "Lifestyle", 6000, 8500),
    ("Sana Qureshi", "Beauty", 13000, 17500),
    ("Devika Menon", "Wellness", 9500, 13000),
    ("Arjun Pillai", "Fitness", 8500, 11500),
    ("Naina Banerjee", "Skincare", 14000, 18000),
    ("Vihaan Joshi", "Lifestyle", 7500, 10000),
    ("Prisha Rao", "Beauty", 10500, 14500),
    ("Kiara Fernandes", "Skincare", 12500, 16500),
]
DELIVERABLES = ["1 Reel and 2 Stories", "2 Reels", "1 Reel", "3 Stories", "1 Reel and 1 Static Post"]


def creators(n):
    rows = []
    for i in range(n):
        nm, niche, std, mx = NAMES[i]
        email = nm.lower().replace(" ", ".").replace("'", "").replace("ë", "e") + "@example.com"
        rows.append([f"C{i+1:03d}", nm, email, niche, std, mx])
    return rows


def invites(ids, mgr=MGR, start=1):
    rows = []
    for k, cid in enumerate(ids):
        rows.append([f"INV-{start+k:03d}", cid, CAMPAIGN, DELIVERABLES[k % len(DELIVERABLES)], "2026-12-15", mgr])
    return rows


def write(path, c_rows, i_rows, c_head=CH, i_head=IH, c_name="Creators", i_name="Invitations"):
    wb = Workbook()
    ws_c = wb.active
    ws_c.title = c_name
    sheets = [(ws_c, c_head, c_rows)]
    if i_name is not None:
        ws_i = wb.create_sheet(i_name)
        sheets.append((ws_i, i_head, i_rows))
    for ws, head, rows in sheets:
        ws.append(head)
        for r in rows:
            ws.append(r)
        for cell in ws[1]:
            cell.font = Font(name="Arial", bold=True)
        for width, col in zip([14, 22, 34, 14, 14, 14], "ABCDEF"):
            ws.column_dimensions[col].width = width
    wb.save(path)


expected = {}


def ok(name, warnings=(), n=None, note=""):
    expected[f"valid/{name}"] = {"valid": True, "error_codes": [], "warning_codes": list(warnings), "invitations": n, "note": note}


def bad(name, codes, note=""):
    expected[f"invalid/{name}"] = {"valid": False, "error_codes": list(codes), "note": note}


# ---------- VALID ----------
shutil.copy(os.path.join(BASE, "docs", "source", "Glowleaf_Input_Template.xlsx"), os.path.join(VALID, "01_official_sample.xlsx"))
ok("01_official_sample.xlsx", n=1, note="Official template. 1 creator, 1 invitation. Fee 10000, max 14000.")

c = creators(12)
write(os.path.join(VALID, "02_campaign_12_creators.xlsx"), c, invites([r[0] for r in c]))
ok("02_campaign_12_creators.xlsx", n=12, note="A realistic campaign: 12 creators, 12 invitations, one manager, unicode + apostrophe in a name.")

c = creators(15)
write(os.path.join(VALID, "03_campaign_15_creators.xlsx"), c, invites([r[0] for r in c]))
ok("03_campaign_15_creators.xlsx", n=15, note="Upper end of the brief (15 creators).")

c = creators(4)
i = invites([r[0] for r in c])
i[2][5] = "second.manager@example.com"
i[3][5] = "second.manager@example.com"
write(os.path.join(VALID, "04_two_managers.xlsx"), c, i)
ok("04_two_managers.xlsx", warnings=["MULTIPLE_MANAGERS"], n=4, note="Two distinct manager_email values. Each manager gets one summary with her own lines (assumption A9).")

c = creators(15)
write(os.path.join(VALID, "05_more_creators_than_invites.xlsx"), c, invites(["C002", "C005", "C011"]))
ok("05_more_creators_than_invites.xlsx", n=3, note="Roster is bigger than the campaign. Only 3 are invited.")

c = creators(5)
c[3][2] = ""
write(os.path.join(VALID, "06_uninvited_creator_without_email.xlsx"), c, invites(["C001", "C002", "C003"]))
ok("06_uninvited_creator_without_email.xlsx", warnings=["CREATOR_NO_EMAIL_UNINVITED"], n=3, note="A creator with no email who is NOT invited: warning only (assumption A8).")

c = creators(3)
c_rows = [[r[0], r[1], r[2], r[3], str(r[4]), str(r[5])] for r in c]
c_rows.insert(1, [None] * 6)
i_rows = invites([r[0] for r in c])
i_rows.append([None] * 6)
i_rows.append([None] * 6)
write(os.path.join(VALID, "07_messy_but_valid.xlsx"), c_rows, i_rows,
      c_head=[" Creator_ID ", "Name", "EMAIL", "Niche", "Standard_Fee", "Max_Fee"],
      i_head=["Invite_ID", " creator_id", "Campaign", "Deliverables", "Post_Deadline", "Manager_Email"],
      c_name="creators", i_name="INVITATIONS")
ok("07_messy_but_valid.xlsx", n=3, note="Sheet names/headers differ in case and padding, fees stored as text, blank rows. Normalise and accept.")

c = creators(3)
c[1][1] = ""
write(os.path.join(VALID, "08_creator_name_missing.xlsx"), c, invites([r[0] for r in c]))
ok("08_creator_name_missing.xlsx", warnings=["CREATOR_NAME_MISSING"], n=3, note="Missing name is only a warning: greet with 'Hi there'.")

# ---------- INVALID ----------
c = creators(3)
write(os.path.join(INVALID, "missing_sheet_invitations.xlsx"), c, [], i_name=None)
bad("missing_sheet_invitations.xlsx", ["MISSING_SHEET"], "No Invitations sheet.")

wb = Workbook()
ws = wb.active
ws.title = "Invitations"
ws.append(IH)
for r in invites(["C001", "C002"]):
    ws.append(r)
wb.save(os.path.join(INVALID, "missing_sheet_creators.xlsx"))
bad("missing_sheet_creators.xlsx", ["MISSING_SHEET"], "No Creators sheet.")

c = creators(3)
write(os.path.join(INVALID, "unknown_creator.xlsx"), c, invites(["C001", "C002", "C999"]))
bad("unknown_creator.xlsx", ["UNKNOWN_CREATOR"], "INV-003 references C999, who is not on the Creators sheet. Nothing may be sent, not even to C001/C002.")

c = creators(3)
c[1][2] = ""
write(os.path.join(INVALID, "creator_no_email.xlsx"), c, invites([r[0] for r in c]))
bad("creator_no_email.xlsx", ["MISSING_VALUE"], "Invited creator C002 has no email.")

c = creators(3)
i = invites([r[0] for r in c])
i[1][5] = ""
write(os.path.join(INVALID, "manager_no_email.xlsx"), c, i)
bad("manager_no_email.xlsx", ["MISSING_VALUE"], "INV-002 has no manager_email.")

c = creators(3)
write(os.path.join(INVALID, "missing_column_max_fee.xlsx"), [r[:5] for r in c], invites([r[0] for r in c]), c_head=CH[:5])
bad("missing_column_max_fee.xlsx", ["MISSING_COLUMN"], "Creators sheet has no max_fee column.")

c = creators(3)
write(os.path.join(INVALID, "empty_invitations.xlsx"), c, [])
bad("empty_invitations.xlsx", ["EMPTY_INVITATIONS"], "Invitations sheet has headers but no rows.")

c = creators(3)
i = invites([r[0] for r in c])
i[2][0] = "INV-001"
write(os.path.join(INVALID, "duplicate_invite_id.xlsx"), c, i)
bad("duplicate_invite_id.xlsx", ["DUPLICATE_INVITE_ID"])

c = creators(3)
c[2][0] = "C001"
write(os.path.join(INVALID, "duplicate_creator_id.xlsx"), c, invites(["C001", "C002"]))
bad("duplicate_creator_id.xlsx", ["DUPLICATE_CREATOR_ID"])

c = creators(3)
c[0][4] = "ten thousand"
write(os.path.join(INVALID, "invalid_fee_text.xlsx"), c, invites([r[0] for r in c]))
bad("invalid_fee_text.xlsx", ["INVALID_FEE"])

c = creators(3)
c[1][4], c[1][5] = 12000, 9000
write(os.path.join(INVALID, "max_below_standard.xlsx"), c, invites([r[0] for r in c]))
bad("max_below_standard.xlsx", ["MAX_BELOW_STANDARD"])

c = creators(3)
c[0][2] = "riya.kapoor.at.example.com"
write(os.path.join(INVALID, "bad_creator_email_format.xlsx"), c, invites([r[0] for r in c]))
bad("bad_creator_email_format.xlsx", ["INVALID_EMAIL"])

c = creators(3)
i = invites([r[0] for r in c])
i[0][5] = "manager-at-example"
write(os.path.join(INVALID, "bad_manager_email_format.xlsx"), c, i)
bad("bad_manager_email_format.xlsx", ["INVALID_EMAIL"])

c = creators(3)
i = invites([r[0] for r in c])
i[1][4] = "next Friday-ish"
write(os.path.join(INVALID, "invalid_deadline.xlsx"), c, i)
bad("invalid_deadline.xlsx", ["INVALID_DATE"])

c = creators(4)
c[1][2] = ""
c[2][4] = "abc"
i = invites(["C001", "C002", "C003", "C777"])
i[0][5] = ""
write(os.path.join(INVALID, "multiple_problems.xlsx"), c, i)
bad("multiple_problems.xlsx", ["MISSING_VALUE", "INVALID_FEE", "UNKNOWN_CREATOR"],
    "Report ALL problems in one response, not just the first. Expect: manager_email blank (INV-001), creator C002 no email, C003 invalid fee, C777 unknown.")

with open(os.path.join(INVALID, "not_really_excel.xlsx"), "w") as f:
    f.write("this is plain text pretending to be a spreadsheet\n")
bad("not_really_excel.xlsx", ["NOT_AN_EXCEL_FILE"])

open(os.path.join(INVALID, "zero_bytes.xlsx"), "wb").close()
bad("zero_bytes.xlsx", ["EMPTY_FILE"])

with open(os.path.join(ROOT, "expected.json"), "w") as f:
    json.dump(expected, f, indent=2, ensure_ascii=False)
print("wrote", len(expected), "fixtures")
