const { db } = require("../../dashbord/invoices-db");
const q = (s, ...a) => db.prepare(s).all(...a);
const show = (title, rows) => { console.log("\n=== " + title); console.table(rows); };

console.log("=== SCHEMA");
for (const t of q("select name, sql from sqlite_master where type in ('table','index') and name not like 'sqlite_%'")) console.log(t.sql + "\n");

const tables = q("select name from sqlite_master where type='table' and name not like 'sqlite_%'").map(r => r.name);
show("ROW COUNTS", tables.map(t => ({ table: t, rows: db.prepare(`select count(*) n from "${t}"`).get().n })));

show("invoices by kind/status (active)", q(`select kind, status, count(*) n, sum(total) total, sum(vat) vat from invoices where missing_since is null group by kind, status order by kind, n desc`));
show("invoices by kind/subject (active)", q(`select kind, subject, count(*) n, sum(total) total, min(total) min_total, sum(vat) vat from invoices where missing_since is null group by kind, subject`));
show("periods", q(`select kind, period_code, count(*) n, min(issue_key) first_issue, max(issue_key) last_issue from invoices where missing_since is null group by kind, period_code`));
show("by month (issue_key/100)", q(`select kind, issue_key/100 ym, count(*) n, sum(total) total, sum(vat) vat from invoices where missing_since is null and status not in ('باطل شده') group by kind, ym order by ym, kind`));
show("settlement method", q(`select kind, settlement_method, count(*) n, sum(total) total, sum(settlement_balance) balance from invoices where missing_since is null group by kind, settlement_method`));
show("pattern", q(`select kind, pattern, count(*) n, sum(total) total from invoices where missing_since is null group by kind, pattern`));
show("pending reaction: remaining-time values", q(`select kind, json_extract(raw_json,'$."زمان باقیمانده جهت واکنش خریدار"') remaining, count(*) n from invoices where status='در انتظار واکنش' and missing_since is null group by kind, remaining order by n desc limit 15`));
show("missing_since count", q(`select kind, count(*) n from invoices where missing_since is not null group by kind`));
show("import_log (last 6)", q(`select started_at, kind, period_code, rows, inserted, updated, unchanged, status from import_log order by id desc limit 6`));
show("invoice_history count by day", q(`select substr(changed_at,1,10) d, count(*) n from invoice_history group by d order by d desc limit 5`));

// any table that has a paper_type column = notices table
for (const t of tables) {
  const cols = q(`pragma table_info("${t}")`).map(c => c.name);
  if (cols.includes("paper_type")) {
    show(`NOTICES table ${t}: columns`, [{ cols: cols.join(", ") }]);
    show("notices by paper_type", q(`select paper_type, count(*) n from "${t}" group by paper_type order by n desc`));
    show("notices by paper_status", q(`select paper_status, count(*) n from "${t}" group by paper_status`));
    show("notices by month (notice_date)", q(`select substr(notice_date,1,7) ym, count(*) n from "${t}" group by ym order by ym desc limit 12`));
  }
}
