const fs = require("fs");
const { db } = require("./invoices-db");
const s = fs.readFileSync("./invoices-routes.js", "utf8");
console.log("routes file corrupted:", s.includes("\u0637\u00AD"));
console.log("invoices:", db.prepare("select count(*) n from invoices").get().n, "| history rows:", db.prepare("select count(*) n from invoice_history").get().n);
console.log("first_seen days:", db.prepare("select substr(first_seen_at,1,10) d, count(*) n from invoices group by d order by d desc limit 5").all());
const freq = {};
for (const r of db.prepare("select changes from invoice_history").all()) {
  const k = Object.keys(JSON.parse(r.changes)).sort().join(",");
  freq[k] = (freq[k] || 0) + 1;
}
console.log("changed-column sets:", freq);
