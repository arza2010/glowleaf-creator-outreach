// Builds demo rosters whose every creator and manager address is a +alias of ONE inbox you own, so a demo with
// live email delivers to you and never bounces (the fixture rosters use placeholder @example.com addresses).
//   npm run demo:roster -- you@gmail.com
// Writes .demo/glowleaf-demo-12.xlsx (the 12-creator campaign) and .demo/glowleaf-demo-bad-file.xlsx (4 problems at once).
// The .demo/ folder is gitignored so your address never reaches the public repo.

import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";

const address = process.argv[2]?.trim();
if (!address || !/^[^@\s+]+@[^@\s]+\.[^@\s]+$/.test(address)) {
  console.error("Usage: npm run demo:roster -- you@gmail.com   (a plain address, without a +alias)");
  process.exit(1);
}
const [local, domain] = address.split("@");
const root = path.resolve(__dirname, "..");

async function rewrite(from: string, to: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path.join(root, "fixtures/rosters", from));
  const setColumn = (sheetName: string, header: string, make: (row: number) => string) => {
    const ws = wb.worksheets.find((w) => w.name.trim().toLowerCase() === sheetName);
    if (!ws) return;
    let col = 0;
    ws.getRow(1).eachCell((cell, n) => {
      if (String(cell.value ?? "").trim().toLowerCase() === header) col = n;
    });
    if (!col) return;
    ws.eachRow((row, n) => {
      if (n > 1 && row.getCell(col).value) row.getCell(col).value = make(n);
    });
  };
  setColumn("creators", "email", (n) => `${local}+c${n}@${domain}`);
  setColumn("invitations", "manager_email", () => `${local}+mgr@${domain}`);
  fs.mkdirSync(path.join(root, ".demo"), { recursive: true });
  const out = path.join(root, ".demo", to);
  await wb.xlsx.writeFile(out);
  console.log(`wrote ${path.relative(root, out)}`);
}

(async () => {
  await rewrite("valid/02_campaign_12_creators.xlsx", "glowleaf-demo-12.xlsx");
  await rewrite("invalid/multiple_problems.xlsx", "glowleaf-demo-bad-file.xlsx");
  console.log(`\nAll creator and manager addresses are now ${local}+...@${domain}. Offers, escalations and the summary will arrive in that inbox.`);
})();
