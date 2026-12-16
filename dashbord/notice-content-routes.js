const express = require("express");
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const router = express.Router();
const db = new Database(path.join(__dirname, "data", "invoices.db"), { readonly: true });
db.pragma("busy_timeout = 5000");

const isId = (s) => /^\d{6,20}$/.test(String(s));

// font is embedded as data: URI because the sandboxed page cannot load files
let FONT_CSS = "";
try {
  const b64 = fs.readFileSync(path.join(__dirname, "public", "fonts", "Vazirmatn.woff2")).toString("base64");
  FONT_CSS = `@font-face{font-family:"VzNotice";src:url(data:font/woff2;base64,${b64}) format("woff2");font-weight:100 900;font-display:block}`;
} catch (e) { console.error("notice view: font not embedded:", e.message); }

const CSS = `
${FONT_CSS}
*{box-sizing:border-box}
html{background:#eef1f5}
body{margin:0;padding:16px;font-family:"VzNotice",Tahoma,sans-serif;font-size:13px;line-height:1.9;color:#1f2933;direction:rtl}
.sheet{max-width:860px;margin:0 auto;background:#fff;border:1px solid #d5dbe3;border-radius:10px;padding:18px 20px}
.sheet *{font-family:inherit !important;font-size:inherit}
table{width:100% !important;border-collapse:collapse;border:0 !important;margin:0}
table[border],table[width]{border:0}
td,th{border:1px solid #dfe4ea;padding:6px 10px;vertical-align:top;text-align:right;background:transparent}
td:has(> table){padding:0;border:0}
table table{margin:10px 0}
table table td{background:#fff}
tr:nth-child(even) > td:not(:has(> table)){background:#fafbfc}
.formtitle{display:block;font-size:17px !important;font-weight:700;color:#0b3d6b;text-align:center;padding:6px 0}
.values{font-weight:600;color:#111827}
.smallertable td{font-size:12px !important;color:#4b5563}
td[align=center],th{text-align:center}
img{display:block;max-width:110px;height:auto;margin:0 auto}
@media print{html,body{background:#fff}.sheet{border:0}}
`;

router.get("/ids", (req, res, next) => {
  try {
    res.json(db.prepare("SELECT notice_id FROM notice_content").all().map((r) => r.notice_id));
  } catch (e) { next(e); }
});

router.get("/:id", (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ error: "bad id" });
    const r = db.prepare("SELECT notice_id, text, flags, fetched_at FROM notice_content WHERE notice_id = ?").get(req.params.id);
    if (!r) return res.status(404).json({ error: "not found" });
    res.json(r);
  } catch (e) { next(e); }
});

router.get("/:id/view", (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(400).send("bad id");
    const r = db.prepare("SELECT html FROM notice_content WHERE notice_id = ?").get(req.params.id);
    if (!r) return res.status(404).send("not found");
    res.set("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:");
    res.set("X-Content-Type-Options", "nosniff");
    res.type("html").send('<!doctype html><html dir="rtl" lang="fa"><head><meta charset="utf-8"><style>' + CSS + '</style></head><body><div class="sheet">' + r.html.replace(/#ANN_FOOTER#/g, "") + "</div></body></html>");
  } catch (e) { next(e); }
});

module.exports = router;
