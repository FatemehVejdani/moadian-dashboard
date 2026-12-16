const ExcelJS = require("exceljs");
const t = v => v == null ? "" : typeof v === "object" ? String(v.richText ? v.richText.map(r => r.text).join("") : (v.text ?? v.result ?? "")) : String(v);
const hdr = async f => { const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(f); const h = wb.worksheets[0].getRow(1); const a = []; for (let i = 1; i <= 29; i++) a.push(t(h.getCell(i).value).trim()); return a; };
(async () => {
  const a = await hdr(process.argv[2]), b = await hdr(process.argv[3]);
  a.forEach((x, i) => { if (x !== b[i]) console.log("col", i + 1, "\n  agent :", JSON.stringify(x), "\n  manual:", JSON.stringify(b[i])); });
  console.log("done");
})();
