const crypto = require("crypto");
const { db, now } = require("./invoices-db");

db.exec(`
CREATE TABLE IF NOT EXISTS notices (
  notice_id TEXT PRIMARY KEY,
  paper_type TEXT, national_id TEXT, related_tracking_no TEXT,
  issue_date TEXT, issue_key INTEGER, notice_date TEXT, notice_key INTEGER,
  show_status TEXT, paper_status TEXT,
  row_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  missing_since TEXT
);
CREATE INDEX IF NOT EXISTS idx_notices_notice ON notices(notice_key);
CREATE INDEX IF NOT EXISTS idx_notices_type ON notices(paper_type);
CREATE TABLE IF NOT EXISTS notice_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  notice_id TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  changes TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nothist ON notice_history(notice_id);
CREATE TABLE IF NOT EXISTS notice_import_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  rows INTEGER, inserted INTEGER, updated INTEGER, unchanged INTEGER,
  restored INTEGER, newly_missing INTEGER, skipped INTEGER,
  status TEXT NOT NULL CHECK(status IN ('ok','unchanged','error')),
  message TEXT
);
`);

const FIELDS = ["paper_type", "national_id", "related_tracking_no", "issue_date", "notice_date", "show_status", "paper_status"];
const dateKey = (s) => {
  const m = String(s || "").match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]) : null;
};
const hashOf = (r) => crypto.createHash("sha1").update(JSON.stringify(FIELDS.map((f) => r[f] ?? ""))).digest("hex");

function importNotices(rows) {
  const t = now();
  const stats = { rows: rows.length, inserted: 0, updated: 0, unchanged: 0, restored: 0, newly_missing: 0, skipped: 0 };
  const existing = new Map(db.prepare("SELECT * FROM notices").all().map((r) => [r.notice_id, r]));
  if (rows.length === 0 && existing.size > 0) {
    throw new Error(`0 rows fetched but the database has ${existing.size}. Refusing to change anything.`);
  }

  const insert = db.prepare(`INSERT INTO notices
    (notice_id, paper_type, national_id, related_tracking_no, issue_date, issue_key, notice_date, notice_key,
     show_status, paper_status, row_hash, first_seen_at, updated_at)
    VALUES (@notice_id, @paper_type, @national_id, @related_tracking_no, @issue_date, @issue_key, @notice_date, @notice_key,
     @show_status, @paper_status, @row_hash, @t, @t)`);
  const update = db.prepare(`UPDATE notices SET paper_type=@paper_type, national_id=@national_id,
    related_tracking_no=@related_tracking_no, issue_date=@issue_date, issue_key=@issue_key, notice_date=@notice_date,
    notice_key=@notice_key, show_status=@show_status, paper_status=@paper_status, row_hash=@row_hash,
    updated_at=@t, missing_since=NULL WHERE notice_id=@notice_id`);
  const restore = db.prepare("UPDATE notices SET missing_since=NULL, updated_at=@t WHERE notice_id=@id");
  const markMissing = db.prepare("UPDATE notices SET missing_since=@t, updated_at=@t WHERE notice_id=@id");
  const hist = db.prepare("INSERT INTO notice_history (notice_id, changed_at, changes) VALUES (?, ?, ?)");

  const seen = new Set();
  db.transaction(() => {
    for (const r of rows) {
      if (!r.notice_id || seen.has(r.notice_id)) { stats.skipped++; continue; }
      seen.add(r.notice_id);
      const p = {
        notice_id: r.notice_id, paper_type: r.paper_type, national_id: r.national_id,
        related_tracking_no: r.related_tracking_no, issue_date: r.issue_date, issue_key: dateKey(r.issue_date),
        notice_date: r.notice_date, notice_key: dateKey(r.notice_date), show_status: r.show_status,
        paper_status: r.paper_status, row_hash: hashOf(r), t,
      };
      const old = existing.get(r.notice_id);
      if (!old) { insert.run(p); stats.inserted++; continue; }
      const changes = {};
      for (const f of FIELDS) if ((old[f] ?? "") !== (r[f] ?? "")) changes[f] = [old[f], r[f]];
      const wasMissing = !!old.missing_since;
      if (Object.keys(changes).length) {
        update.run(p);
        hist.run(r.notice_id, t, JSON.stringify(changes));
        stats.updated++;
      } else if (wasMissing) {
        restore.run({ id: r.notice_id, t });
      } else {
        stats.unchanged++;
      }
      if (wasMissing) stats.restored++;
    }
    for (const [id, old] of existing) {
      if (!seen.has(id) && !old.missing_since) { markMissing.run({ id, t }); stats.newly_missing++; }
    }
  })();

  const changed = stats.inserted + stats.updated + stats.restored + stats.newly_missing;
  db.prepare(`INSERT INTO notice_import_log (started_at, rows, inserted, updated, unchanged, restored, newly_missing, skipped, status, message)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`)
    .run(t, stats.rows, stats.inserted, stats.updated, stats.unchanged, stats.restored, stats.newly_missing, stats.skipped, changed ? "ok" : "unchanged");
  return stats;
}

function logNoticeError(message) {
  db.prepare("INSERT INTO notice_import_log (started_at, status, message) VALUES (?, 'error', ?)").run(now(), String(message).slice(0, 500));
}

module.exports = { importNotices, logNoticeError };
