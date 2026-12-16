const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const ExcelJS = require("exceljs");
const { startRun, makeLogger } = require("./runlog");
const { db } = require("./db");

(async () => {
  const runId = startRun("test");
  const log = makeLogger(runId);

  // 1x1 PNG plus random trailing bytes, so each test run creates a new captcha
  const png = Buffer.concat([
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64"
    ),
    crypto.randomBytes(4),
  ]);
  const id = log.captcha(png, ["ab12", "ab1z"]);
  log.captchaResult(id, "ab12", false);
  log.captchaResult(id, "ab1z", true);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Test");
  ws.addRow(["field", "value"]);
  ws.addRow(["sample_field", "sample_value"]);
  const rel = `run-${runId}/test.xlsx`;
  const abs = path.resolve(__dirname, "artifacts", rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  await wb.xlsx.writeFile(abs);
  log.file("excel", "test.xlsx", rel);


  log.success();

  console.log(db.prepare("SELECT id, kind, path FROM files").all());
  console.log(db.prepare("SELECT id, label, label_source, path FROM captchas").all());
})(); 