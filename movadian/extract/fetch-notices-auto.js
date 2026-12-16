// Automatic notices step (read-only). Called by step1.js; can also run alone: node fetch-notices-auto.js
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { importNotices, logNoticeError } = require("../../dashbord/notices-db");
const { db, now } = require("../../dashbord/invoices-db");

const SESSION_FILES = [
  path.join(__dirname, "session-extract.json"),
  path.join(__dirname, "..", "login", "session.json"),
];
const RAW_DIR = path.join(__dirname, "raw");
const SUMMARY = path.join(__dirname, "last-notices.json");
const MY_HOME = "https://my.tax.gov.ir/";
const IMG_HOST = "accounts.tax.gov.ir";
const RE_INBOX = /[\u06A9\u0643]\u0627\u0631\u062A\u0627\u0628\u0644\s*\u0627\u0628\u0644\u0627\u063A/;
const DATE = /^\d{4}\/\d{2}\/\d{2}$/;
// Parent sidebar item (opens the sub-menu on the same page): notices and tax notifications
const RE_PARENT = /\u0627\u0637\u0644\u0627\u0639[\u06CC\u064A]\u0647[\s\u200C]*\u0647\u0627[\s\u200C]*\u0648[\s\u200C]*\u0627\u0628\u0644\u0627\u063A[\u06CC\u064A]\u0647/;

// NOTICE_CONTENT: off = list only | dry (default) = log what would be opened, open nothing | on = fetch text
const MODE_RAW = String(process.env.NOTICE_CONTENT || "dry").toLowerCase();
const MODE = ["off", "dry", "on"].includes(MODE_RAW) ? MODE_RAW : "dry";
const MAX = Math.min(25, Math.max(1, Number(process.env.NOTICE_MAX) || 10));
const BACKFILL = process.env.NOTICE_BACKFILL === "1";
const AUTO = !!process.env.AUTO_RUN;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = (page) => page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
const toAscii = (s) => String(s ?? "")
  .replace(/[\u06F0-\u06F9]/g, (c) => c.charCodeAt(0) - 0x06f0)
  .replace(/[\u0660-\u0669]/g, (c) => c.charCodeAt(0) - 0x0660);
const clean = (s) => toAscii(s).replace(/\u064A/g, "\u06CC").replace(/\u0643/g, "\u06A9").replace(/\s+/g, " ").trim();
const tail = (id) => "..." + String(id).slice(-4);
const OK_SHOW = clean("\u0627\u0628\u0644\u0627\u063A \u0634\u062F\u0647");

// Logger: dashboard logger when RUN_ID is given, console otherwise.
let log = {
  activity: (c, p) => console.log("[activity] " + c + (p ? " " + JSON.stringify(p) : "")),
  step: (s, d) => console.log("[" + s + "] " + (d || "")),
};
if (Number(process.env.RUN_ID)) {
  try { log = require("../../dashbord/runlog").makeLogger(Number(process.env.RUN_ID)); }
  catch (e) { console.error("Run log not available:", e.message); }
}

let blocked = null;
const check = () => { if (blocked) throw new Error(`The server answered ${blocked}. Stopping.`); };

function pickSession() {
  let best = null;
  for (const f of SESSION_FILES) {
    try {
      const st = JSON.parse(fs.readFileSync(f, "utf8"));
      const c = (st.cookies || []).find((x) => x.name === "TaxpayerToken");
      if (c && c.expires * 1000 > Date.now() + 10 * 60 * 1000) {
        const m = fs.statSync(f).mtimeMs;
        if (!best || m > best.m) best = { file: f, m };
      }
    } catch {}
  }
  return best;
}

async function inlineImages(html) {
  const srcs = [...new Set([...html.matchAll(/<img[^>]*\ssrc="(https?:[^"]+)"/gi)].map((m) => m[1]))];
  let out = html, failed = 0;
  for (const src of srcs) {
    try {
      if (new URL(src).hostname !== IMG_HOST) { failed++; continue; }
      const res = await fetch(src.replace(/^http:/, "https:"), { signal: AbortSignal.timeout(30000) });
      const type = (res.headers.get("content-type") || "").split(";")[0].trim();
      const buf = Buffer.from(await res.arrayBuffer());
      if (!res.ok || !/^image\/(png|jpeg|gif)$/i.test(type) || buf.length > 200 * 1024) { failed++; continue; }
      out = out.split(src).join("data:" + type + ";base64," + buf.toString("base64"));
    } catch { failed++; }
  }
  return { html: out, failed };
}

async function contentStage(target, scan) {
  db.exec(`
CREATE TABLE IF NOT EXISTS notice_content (
  notice_id TEXT PRIMARY KEY,
  view_path TEXT,
  html TEXT NOT NULL,
  text TEXT NOT NULL,
  sha1 TEXT NOT NULL,
  flags TEXT,
  fetched_at TEXT NOT NULL
);`);
  const base = db.prepare("SELECT MIN(started_at) AS t FROM notice_import_log WHERE status = 'ok'").get().t;
  let cands = [];
  if (BACKFILL || base) {
    let sql = "SELECT notice_id, notice_key FROM notices n WHERE missing_since IS NULL AND show_status = ? " +
      "AND NOT EXISTS (SELECT 1 FROM notice_content c WHERE c.notice_id = n.notice_id)";
    const args = [OK_SHOW];
    if (!BACKFILL) { sql += " AND first_seen_at > ?"; args.push(base); }
    sql += " ORDER BY notice_key DESC";
    cands = db.prepare(sql).all(...args);
  }
  const byId = new Map();
  for (const r of scan.rows) {
    if (r.call && scan.fns[r.call.fn] === true) byId.set(clean(r.cells[3]), r.call);
  }
  const todoAll = [];
  for (const c of cands) {
    const call = byId.get(c.notice_id);
    if (call) todoAll.push({ id: c.notice_id, fn: call.fn, path: `/Page/ViewNotify/${call.a}/${call.b}/${call.c}` });
  }
  const todo = todoAll.slice(0, MAX);
  if (!todo.length) { log.activity("notice_content_none"); return; }
  if (MODE === "dry") {
    log.activity("notice_content_dry", { n: todo.length });
    for (const it of todo) console.log("  would open notice " + tail(it.id));
    return;
  }

  log.activity("notice_content_start", { n: todo.length });
  const ins = db.prepare(`INSERT OR REPLACE INTO notice_content (notice_id, view_path, html, text, sha1, flags, fetched_at)
    VALUES (@id, @path, @html, @text, @sha1, @flags, @t)`);
  let n = 0, bad = 0, stored = 0;
  for (const it of todo) {
    check();
    if (n++) await pause(5000 + Math.random() * 4000);
    const r = await target.evaluate(async (p) => {
      const res = await fetch(p, { credentials: "same-origin", headers: { "X-Requested-With": "XMLHttpRequest", Accept: "application/json" } });
      const out = { status: res.status };
      if (!res.ok) return out;
      let j;
      try { j = await res.json(); } catch (e) { out.notJson = true; return out; }
      out.flags = { isLoad: j.isLoad, isExpired: j.isExpired, isComplainForNotWork: j.isComplainForNotWork };
      if (typeof j.html !== "string" || j.html.length < 200) { out.empty = true; return out; }
      const doc = new DOMParser().parseFromString(j.html, "text/html");
      doc.querySelectorAll("script,iframe,object,embed,link,meta,base,form").forEach((e) => e.remove());
      doc.querySelectorAll("*").forEach((e) => {
        Array.from(e.attributes).forEach((a) => {
          if (/^on/i.test(a.name) || (/^(href|src|action)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) e.removeAttribute(a.name);
        });
      });
      out.html = doc.body.innerHTML;
      doc.querySelectorAll("br,p,div,tr,li,h1,h2,h3,h4,h5,h6").forEach((e) => e.appendChild(doc.createTextNode("\n")));
      doc.querySelectorAll("td,th").forEach((e) => e.appendChild(doc.createTextNode("  ")));
      out.text = (doc.body.textContent || "").replace(/[ \t\u00a0]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      return out;
    }, it.path);

    if (r.status === 401 || r.status === 403 || r.status === 429) throw new Error(`The server answered ${r.status}. Stopping.`);
    if (r.status !== 200) throw new Error(`Unexpected status ${r.status}. Stopping.`);
    if (r.notJson || r.empty || !r.html) {
      bad++;
      console.log(`skipped ${tail(it.id)}: ${r.notJson ? "not JSON" : "empty content"}`);
      if (bad >= 3) throw new Error("3 bad answers in this run. Stopping.");
      continue;
    }
    const img = await inlineImages(r.html);
    ins.run({
      id: it.id, path: it.path, html: img.html, text: r.text,
      sha1: crypto.createHash("sha1").update(img.html).digest("hex"),
      flags: JSON.stringify({ ...r.flags, fn: it.fn }), t: now(),
    });
    stored++;
    console.log(`stored ${tail(it.id)} | text ${r.text.length} chars | images not inlined ${img.failed}`);
  }
  log.activity("notice_content_done", { stored, left: todoAll.length - stored });
}

async function main() {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const sess = pickSession();
  console.log(sess ? `Using saved session: ${path.basename(sess.file)}` : "No valid saved session.");
  if (!sess && AUTO) {
    const msg = "No valid saved session (at least 10 minutes must be left). Manual login is off in automatic mode.";
    console.error(msg);
    try { logNoticeError(msg); } catch {}
    process.exitCode = 1;
    return;
  }
  const browser = await chromium.launch({ channel: "chrome", headless: process.env.HEADLESS !== "0" });
  let summary = {};
  try {
    const context = await browser.newContext(sess ? { storageState: sess.file } : {});
    await context.addInitScript(() => { window.print = () => {}; });
    context.on("page", (p) => p.on("dialog", (d) => d.dismiss().catch(() => {})));
    context.on("response", (r) => {
      try {
        const u = new URL(r.url());
        if (u.hostname === "my.tax.gov.ir" && (r.status() === 429 || r.status() === 403)) blocked = `${r.status()} ${u.pathname}`;
      } catch {}
    });

    let target = null, scan = null, listOk = false;
    try {
      const page = await context.newPage();
      await page.goto(MY_HOME, { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.waitForURL(/\/Page\/Dashboard/i, { timeout: 30000 }).catch(() => {});
      if (!/\/Page\/Dashboard/i.test(page.url())) {
        if (AUTO) throw new Error("Session was not accepted. Manual login is off in automatic mode.");
        console.log("Not logged in. Log in by hand in the browser window (up to 15 minutes).");
        await page.waitForURL(/\/Page\/Dashboard/i, { timeout: 900000 });
      }
      await settle(page); check();
      await pause(3000 + Math.random() * 2000);

      // Only this menu link is clicked. Nothing inside the notices table is ever clicked.
      const inboxSel = "a:visible,button:visible";
    if (!(await page.locator(inboxSel).filter({ hasText: RE_INBOX }).first().isVisible().catch(() => false))) {
      // The inbox link is inside a collapsed sub-menu. Open the parent menu first (same page, no navigation).
      const parent = page.locator(inboxSel).filter({ hasText: RE_PARENT }).first();
      await parent.waitFor({ state: "visible", timeout: 60000 });
      await parent.click();
      await pause(1500 + Math.random() * 1500);
    }
    const link = page.locator(inboxSel).filter({ hasText: RE_INBOX }).first();
      await link.waitFor({ state: "visible", timeout: 60000 });
      const [popup] = await Promise.all([context.waitForEvent("page", { timeout: 8000 }).catch(() => null), link.click()]);
      target = popup || page;
      await target.waitForURL(/\/Page\/ShowPaper/i, { timeout: 60000 });
      await settle(target); check();
      log.activity("notice_open");
      await pause(3000 + Math.random() * 2000);

      // Read-only scan. onclick attributes are only read as text; no function is ever called.
      scan = await target.evaluate(() => {
        const RX = /^\s*(\w+)\(\s*(\d+),\s*(\d+),\s*(\d+)/;
        const link = document.querySelector('a[onclick*="loadPapaer"]');
        const table = link && link.closest("table");
        if (!table) return null;
        const callOf = (tr) => {
          for (const e of tr.querySelectorAll("[onclick]")) {
            const m = (e.getAttribute("onclick") || "").match(RX);
            if (m) return { fn: m[1], a: m[2], b: m[3], c: m[4] };
          }
          return null;
        };
        const verify = (name, depth) => {
          const f = window[name];
          if (typeof f !== "function") return false;
          const s = Function.prototype.toString.call(f);
          if (/\[native code\]/.test(s)) return false;
          if (s.indexOf("ViewNotify") >= 0) return true;
          if (depth < 2) {
            for (const id of new Set(s.match(/[A-Za-z_$][\w$]*(?=\s*\()/g) || [])) {
              if (id !== name && typeof window[id] === "function" && verify(id, depth + 1)) return true;
            }
          }
          return false;
        };
        const rows = Array.from(table.querySelectorAll("tbody tr")).map((tr) => ({
          cells: Array.from(tr.children).map((c) => c.innerText.trim().replace(/\s+/g, " ")),
          call: callOf(tr),
        }));
        const fns = {};
        for (const r of rows) { if (r.call && !(r.call.fn in fns)) fns[r.call.fn] = verify(r.call.fn, 0); }
        return { heads: Array.from(table.querySelectorAll("th")).map((x) => x.innerText.trim()), rows, fns };
      });
      if (!scan) throw new Error("Notices table not found on the page. Nothing was saved.");
      if (scan.heads.length !== 9) throw new Error(`Expected 9 columns, found ${scan.heads.length}. Nothing was saved.`);

      const rows = scan.rows.map((x, i) => {
        const c = x.cells;
        if (c.length !== 9) throw new Error(`Row ${i + 1} has ${c.length} cells. Nothing was saved.`);
        const r = {
          paper_type: clean(c[0]), national_id: clean(c[1]), related_tracking_no: clean(c[2]), notice_id: clean(c[3]),
          issue_date: clean(c[4]), notice_date: clean(c[5]), show_status: clean(c[6]), paper_status: clean(c[7]),
        };
        if (!r.paper_type || !/^\d{6,}$/.test(r.notice_id) || !DATE.test(r.issue_date) || !DATE.test(r.notice_date)) {
          throw new Error(`Row ${i + 1} looks different from what was expected. Nothing was saved.`);
        }
        return r;
      });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      fs.writeFileSync(path.join(RAW_DIR, `notices-${stamp}.json`), JSON.stringify(rows, null, 1), "utf8");
      const stats = importNotices(rows);
      summary = { at: new Date().toISOString(), ...stats };
      console.log(`notices | rows ${stats.rows} | new ${stats.inserted} | changed ${stats.updated} | same ${stats.unchanged} | restored ${stats.restored} | missing ${stats.newly_missing} | skipped ${stats.skipped}`);
      log.activity("notice_list", { rows: stats.rows, inserted: stats.inserted, updated: stats.updated, missing: stats.newly_missing });
      listOk = true;
    } catch (e) {
      console.error("\nStopped (list):", e.message);
      try { logNoticeError(e.message); } catch {}
      summary = { at: new Date().toISOString(), error: e.message };
      process.exitCode = 1;
    }

    if (listOk && MODE !== "off") {
      try {
        await contentStage(target, scan);
      } catch (e) {
        console.error("\nStopped (content):", e.message);
        try { log.step("notices", "Content step stopped: " + e.message); } catch {}
        process.exitCode = 1;
      }
    }
  } finally {
    try { fs.writeFileSync(SUMMARY, JSON.stringify(summary, null, 2), "utf8"); } catch {}
    await browser.close().catch(() => {});
  }
}

main().catch((e) => { console.error("Stopped:", e.message); process.exitCode = 1; });