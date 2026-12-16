const express = require("express");
const path = require("path");
const Database = require("better-sqlite3");
const ExcelJS = require("exceljs");
require("./invoices-db"); // ensures data/ and the schema exist before the readonly open below

const router = express.Router();
const db = new Database(path.join(__dirname, "data", "invoices.db"), { readonly: true });
db.pragma("busy_timeout = 5000");

// ---- accounting doc numbers (separate file, read-only) ----
const fs = require("fs");
let docStmt = null;
function getDocStmt() {
  if (docStmt) return docStmt;
  const p = path.join(__dirname, "data", "docno.db");
  if (!fs.existsSync(p)) return null;
  try {
    const dd = new Database(p, { readonly: true });
    dd.pragma("busy_timeout = 5000");
    docStmt = dd.prepare("SELECT doc_real, doc_0004 FROM docno WHERE kind=? AND tax_id=?");
  } catch (e) { docStmt = null; }
  return docStmt;
}
function attachDoc(r) {
  const s = getDocStmt();
  let d = null;
  if (s) { try { d = s.get(r.kind, r.tax_id); } catch (e) { d = null; } }
  r.doc_real = d && d.doc_real != null ? d.doc_real : "";
  r.doc_0004 = d && d.doc_0004 != null ? d.doc_0004 : "";
  return r;
}

const KINDS = { "buy": "خرید", "sell-internal": "فروش داخلی", "sell-export": "فروش صادراتی" };

// def: true یعنی به‌صورت پیش‌فرض روی صفحه دیده می‌شود
const COLS = [
  { key: "kind", title: "نوع", sort: "kind", def: true },
  { key: "issue_date", title: "تاریخ صدور", sort: "issue_key", def: true },
  { key: "tax_id", title: "شماره یکتای مالیاتی", sort: "tax_id", def: true },
  { key: "party_name", title: "نام طرف حساب", sort: "party_name", def: true },
  { key: "party_id", title: "شناسه طرف حساب", sort: "party_id", def: true },
  { key: "invoice_type", title: "نوع صورتحساب", sort: "invoice_type", def: true },
  { key: "status", title: "وضعیت", sort: "status", def: true },
  { key: "settlement_method", title: "روش تسویه", sort: "settlement_method", def: true },
  { key: "base_amount", title: "بهای بدون مالیات", sort: "base_amount", num: true, def: true },
  { key: "vat", title: "مالیات بر ارزش افزوده", sort: "vat", num: true, def: true },
  { key: "total", title: "جمع صورتحساب", sort: "total", num: true, def: true },
  { key: "state", title: "وضعیت ردیف", sort: "validity", def: true },
  { key: "doc_real", title: "\u0634\u0645\u0627\u0631\u0647 \u0633\u0646\u062f \u0633\u06cc\u0633\u062a\u0645 \u0648\u0627\u0642\u0639\u06cc", sort: "tax_id", def: true },
  { key: "doc_0004", title: "\u0634\u0645\u0627\u0631\u0647 \u0633\u0646\u062f \u0633\u06cc\u0633\u062a\u0645 0004", sort: "tax_id", def: true },
  { key: "settlement_balance", title: "مانده تسویه", sort: "settlement_balance", num: true, def: false },
  { key: "inserted_at", title: "تاریخ ثبت در سامانه", sort: "inserted_key", def: false },
  { key: "party_eco", title: "کد اقتصادی طرف حساب", sort: "party_eco", def: false },
  { key: "subject", title: "موضوع", sort: "subject", def: false },
  { key: "pattern", title: "الگوی صورتحساب", sort: "pattern", def: false },
  { key: "ref_tax_id", title: "شماره مالیاتی مرجع", sort: "ref_tax_id", def: false },
];
const SORTABLE = new Set(COLS.map(c => c.sort));

// معتبر: نه باطل‌شده، و نه جایگزین‌شده با یک صورتحساب اصلاحی فعال
const BASE = `(SELECT i.*, CASE
  WHEN COALESCE(i.status,'') LIKE '%باطل%' THEN 'cancelled'
  WHEN EXISTS (SELECT 1 FROM invoices c WHERE c.kind = i.kind AND c.ref_tax_id = i.tax_id
      AND COALESCE(c.invoice_type,'') LIKE '%اصلاح%' AND COALESCE(c.status,'') NOT LIKE '%باطل%'
      AND c.missing_since IS NULL) THEN 'replaced'
  ELSE 'valid' END AS validity FROM invoices i) AS t`;

const SELECT = `SELECT kind, tax_id, period_code, issue_date, inserted_at, party_name, party_id, party_eco, subject, pattern,
  invoice_type, status, settlement_method, base_amount, vat, total, settlement_balance, ref_tax_id, missing_since, validity
  FROM ${BASE}`;

const ascii = s => String(s)
  .replace(/[\u06f0-\u06f9]/g, c => c.charCodeAt(0) - 0x06f0)
  .replace(/[\u0660-\u0669]/g, c => c.charCodeAt(0) - 0x0660);
const dateKey = s => {
  const m = s ? ascii(s).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/) : null;
  return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]) : null;
};

function buildWhere(q, skip = []) {
  const w = [], p = {};
  const on = k => !skip.includes(k);
  // "changes only" mode: client sends the list of "kind|tax_id" keys to show
  const ck = typeof q.keys === "string";
  if (ck) {
    const ks = q.keys.split(",").map(s => s.trim()).filter(Boolean).slice(0, 300);
    if (!ks.length) w.push("1=0");
    else {
      w.push("(kind || '|' || tax_id) IN (" + ks.map((k, i) => "@ck" + i).join(",") + ")");
      ks.forEach((k, i) => { p["ck" + i] = k; });
    }
  }
  if (q.kind) { w.push("kind=@kind"); p.kind = q.kind; }
  if (q.period) { w.push("period_code=@period"); p.period = q.period; }
  if (q.status && on("status")) { w.push("status=@status"); p.status = q.status; }
  const from = dateKey(q.from), to = dateKey(q.to);
  if (from) { w.push("issue_key>=@from"); p.from = from; }
  if (to) { w.push("issue_key<=@to"); p.to = to; }
  if (q.q) {
    w.push("(tax_id LIKE @q OR party_name LIKE @q OR party_id LIKE @q OR party_eco LIKE @q OR subject LIKE @q OR ref_tax_id LIKE @q)");
    p.q = "%" + ascii(q.q).replace(/ي/g, "ی").replace(/ك/g, "ک").trim() + "%";
  }
  if (ck) { /* changes mode: ignore row filter */ } else if (q.row === "missing") w.push("missing_since IS NOT NULL");
  else if (q.row !== "all") w.push("missing_since IS NULL");
  if (on("validity") && !ck) {
    const v = q.validity || "valid";
    if (v === "valid") w.push("validity='valid'");
    else if (v === "excluded") w.push("validity<>'valid'");
  }
  return { sql: w.length ? "WHERE " + w.join(" AND ") : "", p };
}

function orderBy(q) {
  const col = SORTABLE.has(q.sort) ? q.sort : "issue_key";
  return `ORDER BY ${col} ${q.dir === "asc" ? "ASC" : "DESC"}, tax_id`;
}

const STATE = { cancelled: "باطل شده", replaced: "جایگزین‌شده با اصلاحی" };
const shape = r => ({
  ...r,
  kind: KINDS[r.kind] || r.kind,
  issue_date: String(r.issue_date || "").split(" ")[0],
  state: r.missing_since ? "حذف‌شده از سامانه" : (STATE[r.validity] || ""),
});

router.get("/meta", (req, res) => {
  const last = db.prepare("SELECT MAX(started_at) t FROM import_log WHERE status IN ('ok','unchanged')").get();
  res.json({
    cols: COLS, kinds: KINDS,
    periods: db.prepare("SELECT DISTINCT period_code p FROM invoices ORDER BY p DESC").all().map(r => r.p),
    lastSync: last.t,
  });
});

router.get("/list", (req, res) => {
  const q = req.query;
  const full = buildWhere(q);
  const size = Math.min(Math.max(Number(q.size) || 100, 10), 1000);
  const page = Math.max(Number(q.page) || 1, 1);
  const rows = db.prepare(`${SELECT} ${full.sql} ${orderBy(q)} LIMIT ${size} OFFSET ${(page - 1) * size}`).all(full.p).map(attachDoc).map(shape);
  const count = db.prepare(`SELECT COUNT(*) n FROM ${BASE} ${full.sql}`).get(full.p).n;
  // برای خلاصه و دکمه‌های وضعیت: همه‌ی فیلترها به‌جز وضعیت و اعتبار (این دو در مرورگر اعمال می‌شوند)
  const sc = buildWhere(q, ["status", "validity"]);
  const agg = db.prepare(`SELECT kind, status, validity, COUNT(*) n,
      COALESCE(SUM(base_amount),0) base, COALESCE(SUM(vat),0) vat, COALESCE(SUM(total),0) total
    FROM ${BASE} ${sc.sql} GROUP BY kind, status, validity`).all(sc.p);
  res.json({ rows, count, agg, page, size });
});

router.get("/export.xlsx", async (req, res, next) => {
  try {
    const q = req.query;
    const keys = q.cols ? String(q.cols).split(",") : null;
    const cols = keys ? COLS.filter(c => keys.includes(c.key)) : COLS.filter(c => c.def);
    const { sql, p } = buildWhere(q);
    const rows = db.prepare(`${SELECT} ${sql} ${orderBy(q)}`).all(p).map(attachDoc).map(shape);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("صورتحساب‌ها", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
    ws.columns = cols.map(c => ({
      header: c.title, key: c.key, width: c.num ? 20 : c.key === "party_name" ? 32 : c.key === "tax_id" ? 26 : 18,
      style: c.num ? { numFmt: "#,##0" } : {},
    }));
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF7" } };
    rows.forEach(r => ws.addRow(r));
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    const buf = await wb.xlsx.writeBuffer();
    res.set({
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="invoices-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      "Cache-Control": "no-store",
    });
    res.send(Buffer.from(buf));
  } catch (err) { next(err); }
});

// ---- invoice details (items / payments), added by the details patch ----
const fa = (v) => (v == null ? "" : Number(v).toLocaleString("en-US"));
router.get("/detail", (req, res) => {
  const kind = String(req.query.kind || ""), taxId = String(req.query.tax_id || "").trim();
  if (!KINDS[kind] || !taxId) return res.status(400).json({ error: "bad params" });
  try {
    const head = db.prepare("SELECT * FROM invoices WHERE kind=? AND tax_id=?").get(kind, taxId);
    if (!head) return res.status(404).json({ error: "not found" });
    const { raw_json, ...inv } = head;
    let details = null, items = [], payments = [];
    try {
      details = db.prepare(`SELECT site_id, serial, reference_number, seller_address, seller_postal_code, buyer_economic_number,
        buyer_address, buyer_postal_code, settlement_method, total_amount, total_vat, total_discount, unpaid_vat, fetched_at
        FROM invoice_details WHERE kind=? AND tax_id=?`).get(kind, taxId) || null;
      items = db.prepare("SELECT * FROM invoice_items WHERE kind=? AND tax_id=? ORDER BY line_no").all(kind, taxId);
      payments = db.prepare("SELECT * FROM invoice_payments WHERE kind=? AND tax_id=? ORDER BY line_no").all(kind, taxId);
    } catch (e) { /* detail tables do not exist yet */ }
    res.json({ invoice: { ...inv, kind_title: KINDS[kind] }, details, items, payments });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get("/detail-page", (req, res) => {
  res.set("Cache-Control", "no-store").type("html").send(`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">
<title>جزئیات صورتحساب</title>
<link rel="stylesheet" href="/modern.css"><style>:root{color-scheme:light dark}body{margin:0 auto;padding:18px 22px;max-width:1200px}h2{margin:18px 0 8px;font-size:15px}.card{border:1px solid rgba(128,128,128,.28);border-radius:10px;padding:12px 16px;margin-bottom:12px;background:rgba(128,128,128,.06)}.kv{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:6px 18px;font-size:13px}.kv b{opacity:.65;font-weight:600}table{border-collapse:collapse;width:100%}table{table-layout:auto}th,td{border-bottom:1px solid rgba(128,128,128,.25);padding:8px 10px;font-size:13px;text-align:right;vertical-align:middle;background:none}th{opacity:.85;white-space:nowrap;font-weight:700;background:rgba(128,128,128,.10)}tbody tr:nth-child(even) td,tr:nth-child(even) td{background:rgba(128,128,128,.04)}td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}td.n,th{unicode-bidi:plaintext}.wrap{overflow-x:auto}.muted{opacity:.7}.warn{color:#b45309}</style></head>
<body><div id="app" class="muted">در حال بارگذاری...</div>
<script>
(function(){
  var app=document.getElementById("app");
  function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e;}
  function num(v){return v==null||v===""?"":Number(v).toLocaleString("en-US");}
  function dt(ms){return ms?new Date(Number(ms)).toLocaleDateString("fa-IR"):"";}
  function kv(box,pairs){var g=el("div","kv");pairs.forEach(function(p){var d=el("div");d.appendChild(el("b",null,p[0]+": "));d.appendChild(document.createTextNode(p[1]==null?"":String(p[1])));g.appendChild(d);});box.appendChild(g);}
  function table(cols,rows){var w=el("div","wrap"),t=el("table"),h=el("tr");cols.forEach(function(c){h.appendChild(el("th",null,c[0]));});t.appendChild(h);
    rows.forEach(function(r){var tr=el("tr");cols.forEach(function(c){var v=c[2]?c[2](r[c[1]]):r[c[1]];tr.appendChild(el("td",c[3]||"",v==null?"":String(v)));});t.appendChild(tr);});w.appendChild(t);return w;}
  fetch("detail"+location.search,{credentials:"same-origin"}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||r.status);return j;});}).then(function(j){
    app.className="";app.textContent="";
    var i=j.invoice,d=j.details;
    document.title="جزئیات "+i.tax_id;
    app.appendChild(el("h2",null,"صورتحساب "+i.kind_title+"  "+i.tax_id));
    var c1=el("div","card");kv(c1,[["وضعیت",i.status],["موضوع",i.subject],["نوع",i.invoice_type],["تاریخ صدور",i.issue_date],["طرف حساب",i.party_name],["شناسه طرف حساب",i.party_id],["کد اقتصادی",i.party_eco],["روش تسویه",(d&&d.settlement_method)||i.settlement_method],["جمع صورتحساب",num(i.total)],["مالیات بر ارزش افزوده",num(i.vat)]]);app.appendChild(c1);
    if(!d){app.appendChild(el("div","card warn","جزئیات این صورتحساب هنوز از سامانه گرفته نشده است."));return;}
    var c2=el("div","card");kv(c2,[["سریال",d.serial],["شماره مرجع",d.reference_number],["آدرس فروشنده",d.seller_address],["کد پستی فروشنده",d.seller_postal_code],["کد اقتصادی خریدار",d.buyer_economic_number],["آدرس خریدار",d.buyer_address],["کد پستی خریدار",d.buyer_postal_code],["مجموع تخفیف",num(d.total_discount)],["مالیات پرداخت‌نشده",num(d.unpaid_vat)],["زمان دریافت جزئیات",d.fetched_at]]);app.appendChild(c2);
    app.appendChild(el("h2",null,"اقلام ("+j.items.length+")"));
    app.appendChild(table([["#","line_no"],["کد کالا","product_id"],["شرح","description"],["واحد","unit"],["تعداد","quantity",num,"n"],["فی","fee",num,"n"],["قبل از تخفیف","before_discount",num,"n"],["تخفیف","discount",num,"n"],["بعد از تخفیف","after_discount",num,"n"],["نرخ مالیات","vat_rate"],["مالیات","vat_amount",num,"n"],["جمع","total_amount",num,"n"]],j.items));
    app.appendChild(el("h2",null,"پرداخت‌ها ("+j.payments.length+")"));
    app.appendChild(table([["#","line_no"],["تاریخ","payment_date",dt],["مبلغ","paid_amount",num,"n"],["مالیات","paid_vat",num,"n"],["وضعیت","status"],["ثبت‌کننده","registrar"]],j.payments));
  }).catch(function(e){app.className="warn";app.textContent="خطا: "+e.message;});
})();
</script></body></html>`);
});
// ---- export with line items: one row per item ----
const ITEM_COLS = [
  { key: "it_line", title: "#", w: 6 },
  { key: "it_product", title: "کد کالا", w: 18 },
  { key: "it_desc", title: "شرح", w: 45 },
  { key: "it_unit", title: "واحد", w: 10 },
  { key: "it_qty", title: "تعداد", w: 12, fmt: "#,##0.##" },
  { key: "it_fee", title: "فی", w: 18, fmt: "#,##0.##" },
  { key: "it_before", title: "قبل از تخفیف", w: 18, fmt: "#,##0" },
  { key: "it_discount", title: "تخفیف", w: 14, fmt: "#,##0" },
  { key: "it_after", title: "بعد از تخفیف", w: 18, fmt: "#,##0" },
  { key: "it_rate", title: "نرخ مالیات کالا", w: 12 },
  { key: "it_vat", title: "مالیات کالا", w: 16, fmt: "#,##0" },
  { key: "it_total", title: "جمع کالا", w: 18, fmt: "#,##0" },
];

router.get("/export-detail.xlsx", async (req, res, next) => {
  try {
    const q = req.query;
    const keys = q.cols ? String(q.cols).split(",") : null;
    const cols = keys ? COLS.filter(c => keys.includes(c.key)) : COLS.filter(c => c.def);
    const { sql, p } = buildWhere(q);
    const raw = db.prepare(`${SELECT} ${sql} ${orderBy(q)}`).all(p);

    const itemsMap = new Map();
    for (const it of db.prepare("SELECT * FROM invoice_items ORDER BY kind, tax_id, line_no").all()) {
      const k = it.kind + "|" + it.tax_id;
      if (!itemsMap.has(k)) itemsMap.set(k, []);
      itemsMap.get(k).push(it);
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("صورتحساب با جزئیات", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
    ws.columns = [
      ...cols.map(c => ({
        header: c.title, key: c.key,
        width: c.num ? 20 : c.key === "party_name" ? 32 : c.key === "tax_id" ? 26 : 18,
        style: c.num ? { numFmt: "#,##0" } : {},
      })),
      ...ITEM_COLS.map(c => ({ header: c.title, key: c.key, width: c.w, style: c.fmt ? { numFmt: c.fmt } : {} })),
    ];
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF7" } };

    for (const r of raw) {
      const base = shape(r);
      const items = itemsMap.get(r.kind + "|" + r.tax_id) || [null];
      for (const it of items) {
        ws.addRow(it ? {
          ...base,
          it_line: it.line_no, it_product: it.product_id, it_desc: it.description, it_unit: it.unit,
          it_qty: it.quantity, it_fee: it.fee, it_before: it.before_discount, it_discount: it.discount,
          it_after: it.after_discount, it_rate: it.vat_rate, it_vat: it.vat_amount, it_total: it.total_amount,
        } : base);
      }
    }
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length + ITEM_COLS.length } };
    const buf = await wb.xlsx.writeBuffer();
    res.set({
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="invoices-detail-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      "Cache-Control": "no-store",
    });
    res.send(Buffer.from(buf));
  } catch (err) { next(err); }
});

module.exports = router;