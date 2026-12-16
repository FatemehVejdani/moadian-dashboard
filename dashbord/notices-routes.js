const express = require("express");
const path = require("path");
const Database = require("better-sqlite3");
const ExcelJS = require("exceljs");
require("./notices-db"); // makes sure the notices tables exist

const router = express.Router();
const db = new Database(path.join(__dirname, "data", "invoices.db"), { readonly: true });
db.pragma("busy_timeout = 5000");

const NEW_DAYS = 14;
const COLS = [
  { key: "notice_date", title: "تاریخ ابلاغ", sort: "notice_key" },
  { key: "issue_date", title: "تاریخ صدور", sort: "issue_key" },
  { key: "paper_type", title: "نوع برگه مالیاتی", sort: "paper_type" },
  { key: "paper_status", title: "وضعیت برگه", sort: "paper_status" },
  { key: "show_status", title: "وضعیت نمایش", sort: "show_status" },
  { key: "notice_id", title: "شناسه یکتای ابلاغ", sort: "notice_id" },
  { key: "related_tracking_no", title: "شماره رهگیری مرتبط", sort: "related_tracking_no" },
  { key: "national_id", title: "شماره/شناسه ملی", sort: "national_id" },
  { key: "state", title: "وضعیت ردیف", sort: "first_seen_at" },
];
const SORTABLE = new Set(COLS.map((c) => c.sort));

const ascii = (s) => String(s)
  .replace(/[\u06f0-\u06f9]/g, (c) => c.charCodeAt(0) - 0x06f0)
  .replace(/[\u0660-\u0669]/g, (c) => c.charCodeAt(0) - 0x0660);
const norm = (s) => ascii(s).replace(/\u064A/g, "\u06CC").replace(/\u0643/g, "\u06A9");
const dateKey = (s) => {
  const m = s ? ascii(s).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/) : null;
  return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]) : null;
};
const keyToDate = (k) => { const s = String(k || ""); return s.length === 8 ? `${s.slice(0, 4)}/${s.slice(4, 6)}/${s.slice(6)}` : ""; };

// "new" = first seen after the very first import, within the last NEW_DAYS days
function newInfo() {
  const base = db.prepare("SELECT MIN(started_at) t FROM notice_import_log WHERE status='ok'").get().t;
  const since = new Date(Date.now() - NEW_DAYS * 864e5).toISOString();
  return { base, since };
}

function buildWhere(q, skip = []) {
  const w = [], p = {};
  const on = (k) => !skip.includes(k);
  if (q.type && on("type")) { w.push("paper_type=@type"); p.type = norm(q.type); }
  if (q.status && on("status")) { w.push("paper_status=@status"); p.status = norm(q.status); }
  const field = q.by === "issue" ? "issue_key" : "notice_key";
  const from = dateKey(q.from), to = dateKey(q.to);
  if (from) { w.push(`${field}>=@from`); p.from = from; }
  if (to) { w.push(`${field}<=@to`); p.to = to; }
  if (q.q) {
    w.push("(notice_id LIKE @q OR paper_type LIKE @q OR national_id LIKE @q OR related_tracking_no LIKE @q OR paper_status LIKE @q)");
    p.q = "%" + norm(q.q).trim() + "%";
  }
  if (q.row === "missing") w.push("missing_since IS NOT NULL");
  else if (q.row !== "all") w.push("missing_since IS NULL");
  if (q.onlyNew === "1") {
    const n = newInfo();
    if (n.base) { w.push("first_seen_at > @nb AND first_seen_at >= @ns"); p.nb = n.base; p.ns = n.since; }
    else w.push("0");
  }
  return { sql: w.length ? "WHERE " + w.join(" AND ") : "", p };
}

function orderBy(q) {
  const col = SORTABLE.has(q.sort) ? q.sort : "notice_key";
  return `ORDER BY ${col} ${q.dir === "asc" ? "ASC" : "DESC"}, notice_id`;
}

const SELECT = `SELECT notice_id, paper_type, national_id, related_tracking_no, issue_date, notice_date,
  show_status, paper_status, first_seen_at, missing_since FROM notices`;

function shaper() {
  const n = newInfo();
  return (r) => {
    const isNew = !r.missing_since && !!n.base && r.first_seen_at > n.base && r.first_seen_at >= n.since;
    return { ...r, isNew, state: r.missing_since ? "حذف‌شده از سامانه" : (isNew ? "جدید" : "") };
  };
}

router.get("/meta", (req, res, next) => {
  try {
    const n = newInfo();
    const t = db.prepare("SELECT COUNT(*) n, MAX(notice_key) mx FROM notices WHERE missing_since IS NULL").get();
    const missing = db.prepare("SELECT COUNT(*) n FROM notices WHERE missing_since IS NOT NULL").get().n;
    const newCount = n.base
      ? db.prepare("SELECT COUNT(*) n FROM notices WHERE missing_since IS NULL AND first_seen_at > ? AND first_seen_at >= ?").get(n.base, n.since).n
      : 0;
    const types = db.prepare("SELECT paper_type t, COUNT(*) n FROM notices WHERE missing_since IS NULL GROUP BY paper_type ORDER BY n DESC").all();
    const last = db.prepare("SELECT started_at, status, message FROM notice_import_log ORDER BY id DESC LIMIT 1").get() || null;
    const lastOk = db.prepare("SELECT MAX(started_at) t FROM notice_import_log WHERE status IN ('ok','unchanged')").get().t;
    res.json({ cols: COLS, types, total: t.n, lastNotice: keyToDate(t.mx), missing, newCount, newDays: NEW_DAYS, lastSync: lastOk, last });
  } catch (e) { next(e); }
});

router.get("/list", (req, res, next) => {
  try {
    const q = req.query;
    const full = buildWhere(q);
    const size = Math.min(Math.max(Number(q.size) || 100, 10), 1000);
    const page = Math.max(Number(q.page) || 1, 1);
    const shape = shaper();
    const rows = db.prepare(`${SELECT} ${full.sql} ${orderBy(q)} LIMIT ${size} OFFSET ${(page - 1) * size}`).all(full.p).map(shape);
    const count = db.prepare(`SELECT COUNT(*) n FROM notices ${full.sql}`).get(full.p).n;
    const st = buildWhere(q, ["status"]);
    const statuses = db.prepare(`SELECT paper_status s, COUNT(*) n FROM notices ${st.sql} GROUP BY paper_status ORDER BY n DESC`).all(st.p);
    res.json({ rows, count, statuses, page, size });
  } catch (e) { next(e); }
});

router.get("/export.xlsx", async (req, res, next) => {
  try {
    const q = req.query;
    const { sql, p } = buildWhere(q);
    const shape = shaper();
    const rows = db.prepare(`${SELECT} ${sql} ${orderBy(q)}`).all(p).map(shape);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("ابلاغیه‌ها", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
    ws.columns = COLS.map((c) => ({
      header: c.title, key: c.key,
      width: c.key === "paper_type" ? 44 : c.key === "notice_id" || c.key === "related_tracking_no" ? 24 : 18,
      style: { numFmt: "@" },
    }));
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF7" } };
    rows.forEach((r) => ws.addRow(r));
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLS.length } };
    const buf = await wb.xlsx.writeBuffer();
    res.set({
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="notices-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      "Cache-Control": "no-store",
    });
    res.send(Buffer.from(buf));
  } catch (e) { next(e); }
});

module.exports = router;
