const ExcelJS = require("exceljs");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { db, now, DATA_DIR } = require("../../dashbord/invoices-db");

const RAW_DIR = path.join(__dirname, "raw");
const SUMMARY = path.join(__dirname, "manual-fetch.json");
const LAYOUTS = path.join(__dirname, "layouts.json");
const KEEP_DAYS = 30;
const FORCE = process.argv.includes("--force");

// Column position -> field name. null means "only kept inside raw_json".
const FIELDS = {
  "buy": ["invoice_type", "pattern", "subject", "role", "tax_id", "total", "vat", "status", "issue_date", "inserted_at",
    "party_id", "party_eco", "branch", "party_name", "party_brand", "party_kind", null, null, null, null,
    "settlement_method", "period_text", null, null, "limit_status", "base_amount", "ref_tax_id", "reaction_at", "settlement_balance"],
  "sell-internal": ["invoice_type", "pattern", "subject", "role", "tax_id", "total", "vat", "status", "issue_date", "inserted_at",
    "party_id", "party_eco", "branch", "party_name", "party_brand", "party_kind", null, null, null, null,
    "settlement_method", "period_text", null, null, "limit_status", "calc_status", "base_amount", "cancel_ref_date", null,
    "ref_tax_id", "reaction_at", "settlement_balance"],
  "sell-export": ["subject", "role", "tax_id", "total", "vat", "customs_date", "customs_no", "export_status", "status",
    "issue_date", "inserted_at", "branch", "period_text", null, "party_eco", "party_id", "party_name", "party_brand",
    "party_kind", null, "ref_tax_id", "base_amount", "cancel_ref_date"],
};
const TEXT_COLS = ["invoice_type", "pattern", "subject", "role", "status", "calc_status", "export_status", "limit_status",
  "issue_date", "inserted_at", "party_id", "party_eco", "party_name", "party_brand", "party_kind", "branch",
  "settlement_method", "period_text", "ref_tax_id", "reaction_at", "cancel_ref_date", "customs_date", "customs_no"];
const NUM_COLS = ["total", "vat", "base_amount", "settlement_balance"];
const COLS = ["kind", "tax_id", "period_code", ...TEXT_COLS, ...NUM_COLS, "issue_key", "inserted_key", "raw_json", "row_hash"];
// Anchor for the layout check: the header of the tax number column (Persian text as unicode escapes).
const TAX_HEADER = /\u0634\u0645\u0627\u0631\u0647\s+\u0645\u0627\u0644[\u06cc\u064a]\u0627\u062a[\u06cc\u064a]/;


const sha1 = buf => crypto.createHash("sha1").update(buf).digest("hex");
const ascii = s => String(s)
  .replace(/[\u06f0-\u06f9]/g, c => c.charCodeAt(0) - 0x06f0)
  .replace(/[\u0660-\u0669]/g, c => c.charCodeAt(0) - 0x0660);
const toNumber = s => {
  if (s === "" || s == null) return null;
  const t = ascii(s).replace(/[\u066c\u060c,\s]/g, "").replace(/\u066b/g, ".");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};
const dateKey = s => {
  const m = s ? ascii(s).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/) : null;
  return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]) : null;
};
function cellText(v) {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    if (v.richText) return v.richText.map(r => r.text).join("").trim();
    return String(v.text ?? v.result ?? "").trim();
  }
  return String(v).trim();
}

async function readSheet(file, n) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  const head = ws.getRow(1);
  if (head.actualCellCount !== n) throw new Error(`Expected ${n} columns, found ${head.actualCellCount}`);
  const headers = [];
  for (let i = 1; i <= n; i++) headers.push(cellText(head.getCell(i).value));

  const rows = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const vals = [];
    for (let i = 1; i <= n; i++) vals.push(cellText(row.getCell(i).value));
    if (vals.some(Boolean)) rows.push(vals);
  }
  return { headers, rows };
}

const upsert = db.prepare(`
  INSERT INTO invoices (${COLS.join(",")}, first_seen_at, updated_at)
  VALUES (${COLS.map(c => "@" + c).join(",")}, @t, @t)
  ON CONFLICT(kind, tax_id) DO UPDATE SET
    ${COLS.filter(c => c !== "kind" && c !== "tax_id").map(c => `${c}=excluded.${c}`).join(",")},
    updated_at=@t, missing_since=NULL`);
const getOld = db.prepare("SELECT row_hash, raw_json, period_code, missing_since FROM invoices WHERE kind=? AND tax_id=?");
const addHist = db.prepare("INSERT INTO invoice_history (kind, tax_id, changed_at, changes) VALUES (?,?,?,?)");
const markMissing = db.prepare("UPDATE invoices SET missing_since=? WHERE kind=? AND tax_id=? AND missing_since IS NULL");
const restore = db.prepare("UPDATE invoices SET missing_since=NULL WHERE kind=? AND tax_id=?");
const active = db.prepare("SELECT tax_id FROM invoices WHERE kind=? AND period_code=? AND missing_since IS NULL");
const dbSums = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s, COALESCE(SUM(vat),0) v
  FROM invoices WHERE kind=? AND period_code=? AND missing_since IS NULL`);
const addLog = db.prepare(`INSERT INTO import_log
  (started_at, kind, period_code, file, sha1, rows, inserted, updated, unchanged, restored, newly_missing, skipped, status, message)
  VALUES (@started, @kind, @period, @file, @sha, @rows, @inserted, @updated, @unchanged, @restored, @missing, @skipped, @status, @message)`);
const lastOk = db.prepare("SELECT sha1 FROM import_log WHERE kind=? AND period_code=? AND status IN ('ok','unchanged') ORDER BY id DESC LIMIT 1");

async function importEntry(e, layouts) {
  const kind = e.type, period = String(e.period), spec = FIELDS[kind];
  if (!spec) throw new Error(`Unknown type: ${kind}`);
  const file = path.join(RAW_DIR, e.file);

  if (!fs.existsSync(file)) { console.log(`${kind} | ${e.file} is gone (already processed?), skipped`); return; }
  const buf = fs.readFileSync(file);
  const sha = sha1(buf);
  if (e.sha1 && e.sha1 !== sha) throw new Error("The file differs from the fetch summary (hash mismatch)");
  const base = { started: now(), kind, period, file: e.file, sha, rows: 0, inserted: 0, updated: 0, unchanged: 0, restored: 0, missing: 0, skipped: 0, message: null };

  const prev = lastOk.get(kind, period);
  if (prev && prev.sha1 === sha) {
    addLog.run({ ...base, status: "unchanged" });
    fs.unlinkSync(file);
    console.log(`${kind} | period ${period} | identical to the last import, nothing to do`);
    return;
  }

  const { headers, rows } = await readSheet(file, spec.length);
  if (e.rows != null && e.rows !== rows.length) throw new Error(`Row count differs: summary ${e.rows}, parsed ${rows.length}`);
  const taxIdx = spec.indexOf("tax_id");
  if (!TAX_HEADER.test(headers[taxIdx])) throw new Error("Layout check failed: the tax number column is not where it was expected");
  const fp = sha1(Buffer.from(headers.join("\u0001")));
  if (layouts[kind] && layouts[kind] !== fp) throw new Error("The column layout changed since the last import. Stopping so nothing is read wrongly");

  const recs = new Map();
  let skipped = 0, dupes = 0, badNum = 0;
  for (const vals of rows) {
    const taxId = vals[taxIdx].toUpperCase().replace(/\s+/g, "");
    if (!taxId) { skipped++; continue; }
    if (recs.has(taxId)) dupes++;
    const rec = Object.fromEntries([...TEXT_COLS, ...NUM_COLS].map(c => [c, null]));
    spec.forEach((name, i) => {
      if (!name || name === "tax_id") return;
      const v = vals[i];
      if (NUM_COLS.includes(name)) { const num = toNumber(v); if (v && num == null) badNum++; rec[name] = num; }

      else rec[name] = v === "" ? null : v;
    });
    rec.issue_key = dateKey(rec.issue_date);
    rec.inserted_key = dateKey(rec.inserted_at);
    rec.kind = kind; rec.tax_id = taxId; rec.period_code = period;
    rec.raw_json = JSON.stringify(Object.fromEntries(headers.map((h, i) => [h, vals[i]])));
    rec.row_hash = sha1(Buffer.from(JSON.stringify(vals)));
    recs.set(taxId, rec);
  }

  const activeBefore = active.all(kind, period).length;
  if (!FORCE && activeBefore > 0 && recs.size < activeBefore * 0.5) {
    throw new Error(`The file has ${recs.size} invoices but the database has ${activeBefore}. Looks wrong. Use --force only if this is expected`);
  }

  const t = now();
  const tx = db.transaction(() => {
    const c = { inserted: 0, updated: 0, unchanged: 0, restored: 0, missing: 0 };
    for (const rec of recs.values()) {
      const old = getOld.get(kind, rec.tax_id);
      if (!old) { upsert.run({ ...rec, t }); c.inserted++; continue; }
      if (old.row_hash !== rec.row_hash || old.period_code !== period) {
        const before = JSON.parse(old.raw_json), after = JSON.parse(rec.raw_json), diff = {};
        for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
          if (before[k] !== after[k]) diff[k] = [before[k] ?? null, after[k] ?? null];
        }
        addHist.run(kind, rec.tax_id, t, JSON.stringify(diff));
        upsert.run({ ...rec, t });
        c.updated++;
      } else if (old.missing_since) { restore.run(kind, rec.tax_id); c.restored++; }
      else c.unchanged++;
    }

    for (const r of active.all(kind, period)) {
      if (!recs.has(r.tax_id)) { markMissing.run(t, kind, r.tax_id); c.missing++; }
    }
    addLog.run({ ...base, rows: recs.size, ...c, skipped, status: "ok",
      message: dupes || badNum ? `duplicates: ${dupes}, unreadable numbers: ${badNum}` : null });
    return c;
  });
  const c = tx();
  layouts[kind] = fp;
  fs.writeFileSync(LAYOUTS, JSON.stringify(layouts, null, 2), "utf8");

  const sumFile = [...recs.values()].reduce((s, r) => s + (r.total || 0), 0);
  const vatFile = [...recs.values()].reduce((s, r) => s + (r.vat || 0), 0);
  const d = dbSums.get(kind, period);
  console.log(`${kind} | period ${period} | rows ${recs.size} | new ${c.inserted} | changed ${c.updated} | same ${c.unchanged} | restored ${c.restored} | missing ${c.missing} | skipped ${skipped}`);
  console.log(`  check: file total ${sumFile} / vat ${vatFile} | database total ${d.s} / vat ${d.v} | database rows ${d.n} ${sumFile === d.s && vatFile === d.v && recs.size === d.n ? "OK" : "MISMATCH"}`);
  if (dupes || badNum) console.log(`  WARNING: duplicate tax numbers ${dupes}, unreadable numbers ${badNum}`);
}

(async () => {
  if (!fs.existsSync(SUMMARY)) { console.error("last-fetch.json not found. Run fetch-all.js first."); process.exit(1); }
  const entries = JSON.parse(fs.readFileSync(SUMMARY, "utf8")).filter(e => e.file);
  const layouts = fs.existsSync(LAYOUTS) ? JSON.parse(fs.readFileSync(LAYOUTS, "utf8")) : {};
  for (const e of entries) {
    try { await importEntry(e, layouts); }
    catch (err) {
      console.error(`${e.type} | ERROR: ${err.message}`);
      process.exitCode = 1;
      try {
        addLog.run({ started: now(), kind: e.type, period: String(e.period), file: e.file, sha: e.sha1 || null, rows: 0, inserted: 0,
          updated: 0, unchanged: 0, restored: 0, missing: 0, skipped: 0, status: "error", message: err.message });
      } catch {}

    }
  }
  // Remove raw files older than the retention period.
  const limit = Date.now() - KEEP_DAYS * 864e5;
  for (const f of fs.existsSync(RAW_DIR) ? fs.readdirSync(RAW_DIR) : []) {
    const p = path.join(RAW_DIR, f);
    if (fs.statSync(p).mtimeMs < limit) fs.unlinkSync(p);
  }
  console.log("Database:", path.join(DATA_DIR, "invoices.db"));
})();