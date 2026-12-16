const fs = require("fs");
const path = require("path");
const ExcelJS = require("exceljs");
const { makeLogger } = require("./runlog");
const store = require("./db");

// 1x1 PNG used as a stand-in captcha image
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

(async () => {
  const runId = store.createRun("test", process.pid);
  const log = makeLogger(runId);

  const cid = log.captcha(PNG, ["A8I2", "AB12"]);
  log.captchaResult(cid, "A8I2", false);
  log.captchaResult(cid, "AB12", true);

  const rel = `run-${runId}/test.xlsx`;
  const abs = path.resolve(__dirname, "artifacts", rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Test");
  ws.addRow(["field", "value"]);
  ws.addRow(["sample", "123"]);
  await wb.xlsx.writeFile(abs);
  log.file("excel", "Test workbook", rel);

  log.success();

  console.log("runId:", runId, "captchaId:", cid);
})();
