const { db } = require("./invoices-db");
const norm = (s) => String(s ?? "").replace(/\u064A/g, "\u06CC").replace(/\u0643/g, "\u06A9").replace(/\s+/g, " ").trim();
const noise = norm("\u0632\u0645\u0627\u0646 \u0628\u0627\u0642\u06CC\u0645\u0627\u0646\u062F\u0647 \u062C\u0647\u062A \u0648\u0627\u06A9\u0646\u0634 \u062E\u0631\u06CC\u062F\u0627\u0631");
let real = 0, onlyNoise = 0;
for (const h of db.prepare("select changes from invoice_history").all()) {
  const ks = Object.keys(JSON.parse(h.changes)).filter((k) => norm(k) !== noise);
  if (ks.length) real++; else onlyNoise++;
}
console.log("real changes:", real, "| noise only:", onlyNoise);
