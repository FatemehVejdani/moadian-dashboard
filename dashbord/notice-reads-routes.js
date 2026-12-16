const express = require("express");
const { db, now } = require("./invoices-db");
require("./notices-db"); // makes sure the notices tables exist

const router = express.Router();
const READERS = ["admin", "viewer"];
const isId = (s) => /^\d{6,20}$/.test(String(s));
// One read-set per role. Return "all" here if admin and viewer should share one.
const who = (req) => (req.role === "admin" ? "admin" : "viewer");

const existed = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='notice_reads'").get();
db.exec(`CREATE TABLE IF NOT EXISTS notice_reads (
  reader TEXT NOT NULL,
  notice_id TEXT NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (reader, notice_id)
)`);
if (!existed) {
  // First start: everything that exists today counts as already read.
  const t = now();
  const ins = db.prepare("INSERT OR IGNORE INTO notice_reads (reader, notice_id, read_at) VALUES (?, ?, ?)");
  db.transaction(() => {
    for (const r of db.prepare("SELECT notice_id FROM notices").all()) {
      for (const w of READERS) ins.run(w, r.notice_id, t);
    }
  })();
}

router.get("/ids", (req, res, next) => {
  try {
    const rows = db.prepare("SELECT notice_id FROM notice_reads WHERE reader = ?").all(who(req));
    res.json({ read: rows.map((r) => r.notice_id) });
  } catch (e) { next(e); }
});

router.post("/", (req, res, next) => {
  try {
    const id = req.body && req.body.id;
    if (!isId(id)) return res.status(400).json({ error: "bad id" });
    if (!db.prepare("SELECT 1 FROM notices WHERE notice_id = ?").get(String(id))) {
      return res.status(404).json({ error: "not found" });
    }
    db.prepare("INSERT OR IGNORE INTO notice_reads (reader, notice_id, read_at) VALUES (?, ?, ?)")
      .run(who(req), String(id), now());
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;