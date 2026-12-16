const { chromium } = require("playwright");
const ExcelJS = require("exceljs");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { makeLogger } = require("../../dashbord/runlog"); // NEW

const SESSION_FILES = [
  path.join(__dirname, "session-extract.json"),
  path.join(__dirname, "..", "login", "session.json"),
];
const SESSION_SAVE = path.join(__dirname, "session-extract.json");
const RAW_DIR = path.join(__dirname, "raw");
const SUMMARY = path.join(__dirname, "last-fetch.json");
const COUNTER = "https://tp.tax.gov.ir/counter";
const MY_HOME = "https://my.tax.gov.ir/";
// Persian button text written as unicode escapes, so the source stays ASCII.
const TXT_ENTER_FILE = /\u0648\u0631\u0648\u062f \u0628\u0647 \u067e\u0631\u0648\u0646\u062f\u0647/;

const TYPES = [
  { key: "buy", href: "/invoice/buy", filter: "/api/report/web/invoice/buy/v2/filter" },
  { key: "sell-internal", href: "/invoice/sell/internal", filter: "/api/report/web/invoice/sell/v2/filter" },
  { key: "sell-export", href: "/invoice/sell/export", filter: "/api/report/web/invoice/sell/v2/filter", has: "patternFilter.in=EXPORT" },
];

const pause = ms => new Promise(r => setTimeout(r, ms));
const settle = page => page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

// NEW: run logger, only active when started by the dashboard
const runLog = process.env.AUTO_RUN && process.env.RUN_ID ? makeLogger(Number(process.env.RUN_ID)) : null;
const act = (code, params) => { try { if (runLog) runLog.activity(code, params); } catch {} };

// A saved session is usable only if its main cookie stays valid for at least 10 more minutes.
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

(async () => {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const sess = pickSession();
  console.log(sess ? `Using saved session: ${path.basename(sess.file)}` : "No valid saved session. You will log in by hand.");
  const browser = await chromium.launch({ channel: "chrome", headless: process.env.HEADLESS !== "0" });
  const summary = [];
  try {
    const context = await browser.newContext({ acceptDownloads: true, ...(sess ? { storageState: sess.file } : {}) });
    let clockOffset = 0;
    try {
      const r = await fetch("https://tp.tax.gov.ir", { method: "HEAD" });
      const d = Date.parse(r.headers.get("date"));
      if (!Number.isNaN(d)) clockOffset = d - Date.now();
    } catch {}
    console.error("CLOCK offset seconds:", Math.round(clockOffset / 1000));
    if (Math.abs(clockOffset) > 5000) await context.clock.install({ time: Date.now() + clockOffset });
    const page = await context.newPage();
    let blocked = null;
    page.on("response", r => {
      if (!r.url().includes("tp.tax.gov.ir/api/")) return;
      const p = new URL(r.url()).pathname;
      // A 401 on the token call is a normal part of the login handshake. Any other 401, 403 or 429 is a real stop.
      const real = r.status() === 429 || r.status() === 403
        || (r.status() === 401 && !p.includes("/access-management/web/v1/token"));
      if (real) blocked = `${r.status()} ${p}`;
    });

    // 1. Open the counter page; if the site sends us elsewhere, wait for a manual login.
    act("fetch_counter"); // NEW
    await page.goto(COUNTER, { waitUntil: "domcontentloaded", timeout: 120000 });
    await settle(page);
    if (new URL(page.url()).hostname !== "tp.tax.gov.ir") {
      if (process.env.AUTO_RUN) throw new Error("Session was not accepted. Manual login is off in automatic mode."); // NEW
      console.log("Not logged in. Log in by hand in the browser window. You have 5 minutes.");

      await page.goto(MY_HOME, { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.waitForURL(/\/Page\/Dashboard/, { timeout: 900000 });
      await context.storageState({ path: SESSION_SAVE });
      console.log("Login detected. Fresh session saved (treat it like a password).");
      await page.goto(COUNTER, { waitUntil: "domcontentloaded", timeout: 120000 });
      await settle(page);
    }

    // 2. Enter the tax file. Stop if there is not exactly one, so the wrong company is never used.
    blocked = null;
    act("fetch_enter_file"); // NEW
    const enter = page.locator("tbody button", { hasText: TXT_ENTER_FILE });
    await enter.first().waitFor({ state: "visible", timeout: 90000 });
    const n = await enter.count();
    if (n !== 1) throw new Error(`Expected exactly 1 tax file, found ${n}. Stopping.`);
    const fsx = require("fs");
    const TRACE = path.join(__dirname, "debug-trace.log");
    try { fsx.writeFileSync(TRACE, ""); } catch {}
    const t0 = Date.now();
    const tr = (m) => { const l = `[+${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`; console.error("TRACE", l); try { fsx.appendFileSync(TRACE, l + "\n"); } catch {} };
    const clean = (u) => String(u).split("?")[0];
    page.on("framenavigated", (f) => { if (f === page.mainFrame()) tr("NAV " + clean(f.url())); });
    page.on("response", (r) => { const u = r.url(); if (/tax\.gov\.ir/.test(u) && !/\.(js|css|png|jpe?g|svg|gif|woff2?|ico|map)(\?|$)/.test(u)) tr(`RESP ${r.status()} ${r.request().method()} ${clean(u)}`); });
    page.on("requestfailed", (r) => tr(`REQFAIL ${clean(r.url())} ${r.failure() && r.failure().errorText}`));
    page.on("console", (m) => { if (m.type() === "error") tr("CONSOLE " + m.text().slice(0, 200)); });
    page.on("pageerror", (e) => tr("PAGEERROR " + String(e.message).slice(0, 200)));
    context.on("page", (p2) => tr("NEWTAB " + clean(p2.url())));
    const snap = async (label) => {
      try {
        const info = await page.evaluate(() => {
          const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
          return {
            title: document.title,
            ready: document.readyState,
            tbodyButtons: [...document.querySelectorAll("tbody button")].filter(vis).length,
            sidebarIds: [...document.querySelectorAll("[id*='sidebar']")].map((e) => e.id + ":" + e.tagName).slice(0, 25),
            dialogs: [...document.querySelectorAll("[role=dialog],[class*=modal],[class*=Modal]")].filter(vis).map((e) => e.innerText.slice(0, 150)),
            spinners: [...document.querySelectorAll("[class*=spinner],[class*=loading],[class*=Loading],[role=progressbar]")].filter(vis).length,
            iframes: document.querySelectorAll("iframe").length,
            body: document.body.innerText.replace(/\s+/g, " ").slice(0, 200),
            webdriver: navigator.webdriver,
            ua: navigator.userAgent,
            viewport: innerWidth + "x" + innerHeight,
          };
        });
        tr(`SNAP ${label} url=${clean(page.url())} ` + JSON.stringify(info));
      } catch (e) { tr(`SNAP ${label} failed: ${e.message}`); }
      try { await page.screenshot({ path: path.join(__dirname, `trace-${label}.png`), fullPage: true }); } catch {}
    };
    tr("BEFORE click url=" + clean(page.url()));
    await snap("0-before");
    let ok = false;
    try {
      await enter.first().click({ timeout: 30000 });
      tr("CLICKED");
      const marks = new Set([1, 3, 7, 15, 30]);
      for (let i = 1; i <= 30 && !ok; i++) {
        await page.waitForTimeout(2000);
        if (marks.has(i)) await snap(`${i * 2}s`);
        if (/tp\.tax\.gov\.ir\/home/.test(page.url())) { ok = true; tr("OK url reached /home"); break; }
        const vis = await page.locator('[id="sidebar.invoice-management"] button').first().isVisible().catch(() => false);
        if (vis) { ok = true; tr("OK sidebar invoice-management visible"); break; }
      }
    } catch (e) {
      tr("EXCEPTION " + String(e.message).slice(0, 300));
    }
    if (!ok) {
      await snap("fail");
      tr("FAILED: no /home and no sidebar after 60s");
      throw new Error("Enter-file step did not finish. See debug-trace.log and trace-*.png");
    }
    await settle(page);
    if (blocked) throw new Error(`The server answered ${blocked}. Stopping.`);

    // 3. Open the invoices menu, then visit the three pages like a person would.
    act("fetch_menu"); // NEW
    const menuBtn = page.locator('[id="sidebar.invoice-management"] button').first();
    try {
      await menuBtn.waitFor({ state: "visible", timeout: 90000 });
    } catch {
      await page.screenshot({ path: path.join(__dirname, "fail.png"), fullPage: true }).catch(() => {});
      const names = await page.$$eval("a, button", els => els.filter(e => e.offsetWidth || e.offsetHeight)
        .map(e => (e.innerText || e.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 30))
        .filter(Boolean).slice(0, 40)).catch(() => []);
      throw new Error(`Menu not found. URL: ${page.url()} | visible: ${names.join(" | ")}`);
    }
    await menuBtn.click();

    for (const t of TYPES) {
      await pause(3000 + Math.random() * 2000);
      act("fetch_page", { type: t.key }); // NEW
      const filterWait = page.waitForResponse(
        r => new URL(r.url()).pathname === t.filter && (!t.has || r.url().includes(t.has)), { timeout: 90000 });
      filterWait.catch(() => {});
      await page.locator(`a[href^="${t.href}"]:visible`).first().click();
      const fres = await filterWait;
      await settle(page);
      if (blocked) throw new Error(`The server answered ${blocked}. Stopping.`);

      const period = new URL(page.url()).searchParams.get("taxYearAndTaxPeriod");
      let serverTotal = fres.headers()["x-total-count"] ? Number(fres.headers()["x-total-count"]) : null;
      let shape = "";
      try {
        const body = await fres.json();

        shape = Array.isArray(body) ? `array:${body.length}` : Object.keys(body || {}).slice(0, 8).join(",");
        if (serverTotal == null && body && !Array.isArray(body)) serverTotal = body.totalElements ?? body.total ?? body.totalCount ?? null;
      } catch {}

      const btn = page.locator('button[aria-label="excel export"]').first();
      await btn.waitFor({ state: "visible", timeout: 90000 });
      if (await btn.isDisabled()) {
        summary.push({ type: t.key, period, skipped: "excel button disabled", serverTotal });
        console.log(`${t.key} | period ${period} | excel button disabled, skipped`);
        act("fetch_skipped", { type: t.key }); // NEW
        continue;
      }
      act("fetch_download", { type: t.key }); // NEW
      const [download] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), btn.click()]);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const dest = path.join(RAW_DIR, `${t.key}-${period}-${stamp}.xlsx`);
      await download.saveAs(dest);

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(dest);
      const ws = wb.worksheets[0];
      const rows = Math.max(0, ws.actualRowCount - 1);
      const cols = ws.getRow(1).actualCellCount;
      const sha1 = crypto.createHash("sha1").update(fs.readFileSync(dest)).digest("hex");
      summary.push({ type: t.key, period, file: path.basename(dest), rows, cols, serverTotal, filterShape: shape, sha1 });
      console.log(`${t.key} | period ${period} | rows ${rows} | cols ${cols} | server total ${serverTotal}`);
      act("fetch_downloaded", { type: t.key, rows }); // NEW
      if (serverTotal != null && serverTotal !== rows) console.log("  WARNING: the file row count differs from the server total");
    }
  } catch (e) {
    console.error("\nStopped:", e.message);
    process.exitCode = 1;
  } finally {
    fs.writeFileSync(SUMMARY, JSON.stringify(summary, null, 2), "utf8");
    await browser.close().catch(() => {});

    console.log("Summary:", SUMMARY);
  }
})();