// Detail/notice tables. Originally created by the extract scripts (fetch-details.js,
// fetch-notice-content.js); duplicated here so a fresh checkout has a complete schema.
module.exports = function ensureExtraSchema(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS invoice_details (
  kind TEXT NOT NULL, tax_id TEXT NOT NULL, site_id TEXT,
  unique_id TEXT, fiscal_id TEXT, serial TEXT, reference_number TEXT,
  seller_address TEXT, seller_postal_code TEXT,
  buyer_economic_number TEXT, buyer_address TEXT, buyer_postal_code TEXT,
  settlement_method TEXT,
  total_amount INTEGER, total_vat INTEGER, total_discount INTEGER, unpaid_vat INTEGER,
  raw_json TEXT NOT NULL, sha1 TEXT NOT NULL, fetched_at TEXT NOT NULL,
  PRIMARY KEY (kind, tax_id)
);
CREATE TABLE IF NOT EXISTS invoice_items (
  kind TEXT NOT NULL, tax_id TEXT NOT NULL, line_no INTEGER NOT NULL,
  product_id TEXT, description TEXT, unit TEXT, quantity REAL, fee REAL,
  before_discount INTEGER, discount INTEGER, after_discount INTEGER,
  vat_rate REAL, vat_amount INTEGER, total_amount INTEGER,
  PRIMARY KEY (kind, tax_id, line_no)
);
CREATE INDEX IF NOT EXISTS idx_items_product ON invoice_items(product_id);
CREATE TABLE IF NOT EXISTS invoice_payments (
  kind TEXT NOT NULL, tax_id TEXT NOT NULL, line_no INTEGER NOT NULL,
  payment_date INTEGER, paid_amount INTEGER, paid_vat INTEGER, status TEXT, registrar TEXT,
  PRIMARY KEY (kind, tax_id, line_no)
);
CREATE TABLE IF NOT EXISTS notice_content (
  notice_id TEXT PRIMARY KEY,
  view_path TEXT,
  html TEXT NOT NULL,
  text TEXT NOT NULL,
  sha1 TEXT NOT NULL,
  flags TEXT,
  fetched_at TEXT NOT NULL
);
`);
};
