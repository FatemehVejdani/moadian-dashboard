const ExcelJS = require("exceljs");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "samples");
const cellText = v => {
  if (v == null) return "";
  if (typeof v === "object") {
    const rich = v.richText ? v.richText.map(r => r.text).join("") : "";
    return String(v.text ?? v.result ?? rich).trim();
  }
  return String(v).trim();
};

(async () => {
  const files = fs.readdirSync(DIR).filter(f => f.toLowerCase().endsWith(".xlsx")).sort();
  const seen = new Set();
  for (const f of files) {
    const full = path.join(DIR, f);
    const sha = crypto.createHash("sha1").update(fs.readFileSync(full)).digest("hex");
    if (seen.has(sha)) { console.log(`\n${f}: same content as an earlier file, skipped`); continue; }
    seen.add(sha);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(full);
    console.log(`\n=== ${f} (${fs.statSync(full).size} bytes)`);
    wb.eachSheet(ws => {
      let headerRow = 0, headers = [];
      for (let r = 1; r <= Math.min(ws.rowCount, 10); r++) {
        const vals = Array.from(ws.getRow(r).values.slice(1), cellText);
        if (vals.filter(Boolean).length >= 3) { headerRow = r; headers = vals; break; }
      }

      console.log(`sheet: ${ws.name} | rows(total): ${ws.rowCount} | header row: ${headerRow} | data rows: ${Math.max(0, ws.rowCount - headerRow)} | columns: ${headers.length}`);
      headers.forEach((h, i) => console.log(`  ${i + 1}. ${h}`));
    });
  }
})().catch(e => { console.error(e); process.exit(1); });