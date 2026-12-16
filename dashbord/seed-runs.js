// Demo runs, history and import logs (fake data only).
const { db: rdb } = require("./db");
const { db: idb } = require("./invoices-db");
require("./notices-db");
const crypto = require("crypto");

const rnd = (n) => Math.floor(Math.random() * n);
const digits = (n) => Array.from({ length: n }, () => rnd(10)).join("");
const sha = (x) => crypto.createHash("sha1").update(String(x)).digest("hex");
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();

// ---- runs (oldest first; the LAST one is a success so the main page is green) ----
const insRun = rdb.prepare("INSERT INTO runs (started_at, finished_at, site, status, error, pid, attempts) VALUES (?,?,?,?,?,?,?)");
const insStep = rdb.prepare("INSERT INTO run_steps (run_id, ts, step, detail, kind) VALUES (?,?,?,?,?)");
const insRec = rdb.prepare("INSERT INTO extracted_records (run_id, field_name, field_value, exported_to_shaygan, created_at, exported_at) VALUES (?,?,?,?,?,?)");
const statuses = ["success","success","failed","success","success","stopped","success","success","failed","success","success","success","success","success"];
const total = statuses.length;

rdb.transaction(() => {
  statuses.forEach((st, idx) => {
    const ago = (total - idx) * 600 + 15;
    const dur = st === "success" ? 8 + rnd(10) : st === "failed" ? 3 + rnd(3) : 2;
    const attempts = st === "failed" ? 3 : 1 + rnd(2);
    const error = st === "failed" ? "captcha failed after 3 attempts" : st === "stopped" ? "stopped by admin" : null;
    const id = insRun.run(iso(ago), iso(ago - dur), "demo-tax-site", st, error, null, attempts).lastInsertRowid;
    let steps;
    if (st === "success") {
      const b = 40 + rnd(60), si = 30 + rnd(50), se = 5 + rnd(15);
      steps = ["login started", "captcha solved (attempt " + attempts + ")", "buy list fetched: " + b + " rows",
        "sell-internal list fetched: " + si + " rows", "sell-export list fetched: " + se + " rows",
        "details fetched: " + (b + si + se) + " saved, 0 failed", "notices fetched: " + (3 + rnd(6)),
        "excel exported (3 files)", "run finished"];
    } else if (st === "failed") {
      steps = ["login started", "captcha failed (attempt 1)", "captcha failed (attempt 2)", "captcha failed (attempt 3)", "aborted"];
    } else {
      steps = ["login started", "captcha solved (attempt 1)", "stopped by admin"];
    }
    steps.forEach((s, i) => insStep.run(id, iso(ago - Math.min(i, dur)), s, null, "technical"));
    if (st === "success") {
      [["demo_total_buy", digits(9)], ["demo_total_sell", digits(9)], ["demo_vat_sum", digits(8)], ["demo_invoice_count", String(100 + rnd(150))]]
        .forEach(([k, v], i) => insRec.run(id, k, v, i % 2, iso(ago - dur), i % 2 ? iso(ago - dur - 5) : null));
    }
  });
})();

// ---- invoice history ----
const hist = idb.prepare("INSERT INTO invoice_history (kind, tax_id, changed_at, changes) VALUES (?,?,?,?)");
const demoInv = idb.prepare("SELECT kind, tax_id, total FROM invoices WHERE tax_id LIKE 'DEMO%' LIMIT 60").all();
idb.transaction(() => {
  demoInv.forEach((r, i) => {
    if (i % 3 === 0) hist.run(r.kind, r.tax_id, iso(200 + i * 15), JSON.stringify({ status: ["در انتظار", "تایید شده"] }));
    if (i % 5 === 0) hist.run(r.kind, r.tax_id, iso(100 + i * 10), JSON.stringify({ total: [r.total - 1000000, r.total] }));
  });
})();

// ---- import log ----
const imp = idb.prepare(`INSERT INTO import_log (started_at, kind, period_code, file, sha1, rows, inserted, updated, unchanged,
  restored, newly_missing, skipped, status, message) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
idb.transaction(() => {
  let n = 0;
  for (const kind of ["buy", "sell-internal", "sell-export"]) {
    for (const per of ["140501", "140502", "140503", "140504"]) {
      const rows = 20 + rnd(60), ins = rnd(rows), upd = rnd(5);
      const st = n % 7 === 6 ? "error" : n % 4 === 3 ? "unchanged" : "ok";
      imp.run(iso(3000 - n * 120), kind, per, "demo-" + kind + "-" + per + ".xlsx", sha(n), rows,
        st === "ok" ? ins : 0, st === "ok" ? upd : 0, st === "ok" ? rows - ins - upd : rows, 0, 0, 0, st,
        st === "error" ? "demo: file format changed" : null);
      n++;
    }
  }
})();

// ---- notice history + import log ----
const nh = idb.prepare("INSERT INTO notice_history (notice_id, changed_at, changes) VALUES (?,?,?)");
const nim = idb.prepare(`INSERT INTO notice_import_log (started_at, rows, inserted, updated, unchanged, restored,
  newly_missing, skipped, status, message) VALUES (?,?,?,?,?,?,?,?,?,?)`);
const nots = idb.prepare("SELECT notice_id FROM notices").all();
idb.transaction(() => {
  nots.forEach((r, i) => { if (i % 2 === 0) nh.run(r.notice_id, iso(300 + i * 20), JSON.stringify({ paper_status: ["ارسال شده", "ابلاغ شده"] })); });
  for (let i = 0; i < 6; i++) nim.run(iso(2000 - i * 300), nots.length, i === 0 ? nots.length : rnd(4), rnd(3), nots.length - 3, 0, 0, 0, i === 4 ? "unchanged" : "ok", null);
})();

console.log("Demo runs inserted: " + total + " (last one: success), plus history and import logs.");
