// Fetch invoice details (items/payments) for sell-internal and buy. Default mode = dry.
// DETAIL_MODE=dry|on  DETAIL_MAX=25  DETAIL_KINDS=sell-internal,buy  HEADLESS=1  (AUTO_RUN => on + headless + no manual login)
const { chromium } = require("playwright");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { db, now } = require("../../dashbord/invoices-db");

const AUTO = !!process.env.AUTO_RUN;
let runLog = null;
if (AUTO && process.env.RUN_ID) { try { runLog = require("../../dashbord/runlog").makeLogger(Number(process.env.RUN_ID)); } catch {} }
const act = (c, p) => { try { if (runLog) runLog.activity(c, p); } catch {} };

const SESSION_FILES = [path.join(__dirname, "session-extract.json"), path.join(__dirname, "..", "login", "session.json")];
const SESSION_SAVE = path.join(__dirname, "session-extract.json");
const MODE = (process.env.DETAIL_MODE === "on" || AUTO) && process.env.DETAIL_MODE !== "dry" ? "on" : "dry";
const MAX = Math.min(1000, Math.max(1, Number(process.env.DETAIL_MAX) || 25));
const KINDS = (process.env.DETAIL_KINDS || "sell-internal,buy").split(",").map(s => s.trim()).filter(Boolean);
const CFG = {
  "sell-internal": { href: "/invoice/sell/internal", filter: "/api/report/web/invoice/sell/v2/filter" },
  "buy": { href: "/invoice/buy", filter: "/api/report/web/invoice/buy/v2/filter" },
};
const DETAIL_PATH = /^\/api\/report\/web\/invoice\/(buy|sell)\/(\d+)$/;
const BTN_LABEL = "\u0645\u0634\u0627\u0647\u062f\u0647 \u062c\u0632\u0626\u06cc\u0627\u062a";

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
);`);

const PER = {};
const perOf = d => { const m = /^(\d{4})\/(\d{2})/.exec(String(d || "")); return m ? m[1] + "0" + Math.ceil(Number(m[2]) / 3) : ""; };
const pause = ms => new Promise(r => setTimeout(r, ms));
const settle = p => p.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
const sha1 = s => crypto.createHash("sha1").update(s).digest("hex");
const tail = s => "..." + String(s).slice(-4);

function pickSession() {
  let best = null;
  for (const f of SESSION_FILES) {
    try {
      const st = JSON.parse(fs.readFileSync(f, "utf8"));
      const c = (st.cookies || []).find(x => x.name === "TaxpayerToken");
      if (c && c.expires * 1000 > Date.now() + 10 * 60 * 1000) {
        const m = fs.statSync(f).mtimeMs;
        if (!best || m > best.m) best = { file: f, m };
      }
    } catch {}
  }
  return best;
}

function todoFor(kind) {
  return db.prepare(`SELECT i.tax_id, i.issue_date FROM invoices i LEFT JOIN invoice_details d ON d.kind=i.kind AND d.tax_id=i.tax_id
    WHERE i.kind=? AND i.missing_since IS NULL AND (d.tax_id IS NULL OR i.updated_at > d.fetched_at)
    ORDER BY i.issue_key DESC`).all(kind).map(r => { PER[r.tax_id] = perOf(r.issue_date); return r.tax_id; });
}

const save = db.transaction((kind, d, raw) => {
  const x = d.details || {}, t = now();
  db.prepare(`INSERT OR REPLACE INTO invoice_details VALUES (@kind,@tax_id,@site_id,@unique_id,@fiscal_id,@serial,@ref,
    @s_addr,@s_post,@b_eco,@b_addr,@b_post,@settle,@total,@vat,@disc,@unpaid,@raw,@sha,@t)`).run({
    kind, tax_id: d.taxId, site_id: String(d.id), unique_id: d.uniqueId ?? null, fiscal_id: d.fiscalId ?? null, serial: x.serial ?? null,
    ref: d.metadata?.referenceNumber ?? null, s_addr: x.sellerAddress ?? null, s_post: x.sellerPostalCode ?? null,
    b_eco: d.buyerEconomicNumber ?? null, b_addr: x.buyerAddress ?? null, b_post: x.buyerPostalCode ?? null,
    settle: x.settlementMethod ?? null, total: d.totalAmount ?? null, vat: d.totalVatAmount ?? null,
    disc: x.totalDiscountAmount ?? null, unpaid: x.unpaidVatAmount ?? null, raw, sha: sha1(raw), t });
  db.prepare("DELETE FROM invoice_items WHERE kind=? AND tax_id=?").run(kind, d.taxId);
  db.prepare("DELETE FROM invoice_payments WHERE kind=? AND tax_id=?").run(kind, d.taxId);
  const ii = db.prepare("INSERT INTO invoice_items VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  (d.items || []).forEach((it, n) => { const y = it.details || {};
    ii.run(kind, d.taxId, n + 1, it.productId ?? null, y.description ?? null, y.unit ?? null, y.quantity ?? null, y.fee ?? null,
      y.beforeDiscountAmount ?? null, y.discountAmount ?? null, y.afterDiscountAmount ?? null,
      it.vatRate ?? null, it.vatAmount ?? null, it.totalAmount ?? null); });
  const ip = db.prepare("INSERT INTO invoice_payments VALUES (?,?,?,?,?,?,?,?)");
  (d.payments || []).forEach((p, n) => ip.run(kind, d.taxId, n + 1, p.paymentDate ?? null, p.paidAmount ?? null, p.paidVatAmount ?? null, p.status ?? null, p.registrar ?? null));
});

(async () => {
  const todo = {};
  for (const k of KINDS) { if (!CFG[k]) { console.log("Unknown kind:", k); process.exit(1); } todo[k] = []; }
  let left = MAX;
  for (const k of KINDS) todo[k] = todoFor(k);
  console.log(`MODE=${MODE} MAX=${MAX}`, Object.fromEntries(Object.entries(todo).map(([k, v]) => [k, v.length])));
  const total = Object.values(todo).reduce((s, v) => s + v.length, 0);
  if (!total) { console.log("Nothing to fetch."); return; }
  if (MODE === "dry") { for (const [k, v] of Object.entries(todo)) v.slice(0, MAX).forEach(id => console.log("  would fetch", k, tail(id))); console.log("DRY: nothing opened, nothing written."); return; }

  const sess = pickSession();
  if (!sess) { console.log("No valid session. Stop."); process.exit(1); }
  act("details_start", { n: total });
  const browser = await chromium.launch({ channel: "chrome", headless: process.env.HEADLESS === "1" || AUTO });
  let blocked = null, done = 0, failed = 0, ctx = null, loggedIn = false;
  try {
    ctx = await browser.newContext({ storageState: sess.file });
    let off = 0;
    try { const r = await fetch("https://tp.tax.gov.ir", { method: "HEAD" }); const d = Date.parse(r.headers.get("date")); if (!Number.isNaN(d)) off = d - Date.now(); } catch {}
    if (Math.abs(off) > 5000) await ctx.clock.install({ time: Date.now() + off });
    const page = await ctx.newPage();
    page.on("response", r => {
      const u = new URL(r.url());
      if (!u.hostname.endsWith("tax.gov.ir") || !u.pathname.startsWith("/api/")) return;
      if (r.status() === 429 || r.status() === 403 || (r.status() === 401 && !u.pathname.includes("/token"))) blocked = `${r.status()} ${u.pathname}`;
    });
    const check = () => { if (blocked) throw new Error(`The server answered ${blocked}. Stopping.`); };

    await page.goto("https://tp.tax.gov.ir/counter", { waitUntil: "domcontentloaded", timeout: 120000 });
    await settle(page);
    if (new URL(page.url()).hostname !== "tp.tax.gov.ir") {
      if (process.env.HEADLESS === "1" || AUTO) throw new Error("Session not accepted.");
      console.log("Session not accepted. Log in by hand in the browser window (captcha + OTP).");
      await page.goto("https://my.tax.gov.ir/", { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.waitForURL(/\/Page\/Dashboard/, { timeout: 900000 });
      await ctx.storageState({ path: SESSION_SAVE });
      console.log("Login detected, session saved.");
      await page.goto("https://tp.tax.gov.ir/counter", { waitUntil: "domcontentloaded", timeout: 120000 });
      await settle(page);
    }
    blocked = null;
    const enter = page.locator("tbody button", { hasText: /\u0648\u0631\u0648\u062f \u0628\u0647 \u067e\u0631\u0648\u0646\u062f\u0647/ });
    await enter.first().waitFor({ state: "visible", timeout: 90000 });
    if ((await enter.count()) !== 1) throw new Error("Not exactly 1 tax file. Stop.");
    await enter.first().click({ timeout: 30000 });
    let ok = false;
    for (let i = 0; i < 30 && !ok; i++) {
      await page.waitForTimeout(2000);
      if (/tp\.tax\.gov\.ir\/home/.test(page.url())) ok = true;
      else if (await page.locator('[id="sidebar.invoice-management"] button').first().isVisible().catch(() => false)) ok = true;
    }
    if (!ok) throw new Error("Enter-file step did not finish.");
    loggedIn = true;
    await settle(page); check();
    const menu = page.locator('[id="sidebar.invoice-management"] button').first();
    await menu.waitFor({ state: "visible", timeout: 90000 });
    await menu.click();

    for (const [kind, ids] of Object.entries(todo)) {
      if (!ids.length || done >= MAX) continue;
      const c = CFG[kind];
      const isFilter = r => new URL(r.url()).pathname === c.filter;
      await pause(3000 + Math.random() * 2000);
      const w = page.waitForResponse(isFilter, { timeout: 90000 }); w.catch(() => {});
      await page.locator(`a[href^="${c.href}"]:visible`).first().click();
      await w; await settle(page); check();
      const base0 = new URL(page.url());
      for (const per of [...new Set(ids.map(t => PER[t]))].sort().reverse()) {
      if (done >= MAX) break;
      const base = new URL(base0); base.searchParams.set("size", "100"); if (per) base.searchParams.set("taxYearAndTaxPeriod", per);
      const pending = new Set(ids.filter(t => PER[t] === per));

      for (let pg = 1; pg <= 10 && pending.size && done < MAX; pg++) {
        base.searchParams.set("page", String(pg));
        const w2 = page.waitForResponse(isFilter, { timeout: 90000 }); w2.catch(() => {});
        await page.goto(base.toString(), { waitUntil: "domcontentloaded", timeout: 120000 });
        const lr = await w2; await settle(page); check();
        const list = (await lr.json().catch(() => ({}))).data || [];
        if (!list.length) break;
        const onPage = new Map(list.filter(x => x.taxId && x.id).map(x => [x.taxId, x.id]));
        console.log(`${kind}: page ${pg}: ${list.length} rows, ${[...pending].filter(t => onPage.has(t)).length} to fetch`);

        for (const taxId of [...pending]) {
          if (done >= MAX) break;
          const sid = onPage.get(taxId);
          if (!sid) continue;
          pending.delete(taxId);
          await pause(1500 + Math.random() * 1500);
          const row = page.locator("tbody tr", { hasText: taxId }).first();
          if (!(await row.count())) { console.log("  row not on page for", tail(taxId)); failed++; continue; }
          const dw = page.waitForResponse(r => { const m = DETAIL_PATH.exec(new URL(r.url()).pathname); return !!m && m[2] === String(sid); }, { timeout: 60000 });
          dw.catch(() => {});
          let btn = row.locator(`button[aria-label="${BTN_LABEL}"]`).first();
          if (!(await btn.count())) btn = row.locator("button").first();
          let res = null;
          try { await btn.click({ timeout: 30000 }); res = await dw; }
          catch (e) {
            console.log("  timeout/click failed for", tail(taxId), String(e.message).split("\n")[0].slice(0, 80));
            failed++; pending.add(taxId);
            if (/\/invoice\/buy\/\d+/.test(page.url()) || !/\/invoice\/(buy|sell)/.test(page.url())) {
              const wr = page.waitForResponse(isFilter, { timeout: 90000 }); wr.catch(() => {});
              await page.goBack({ waitUntil: "domcontentloaded" }).catch(() => {});
              await wr.catch(() => {});
            }
            await settle(page); check();
            if (failed >= 5) throw new Error("Too many timeouts, stopping.");
            continue;
          }
          await settle(page); check();
          let d = null, raw = null;
          if (res.ok()) { raw = await res.text(); try { d = JSON.parse(raw).data; } catch {} }
          else console.log("  HTTP", res.status(), tail(taxId));
          const wb = page.waitForResponse(isFilter, { timeout: 90000 }); wb.catch(() => {});
          await page.goBack({ waitUntil: "domcontentloaded" });
          await wb.catch(() => {}); await settle(page); check();
          if (!d || d.taxId !== taxId) { console.log("  mismatch/empty for", tail(taxId)); failed++; continue; }
          save(kind, d, raw); done++;
          act("detail_saved", { kind, n: (d.items || []).length });
          console.log(`  saved ${kind} ${tail(taxId)} items=${(d.items || []).length} payments=${(d.payments || []).length}`);
        }
        if (list.length < 100) break;
      }
      if (pending.size && done < MAX) { console.log(`${kind}: ${pending.size} invoices not found on the current period list (skipped)`); failed += pending.size; }
      }
    }
  } catch (e) {
    console.error("Stopped:", e.message); process.exitCode = 1;
  } finally {
    if (ctx && loggedIn) { try { await ctx.storageState({ path: SESSION_SAVE }); } catch {} }
    await browser.close().catch(() => {});
    act("details_done", { saved: done, failed });
    console.log(`Done: saved ${done}, failed ${failed}`);
  }
})();
