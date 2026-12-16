const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const store = require("./db");
const { db } = store;

const DATASET_DIR = path.resolve(__dirname, "dataset");
const IMG_DIR = path.join(DATASET_DIR, "captchas");
fs.mkdirSync(IMG_DIR, { recursive: true });

db.exec(`
CREATE TABLE IF NOT EXISTS captchas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER REFERENCES runs(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  sha1 TEXT NOT NULL UNIQUE,   -- same image bytes are stored only once
  path TEXT NOT NULL,          -- relative to the dataset folder
  ocr_candidates TEXT,         -- JSON array from the OCR server (first sighting)
  label TEXT,                  -- known correct text, if any
  label_source TEXT CHECK(label_source IN ('login_accepted', 'manual'))
);
CREATE TABLE IF NOT EXISTS captcha_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  captcha_id INTEGER NOT NULL REFERENCES captchas(id) ON DELETE CASCADE,
  run_id INTEGER,
  ts TEXT NOT NULL,
  candidate TEXT NOT NULL,
  result TEXT NOT NULL CHECK(result IN ('accepted', 'rejected'))
);
CREATE INDEX IF NOT EXISTS idx_attempts_captcha ON captcha_attempts(captcha_id);
CREATE INDEX IF NOT EXISTS idx_captchas_run ON captchas(run_id);
`);


const parseJson = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const csvCell = v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;

// Stores the original image bytes. Returns the captcha id.
function saveCaptcha(runId, buffer, ocrCandidates = null) {
  const sha1 = crypto.createHash("sha1").update(buffer).digest("hex");
  const existing = db.prepare("SELECT id FROM captchas WHERE sha1 = ?").get(sha1);
  if (existing) return { id: existing.id, isNew: false };

  const info = db.prepare(
    "INSERT INTO captchas (run_id, created_at, sha1, path, ocr_candidates) VALUES (?, ?, ?, '', ?)"
  ).run(runId, store.now(), sha1, ocrCandidates ? JSON.stringify(ocrCandidates) : null);
  const id = Number(info.lastInsertRowid);
  const rel = `captchas/${String(id).padStart(6, "0")}.png`;
  try {
    fs.writeFileSync(path.join(DATASET_DIR, rel), buffer);
  } catch (e) {
    db.prepare("DELETE FROM captchas WHERE id = ?").run(id);
    throw e;
  }
  db.prepare("UPDATE captchas SET path = ? WHERE id = ?").run(rel, id);
  return { id, isNew: true };
}

// An accepted candidate becomes the label unless a manual label already exists.
function recordAttempt(captchaId, runId, candidate, accepted) {
  db.prepare(
    "INSERT INTO captcha_attempts (captcha_id, run_id, ts, candidate, result) VALUES (?, ?, ?, ?, ?)"
  ).run(captchaId, runId, store.now(), candidate, accepted ? "accepted" : "rejected");
  if (accepted) {
    db.prepare(`

      UPDATE captchas SET label = ?, label_source = 'login_accepted'
      WHERE id = ? AND (label_source IS NULL OR label_source = 'login_accepted')`
    ).run(candidate, captchaId);
    writeLabelsCsv();
  }

}

// Manual label from the dashboard. Empty text clears the label.
function setLabel(id, text) {
  const label = String(text || "").trim();
  const r = label
    ? db.prepare("UPDATE captchas SET label = ?, label_source = CASE WHEN label = ? THEN label_source ELSE 'manual' END WHERE id = ?").run(label, label, id)
    : db.prepare("UPDATE captchas SET label = NULL, label_source = NULL WHERE id = ?").run(id);
  writeLabelsCsv();
  return r.changes > 0;
}

function labelsCsv() {
  const rows = db.prepare(
    "SELECT path, label, label_source FROM captchas WHERE label IS NOT NULL ORDER BY id"
  ).all();
  return ["file,label,source"]
    .concat(rows.map(r => [r.path, r.label, r.label_source].map(csvCell).join(",")))
    .join("\n") + "\n";
}

function writeLabelsCsv() {
  fs.writeFileSync(path.join(DATASET_DIR, "labels.csv"), labelsCsv(), "utf8");
}
function allCsv() {
  const rows = db.prepare(`
    SELECT c.id, c.path, c.run_id, c.created_at, c.ocr_candidates, c.label, c.label_source,
      (SELECT COUNT(*) FROM captcha_attempts a WHERE a.captcha_id = c.id) AS attempts,
      (SELECT COUNT(*) FROM captcha_attempts a WHERE a.captcha_id = c.id AND a.result = 'accepted') AS accepted
    FROM captchas c ORDER BY c.id`).all();
  const head = ["id", "file", "run_id", "created_at", "ocr_first_guess", "ocr_candidates",
    "attempts", "result", "label", "label_source", "ocr_correct"];
  const lines = rows.map(r => {
    const cands = parseJson(r.ocr_candidates) || [];
    const result = r.accepted > 0 ? "accepted" : r.attempts > 0 ? "rejected" : "none";
    const correct = r.label && cands.length ? (cands[0] === r.label ? "yes" : "no") : "";
    return [r.id, r.path, r.run_id, r.created_at, cands[0] || "", cands.join("|"),
      r.attempts, result, r.label, r.label_source, correct].map(csvCell).join(",");
  });
  return "\uFEFFsep=,\r\n" + [head.join(",")].concat(lines).join("\r\n") + "\r\n";
}

function listCaptchas({ limit = 60, before = null, labeled = null, runId = null } = {}) {
  const where = [];

  const args = [];
  if (before) { where.push("c.id < ?"); args.push(before); } 
  if (labeled === true) where.push("c.label IS NOT NULL");
  if (labeled === false) where.push("c.label IS NULL");
  if (runId) {
    where.push("(c.run_id = ? OR c.id IN (SELECT captcha_id FROM captcha_attempts WHERE run_id = ?))");
    args.push(runId, runId);
  }
  const rows = db.prepare(`
    SELECT c.id, c.run_id, c.created_at, c.label, c.label_source, c.ocr_candidates,
      (SELECT json_group_array(json_object('candidate', a.candidate, 'result', a.result))
         FROM captcha_attempts a WHERE a.captcha_id = c.id) AS attempts
    FROM captchas c
    ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY c.id DESC LIMIT ?`).all(...args, limit);
  return rows.map(r => ({
    ...r,
    ocr_candidates: parseJson(r.ocr_candidates) || [],
    attempts: parseJson(r.attempts) || [],
  }));
}

function stats() {
  return db.prepare(`
    SELECT COUNT(*) AS total,
      COALESCE(SUM(label IS NOT NULL), 0) AS labeled,
      COALESCE(SUM(label_source = 'manual'), 0) AS manual,
      COALESCE(SUM(label_source = 'login_accepted'), 0) AS auto
    FROM captchas`).get();
}

function imagePath(id) {

  const row = db.prepare("SELECT path FROM captchas WHERE id = ?").get(id);
  if (!row || !row.path) return null;
  const abs = path.resolve(DATASET_DIR, row.path);
  if (!abs.startsWith(IMG_DIR + path.sep) || !fs.existsSync(abs)) return null;
  return abs;
}

module.exports = {
  saveCaptcha, recordAttempt, setLabel, labelsCsv, writeLabelsCsv,
  listCaptchas, stats, imagePath, DATASET_DIR, allCsv,
};