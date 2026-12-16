const ExcelJS = require("exceljs");
const crypto = require("crypto");
const t = v => v == null ? "" : typeof v === "object" ? String(v.richText ? v.richText.map(r => r.text).join("") : (v.text ?? v.result ?? "")) : String(v);
(async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(process.argv[2]);
  const ws = wb.worksheets[0];
  const h = ws.getRow(1), n = h.actualCellCount, hs = [];
  for (let i = 1; i <= n; i++) hs.push(t(h.getCell(i).value).trim());
  console.log("cols", n, "rows", ws.rowCount - 1);
  console.log("fingerprint", crypto.createHash("sha1").update(Buffer.from(hs.join("\u0001"))).digest("hex"));
  const per = {};
  for (let r = 2; r <= ws.rowCount; r++) { const p = t(ws.getRow(r).getCell(22).value).trim(); per[p] = (per[p] || 0) + 1; }
  console.log(per);
})();
