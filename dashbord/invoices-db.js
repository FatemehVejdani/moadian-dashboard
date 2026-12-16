const Database = require("better-sqlite3");
const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, "invoices.db"));
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");

db.exec(`
CREATE TABLE IF NOT EXISTS invoices (
  kind TEXT NOT NULL CHECK(kind IN ('buy', 'sell-internal', 'sell-export')),
  tax_id TEXT NOT NULL,
  period_code TEXT NOT NULL,
  invoice_type TEXT, pattern TEXT, subject TEXT, role TEXT,
  status TEXT, calc_status TEXT, export_status TEXT, limit_status TEXT,
  issue_date TEXT, issue_key INTEGER, inserted_at TEXT, inserted_key INTEGER,
  party_id TEXT, party_eco TEXT, party_name TEXT, party_brand TEXT, party_kind TEXT,
  branch TEXT, settlement_method TEXT, period_text TEXT, ref_tax_id TEXT,
  reaction_at TEXT, cancel_ref_date TEXT, customs_date TEXT, customs_no TEXT,
  total INTEGER, vat INTEGER, base_amount INTEGER, settlement_balance INTEGER,
  raw_json TEXT NOT NULL,       -- the full original row, keyed by the original column names
  row_hash TEXT NOT NULL,       -- changes when any value in the row changes
  first_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  missing_since TEXT,           -- set when a later file no longer contains the invoice
  PRIMARY KEY (kind, tax_id)
);
CREATE INDEX IF NOT EXISTS idx_inv_period ON invoices(kind, period_code);
CREATE INDEX IF NOT EXISTS idx_inv_issue ON invoices(issue_key);

CREATE INDEX IF NOT EXISTS idx_inv_inserted ON invoices(inserted_key);
CREATE INDEX IF NOT EXISTS idx_inv_status ON invoices(status);

CREATE TABLE IF NOT EXISTS invoice_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  tax_id TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  changes TEXT NOT NULL         -- JSON: { column: [old, new] }
);
CREATE INDEX IF NOT EXISTS idx_hist_invoice ON invoice_history(kind, tax_id);

CREATE TABLE IF NOT EXISTS import_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  kind TEXT NOT NULL,
  period_code TEXT NOT NULL,
  file TEXT,
  sha1 TEXT,
  rows INTEGER, inserted INTEGER, updated INTEGER, unchanged INTEGER,
  restored INTEGER, newly_missing INTEGER, skipped INTEGER,
  status TEXT NOT NULL CHECK(status IN ('ok', 'unchanged', 'error')),
  message TEXT
);
`);

const now = () => new Date().toISOString();
require("./schema-extra")(db);
module.exports = { db, now, DATA_DIR };