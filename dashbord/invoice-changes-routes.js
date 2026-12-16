const express = require("express");
const { db } = require("./invoices-db");

const router = express.Router();

const norm = (s) => String(s ?? "").replace(/\u064A/g, "\u06CC").replace(/\u0643/g, "\u06A9").replace(/\s+/g, " ").trim();

// Columns that change on every import and are not real changes
// (the buyer-reaction countdown), written as unicode escapes.
const NOISE = new Set([
  "\u0632\u0645\u0627\u0646 \u0628\u0627\u0642\u06CC\u0645\u0627\u0646\u062F\u0647 \u062C\u0647\u062A \u0648\u0627\u06A9\u0646\u0634 \u062E\u0631\u06CC\u062F\u0627\u0631",
].map(norm));

// key "kind|tax_id" -> { f: first_seen_at, c: last real change time, d: [[column, old, new], ...] }
router.get("/map", (req, res, next) => {
  try {
    const out = {};
    for (const r of db.prepare("SELECT kind, tax_id, first_seen_at FROM invoices").all()) {
      out[r.kind + "|" + r.tax_id] = { f: r.first_seen_at };
    }
    const hist = db.prepare("SELECT kind, tax_id, changed_at, changes FROM invoice_history ORDER BY changed_at").all();
    for (const h of hist) {
      const o = out[h.kind + "|" + h.tax_id];
      if (!o) continue;
      let ch;
      try { ch = JSON.parse(h.changes); } catch (e) { continue; }
      const d = Object.entries(ch).filter(([k]) => !NOISE.has(norm(k)));
      if (!d.length) continue;
      o.c = h.changed_at;
      o.d = d;
    }
    res.json(out);
  } catch (e) { next(e); }
});

module.exports = router;
