const express = require("express");
const { db, now } = require("./invoices-db");

const router = express.Router();
// One read-state per role (admin / viewer). Return "all" here to share one between both.
const who = (req) => (req.role === "admin" ? "admin" : "viewer");
const KINDS = new Set(["buy", "sell-internal", "sell-export"]);
const okKey = (k) => {
  const s = String(k);
  const i = s.indexOf("|");
  return i > 0 && i < s.length - 1 && s.length <= 100 && !/\s/.test(s) && KINDS.has(s.slice(0, i));
};
const okStamp = (s) => typeof s === "string" && s.length > 0 && s.length <= 40;

db.exec(`
CREATE TABLE IF NOT EXISTS invoice_reads (
  reader TEXT NOT NULL,
  inv_key TEXT NOT NULL,      -- "kind|tax_id"
  stamp TEXT NOT NULL,        -- the change time that was current when it was read
  read_at TEXT NOT NULL,
  PRIMARY KEY (reader, inv_key)
);
CREATE TABLE IF NOT EXISTS invoice_reads_init (
  reader TEXT PRIMARY KEY,
  at TEXT NOT NULL
);
`);

const upsert = db.prepare(`INSERT INTO invoice_reads (reader, inv_key, stamp, read_at) VALUES (?, ?, ?, ?)
  ON CONFLICT(reader, inv_key) DO UPDATE SET stamp = excluded.stamp, read_at = excluded.read_at`);

router.get("/", (req, res, next) => {
  try {
    const w = who(req);
    const init = !!db.prepare("SELECT 1 FROM invoice_reads_init WHERE reader = ?").get(w);
    const seen = {};
    for (const r of db.prepare("SELECT inv_key, stamp FROM invoice_reads WHERE reader = ?").all(w)) seen[r.inv_key] = r.stamp;
    res.json({ init, seen });
  } catch (e) { next(e); }
});

// body: { items: [{ key, stamp }, ...] }  (the client sends small chunks)
router.post("/", (req, res, next) => {
  try {
    const items = req.body && req.body.items;
    if (!Array.isArray(items) || items.length > 1000) return res.status(400).json({ error: "bad items" });
    const w = who(req), t = now();
    db.transaction(() => {
      for (const it of items) if (it && okKey(it.key) && okStamp(it.stamp)) upsert.run(w, it.key, it.stamp, t);
    })();
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// marks the one-time carry-over of this role as done
router.post("/init", (req, res, next) => {
  try {
    db.prepare("INSERT OR IGNORE INTO invoice_reads_init (reader, at) VALUES (?, ?)").run(who(req), now());
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;