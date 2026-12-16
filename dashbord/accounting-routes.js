const express = require("express");
const path = require("path");
const Database = require("better-sqlite3");
require("./notices-db"); // مطمئن می‌شود جدولهای ابلاغیه وجود دارند

const router = express.Router();
const db = new Database(path.join(__dirname, "data", "invoices.db"), { readonly: true });
db.pragma("busy_timeout = 5000");

// معتبر: نه باطل‌شده، و نه جایگزین‌شده با یک صورتحساب اصلاحی فعال
const BASE = `(SELECT i.*, CASE
  WHEN COALESCE(i.status,'') LIKE '%باطل%' THEN 'cancelled'
  WHEN EXISTS (SELECT 1 FROM invoices c WHERE c.kind = i.kind AND c.ref_tax_id = i.tax_id
      AND COALESCE(c.subject,'') LIKE '%اصلاح%' AND COALESCE(c.status,'') NOT LIKE '%باطل%'
      AND c.missing_since IS NULL) THEN 'replaced'
  ELSE 'valid' END AS validity FROM invoices i) AS t`;
const VALID = `missing_since IS NULL AND validity='valid' AND COALESCE(subject,'') NOT LIKE '%ابطال%'`;
const SIDE = `CASE WHEN kind='buy' THEN 'buy' ELSE 'sell' END`;

const ascii = s => String(s == null ? "" : s)
  .replace(/[\u06f0-\u06f9]/g, c => c.charCodeAt(0) - 0x06f0)
  .replace(/[\u0660-\u0669]/g, c => c.charCodeAt(0) - 0x0660);
const norm = s => ascii(s).replace(/\u064A/g, "\u06CC").replace(/\u0643/g, "\u06A9");
const daysOf = s => { const m = ascii(s).match(/\d+/); return m ? Number(m[0]) : null; };
const sum = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);

const CAT = { exec: "اجرایی", demand: "مطالبه", hearing: "جلسه استماع / رأی هیأت", assess: "تشخیص", final: "قطعی", other: "سایر" };
const CAT_ORDER = ["exec", "demand", "hearing", "assess", "final", "other"];
const catOf = t => {
  const s = norm(t);
  if (/استماع|حل اختلاف/.test(s)) return "hearing";
  if (/اجرایی/.test(s)) return "exec";
  if (/مطالبه/.test(s)) return "demand";
  if (/تشخیص/.test(s)) return "assess";
  if (/قطعی/.test(s)) return "final";
  return "other";
};

const Z = { n: 0, base: 0, vat: 0, total: 0, pend_vat: 0, pend_total: 0 };

router.get("/overview", (req, res) => {
  try {
    const periods = db.prepare("SELECT DISTINCT period_code p FROM invoices WHERE missing_since IS NULL ORDER BY p DESC").all().map(r => r.p);
    const period = periods.includes(req.query.period) ? req.query.period : (periods[0] || null);
    const P = { period };

    const tot = {};
    for (const r of db.prepare(`SELECT ${SIDE} AS side, COUNT(*) n,
        COALESCE(SUM(base_amount),0) base, COALESCE(SUM(vat),0) vat, COALESCE(SUM(total),0) total,
        COALESCE(SUM(CASE WHEN status='در انتظار واکنش' THEN vat END),0) pend_vat,
        COALESCE(SUM(CASE WHEN status='در انتظار واکنش' THEN total END),0) pend_total
      FROM ${BASE} WHERE period_code=@period AND ${VALID} GROUP BY side`).all(P)) tot[r.side] = r;

    const excluded = db.prepare(`SELECT ${SIDE} AS side, validity v, COUNT(*) n, COALESCE(SUM(total),0) total, COALESCE(SUM(vat),0) vat
      FROM ${BASE} WHERE period_code=@period AND missing_since IS NULL AND validity<>'valid' GROUP BY side, validity`).all(P);

    const daily = db.prepare(`SELECT issue_key AS d, ${SIDE} AS side, COUNT(*) n, COALESCE(SUM(total),0) total
      FROM ${BASE} WHERE period_code=@period AND ${VALID} AND issue_key IS NOT NULL GROUP BY d, side ORDER BY d`).all(P);

    const statuses = db.prepare(`SELECT ${SIDE} AS side, COALESCE(status,'') status, COUNT(*) n, COALESCE(SUM(total),0) total
      FROM invoices WHERE missing_since IS NULL AND period_code=@period GROUP BY side, status ORDER BY n DESC`).all(P);

    const partyRows = db.prepare(`SELECT ${SIDE} AS side, COALESCE(party_id, party_name) pid, MAX(party_name) name, COUNT(*) n, COALESCE(SUM(total),0) total
      FROM ${BASE} WHERE period_code=@period AND ${VALID} GROUP BY side, pid ORDER BY total DESC`).all(P);
    const topOf = side => partyRows.filter(r => r.side === side).slice(0, 6);

    const methods = db.prepare(`SELECT ${SIDE} AS side, COALESCE(settlement_method,'نامشخص') m, COUNT(*) n, COALESCE(SUM(total),0) total
      FROM ${BASE} WHERE period_code=@period AND ${VALID} GROUP BY side, m`).all(P);

    const exportN = db.prepare("SELECT COUNT(*) n FROM invoices WHERE kind='sell-export' AND missing_since IS NULL AND period_code=@period").get(P).n;

    // موارد در انتظار واکنش (همهی دورهها مهلت واکنش از ستون اصلی اکسل خوانده میشود)
    const pend = db.prepare(`SELECT ${SIDE} AS side, tax_id, party_name, issue_date, total, vat,
        json_extract(raw_json,'$."زمان باقیمانده جهت واکنش خریدار"') rem
      FROM ${BASE} WHERE ${VALID} AND status='در انتظار واکنش'`).all().map(r => ({ ...r, days: daysOf(r.rem) }));
    const pendOf = side => {
      const rows = pend.filter(r => r.side === side);
      const ds = rows.map(r => r.days).filter(x => x != null);
      return { n: rows.length, total: sum(rows, "total"), vat: sum(rows, "vat"), minDays: ds.length ? Math.min(...ds) : null, urgent: ds.filter(x => x <= 7).length };
    };
    const buyList = pend.filter(r => r.side === "buy")
      .sort((a, b) => (a.days == null ? 999 : a.days) - (b.days == null ? 999 : b.days))
      .slice(0, 10).map(r => ({ tax_id: r.tax_id, party_name: r.party_name, issue_date: r.issue_date, total: r.total, vat: r.vat, days: r.days }));

    // ماندهی نسیه (همهی دورهها)
    const credit = { buy: { n: 0, bal: 0 }, sell: { n: 0, bal: 0 } };
    for (const r of db.prepare(`SELECT ${SIDE} AS side, COUNT(*) n, COALESCE(SUM(settlement_balance),0) bal
      FROM ${BASE} WHERE ${VALID} AND COALESCE(settlement_balance,0)>0 GROUP BY side`).all()) credit[r.side] = { n: r.n, bal: r.bal };

    const limit = db.prepare(`SELECT ${SIDE} AS side, COUNT(*) n, COALESCE(SUM(total),0) total
      FROM ${BASE} WHERE ${VALID} AND COALESCE(limit_status,'')<>'' GROUP BY side`).all();

    // ابلاغیهها
    const notices = db.prepare("SELECT notice_id, paper_type, paper_status, notice_date, notice_key, first_seen_at FROM notices WHERE missing_since IS NULL ORDER BY notice_key DESC, notice_id").all();
    const baseT = db.prepare("SELECT MIN(started_at) t FROM notice_import_log WHERE status='ok'").get().t;
    const since = new Date(Date.now() - 14 * 864e5).toISOString();
    const isNew = n => !!(baseT && n.first_seen_at > baseT && n.first_seen_at >= since);
    const cats = {};
    const byMonth = {};
    for (const n of notices) {
      const c = catOf(n.paper_type);
      if (!cats[c]) cats[c] = { key: c, label: CAT[c], n: 0, fresh: 0, last: null };
      cats[c].n++;
      if (isNew(n)) cats[c].fresh++;
      if (!cats[c].last) cats[c].last = String(n.notice_date || "").split(" ")[0];
      const k = String(n.notice_key || "").slice(0, 6);
      if (k.length === 6) byMonth[k] = (byMonth[k] || 0) + 1;
    }
    const noticeOut = {
      total: notices.length,
      fresh: notices.filter(isNew).length,
      cats: CAT_ORDER.filter(k => cats[k]).map(k => cats[k]),
      months: Object.keys(byMonth).sort().slice(-12).map(k => ({ ym: k.slice(0, 4) + "/" + k.slice(4), n: byMonth[k] })),
      recent: notices.slice(0, 8).map(n => ({
        date: String(n.notice_date || "").split(" ")[0], type: n.paper_type, status: n.paper_status,
        cat: catOf(n.paper_type), fresh: isNew(n),
      })),
    };

    const sync = {
      invoices: db.prepare("SELECT MAX(started_at) t FROM import_log WHERE status IN ('ok','unchanged')").get().t,
      notices: db.prepare("SELECT MAX(started_at) t FROM notice_import_log WHERE status IN ('ok','unchanged')").get().t,
    };

    res.json({
      period, periods,
      totals: { sell: tot.sell || Z, buy: tot.buy || Z },
      excluded, daily, statuses,
      parties: { buy: topOf("buy"), sell: topOf("sell") },
      methods, exportN,
      pending: { buy: pendOf("buy"), sell: pendOf("sell"), buyList },
      credit, limit, notices: noticeOut, sync,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;