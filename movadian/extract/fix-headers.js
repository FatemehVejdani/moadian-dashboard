const ExcelJS = require("exceljs");
(async () => {
  const [ref, src, out] = process.argv.slice(2);
  const r = new ExcelJS.Workbook(); await r.xlsx.readFile(ref);
  const w = new ExcelJS.Workbook(); await w.xlsx.readFile(src);
  const rh = r.worksheets[0].getRow(1), wh = w.worksheets[0].getRow(1);
  for (let i = 1; i <= (+process.argv[5] || 29); i++) wh.getCell(i).value = rh.getCell(i).value;
  await w.xlsx.writeFile(out);
  console.log("written", out);
})();
