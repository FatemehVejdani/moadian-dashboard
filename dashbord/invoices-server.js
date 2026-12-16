const http = require("http");
const path = require("path");
const fs = require("fs");
const Database = require("better-sqlite3");
const ExcelJS = require("exceljs");

const PORT = 3100;
const db = new Database(path.join(__dirname, "data", "invoices.db"), { readonly: true });
db.pragma("busy_timeout = 5000");

const KINDS = { "buy": "خرید", "sell-internal": "فروش داخلی", "sell-export": "فروش صادراتی" };

// تنها جایی که عنوان ستون‌ها تعریف می‌شود. اگر اسمی با اکسل سامانه نمی‌خواند، همین‌جا درستش کنید.
const COLS = [
  { key: "kind", title: "نوع", sort: "kind" },
  { key: "tax_id", title: "شماره یکتای مالیاتی", sort: "tax_id" },
  { key: "issue_date", title: "تاریخ صدور", sort: "issue_key" },
  { key: "inserted_at", title: "تاریخ ثبت در سامانه", sort: "inserted_key" },
  { key: "party_name", title: "نام طرف حساب", sort: "party_name" },
  { key: "party_id", title: "شناسه طرف حساب", sort: "party_id" },
  { key: "party_eco", title: "کد اقتصادی طرف حساب", sort: "party_eco" },
  { key: "subject", title: "موضوع", sort: "subject" },
  { key: "pattern", title: "الگوی صورتحساب", sort: "pattern" },
  { key: "invoice_type", title: "نوع صورتحساب", sort: "invoice_type" },
  { key: "status", title: "وضعیت", sort: "status" },
  { key: "settlement_method", title: "روش تسویه", sort: "settlement_method" },
  { key: "base_amount", title: "بهای بدون مالیات", sort: "base_amount", num: true },
  { key: "vat", title: "مالیات بر ارزش افزوده", sort: "vat", num: true },
  { key: "total", title: "جمع صورتحساب", sort: "total", num: true },
  { key: "settlement_balance", title: "مانده تسویه", sort: "settlement_balance", num: true },
  { key: "ref_tax_id", title: "شماره مالیاتی مرجع", sort: "ref_tax_id" },
  { key: "state", title: "وضعیت ردیف", sort: "missing_since" },

];
const SORTABLE = new Set(COLS.map(c => c.sort));

const ascii = s => String(s)
  .replace(/[\u06f0-\u06f9]/g, c => c.charCodeAt(0) - 0x06f0)
  .replace(/[\u0660-\u0669]/g, c => c.charCodeAt(0) - 0x0660);
const dateKey = s => {
  const m = s ? ascii(s).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/) : null;
  return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]) : null;
};

function buildWhere(q) {
  const w = [], p = {};
  if (q.kind) { w.push("kind=@kind"); p.kind = q.kind; }
  if (q.period) { w.push("period_code=@period"); p.period = q.period; }
  if (q.status) { w.push("status=@status"); p.status = q.status; }
  const from = dateKey(q.from), to = dateKey(q.to);
  if (from) { w.push("issue_key>=@from"); p.from = from; }
  if (to) { w.push("issue_key<=@to"); p.to = to; }
  if (q.q) {
    w.push("(tax_id LIKE @q OR party_name LIKE @q OR party_id LIKE @q OR party_eco LIKE @q OR subject LIKE @q OR ref_tax_id LIKE @q)");
    p.q = "%" + ascii(q.q).trim() + "%";
  }
  if (q.row === "missing") w.push("missing_since IS NOT NULL");
  else if (q.row !== "all") w.push("missing_since IS NULL");
  return { sql: w.length ? "WHERE " + w.join(" AND ") : "", p };
}

const SELECT = `SELECT kind, tax_id, period_code, issue_date, inserted_at, party_name, party_id, party_eco, subject, pattern,
  invoice_type, status, settlement_method, base_amount, vat, total, settlement_balance, ref_tax_id, missing_since FROM invoices`;

function orderBy(q) {

  const col = SORTABLE.has(q.sort) ? q.sort : "issue_key";
  const dir = q.dir === "asc" ? "ASC" : "DESC";
  return `ORDER BY ${col} ${dir}, tax_id`;
}

const shape = r => ({ ...r, kind: KINDS[r.kind] || r.kind, state: r.missing_since ? "حذف‌شده از سامانه" : "فعال" });

function send(res, code, type, body) {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

async function exportExcel(q, res) {
  const { sql, p } = buildWhere(q);
  const rows = db.prepare(`${SELECT} ${sql} ${orderBy(q)}`).all(p).map(shape);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("صورتحساب‌ها", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  ws.columns = COLS.map(c => ({
    header: c.title, key: c.key, width: c.num ? 18 : c.key === "party_name" ? 30 : 20,
    style: c.num ? { numFmt: "#,##0" } : {},
  }));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF7" } };
  rows.forEach(r => ws.addRow(r));
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLS.length } };
  const buf = await wb.xlsx.writeBuffer();
  const name = `invoices-${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.writeHead(200, {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${name}"`,
  });
  res.end(Buffer.from(buf));

}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, "http://localhost");
    const q = Object.fromEntries(u.searchParams);

    if (u.pathname === "/") {
      return send(res, 200, "text/html; charset=utf-8", fs.readFileSync(path.join(__dirname, "invoices.html")));
    }
    if (u.pathname === "/api/meta") {
      const last = db.prepare("SELECT MAX(started_at) t FROM import_log WHERE status IN ('ok','unchanged')").get();
      return send(res, 200, "application/json", JSON.stringify({
        cols: COLS, kinds: KINDS,
        periods: db.prepare("SELECT DISTINCT period_code p FROM invoices ORDER BY p DESC").all().map(r => r.p),
        statuses: db.prepare("SELECT DISTINCT status s FROM invoices WHERE status IS NOT NULL ORDER BY s").all().map(r => r.s),
        lastSync: last.t,
      }));
    }
    if (u.pathname === "/api/invoices") {
      const { sql, p } = buildWhere(q);
      const size = Math.min(Math.max(Number(q.size) || 50, 10), 500);
      const page = Math.max(Number(q.page) || 1, 1);
      const rows = db.prepare(`${SELECT} ${sql} ${orderBy(q)} LIMIT ${size} OFFSET ${(page - 1) * size}`).all(p).map(shape);
      const summary = db.prepare(`SELECT kind, COUNT(*) n, COALESCE(SUM(total),0) total, COALESCE(SUM(vat),0) vat,
        COALESCE(SUM(base_amount),0) base FROM invoices ${sql} GROUP BY kind`).all(p);
      const count = summary.reduce((s, r) => s + r.n, 0);
      return send(res, 200, "application/json", JSON.stringify({ rows, summary, count, page, size }));
    }
    if (u.pathname === "/api/export.xlsx") return await exportExcel(q, res);
    send(res, 404, "text/plain; charset=utf-8", "not found");
  } catch (err) {

    console.error(err);
    send(res, 500, "text/plain; charset=utf-8", "error: " + err.message);
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`Invoices dashboard: http://localhost:${PORT}`));