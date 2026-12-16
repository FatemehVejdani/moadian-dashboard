const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

const DATA_DIR = path.resolve(__dirname, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, "runs.db"));
// Two processes (dashboard server and step1.js) write to this file.
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  site TEXT,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK(status IN ('running','success','failed','stopped')),
  error TEXT,
  pid INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0
);

-- kind = 'activity': plain event for accountants (step = event code, detail = JSON params)
-- kind = 'technical': developer details, admin only
CREATE TABLE IF NOT EXISTS run_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  ts TEXT NOT NULL,

  step TEXT NOT NULL,
  detail TEXT,
  artifact_path TEXT,
  kind TEXT NOT NULL DEFAULT 'technical'
);

CREATE TABLE IF NOT EXISTS extracted_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  field_name TEXT NOT NULL,
  field_value TEXT,
  exported_to_shaygan INTEGER NOT NULL DEFAULT 0,
  created_at TEXT,
  exported_at TEXT
);

CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('excel','screenshot','dump')),
  label TEXT,
  path TEXT NOT NULL,       -- relative to the artifacts folder
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_steps_run ON run_steps(run_id);
CREATE INDEX IF NOT EXISTS idx_records_run ON extracted_records(run_id);
CREATE INDEX IF NOT EXISTS idx_files_run ON files(run_id);
`);

// Migration for databases created by the previous version.
function addColumn(table, column, ddl) {

  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
addColumn("run_steps", "kind", "TEXT NOT NULL DEFAULT 'technical'");
addColumn("extracted_records", "created_at", "TEXT");
addColumn("extracted_records", "exported_at", "TEXT");
db.exec("CREATE INDEX IF NOT EXISTS idx_steps_kind ON run_steps(kind, id)");

const now = () => new Date().toISOString();

const stmts = {
  createRun: db.prepare("INSERT INTO runs (started_at, site, pid) VALUES (?, ?, ?)"),
  setPid: db.prepare("UPDATE runs SET pid = ? WHERE id = ?"),
  setAttempts: db.prepare("UPDATE runs SET attempts = ? WHERE id = ?"),
  finishRun: db.prepare(
    "UPDATE runs SET status = ?, finished_at = ?, error = ?, pid = NULL WHERE id = ?"
  ),
  addStep: db.prepare(
    "INSERT INTO run_steps (run_id, ts, step, detail, artifact_path, kind) VALUES (?, ?, ?, ?, ?, ?)"
  ),
  addRecord: db.prepare(
    "INSERT INTO extracted_records (run_id, field_name, field_value, created_at) VALUES (?, ?, ?, ?)"
  ),
  setExported: db.prepare(
    "UPDATE extracted_records SET exported_to_shaygan = ?, exported_at = ? WHERE id = ?"
  ),
  addFile: db.prepare(
    "INSERT INTO files (run_id, kind, label, path, created_at) VALUES (?, ?, ?, ?, ?)"
  ),
};

module.exports = {

  db,
  now,
  createRun(site, pid = null) {
    return Number(stmts.createRun.run(now(), site, pid).lastInsertRowid);
  },
  setPid(runId, pid) {
    stmts.setPid.run(pid, runId);
  },
  setAttempts(runId, n) {
    stmts.setAttempts.run(n, runId);
  },
  finishRun(runId, status, error = null) {
    stmts.finishRun.run(status, now(), error, runId);
  },
  // Developer-level detail (admin only).
  addStep(runId, step, detail = null, artifactPath = null, kind = "technical") {
    stmts.addStep.run(runId, now(), step, detail, artifactPath, kind);
  },
  // Accountant-level event: code + optional params object.
  addActivity(runId, code, params = null) {
    stmts.addStep.run(
      runId, now(), code, params ? JSON.stringify(params) : null, null, "activity"
    );
  },
  addRecord(runId, name, value) {
    stmts.addRecord.run(runId, name, value, now());
  },
  setExported(recordId, flag) {
    stmts.setExported.run(flag ? 1 : 0, flag ? now() : null, recordId);
  },
  addFile(runId, kind, label, relPath) {
    stmts.addFile.run(runId, kind, label, relPath, now());

  },
};