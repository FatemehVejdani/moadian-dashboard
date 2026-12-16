const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { importNotices, logNoticeError } = require("../../dashbord/notices-db");

const SESSION_FILES = [
  path.join(__dirname, "session-extract.json"),
  path.join(__dirname, "..", "login", "session.json"),
];
const RAW_DIR = path.join(__dirname, "raw");
const SUMMARY = path.join(__dirname, "last-notices.json");
const MY_HOME = "https://my.tax.gov.ir/";
// Persian menu text as unicode escapes (e-notice inbox), so the source stays ASCII.
const RE_INBOX = /[\u06A9\u0643]\u0627\u0631\u062A\u0627\u0628\u0644\s*\u0627\u0628\u0644\u0627\u063A/;
const DATE = /^\d{4}\/\d{2}\/\d{2}$/;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = (page) => page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
const ask = (msg) => new Promise((res) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(msg, () => { rl.close(); res(); });
});
const toAscii = (s) => String(s ?? "")
  .replace(/[\u06F0-\u06F9]/g, (c) => c.charCodeAt(0) - 0x06f0)
  .replace(/[\u0660-\u0669]/g, (c) => c.charCodeAt(0) - 0x0660);
const clean = (s) => toAscii(s).replace(/\u064A/g, "\u06CC").replace(/\u0643/g, "\u06A9").replace(/\s+/g, " ").trim();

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

(async () => {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const sess = pickSession();
  console.log(sess ? `Using saved session: ${path.basename(sess.file)}` : "No valid saved session. You will log in by hand.");
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  let summary = {};
  try {
    const context = await browser.newContext(sess ? { storageState: sess.file } : {});
    await context.addInitScript(() => { window.print = () => {}; });
    let blocked = null;
    context.on("response", (r) => {
      try {
        const u = new URL(r.url());
        if (u.hostname === "my.tax.gov.ir" && (r.status() === 429 || r.status() === 403)) blocked = `${r.status()} ${u.pathname}`;
      } catch {}
    });
    const check = () => { if (blocked) throw new Error(`The server answered ${blocked}. Stopping.`); };

    const page = await context.newPage();
    await page.goto(MY_HOME, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.waitForURL(/\/Page\/Dashboard/i, { timeout: 30000 }).catch(() => {});
    if (!/\/Page\/Dashboard/i.test(page.url())) {
      if (process.env.AUTO_RUN) throw new Error("Session was not accepted. Manual login is off in automatic mode.");
      console.log("Not logged in. Log in by hand in the browser window (up to 15 minutes).");
      await page.waitForURL(/\/Page\/Dashboard/i, { timeout: 900000 });
    }
    await settle(page); check();
    await pause(3000 + Math.random() * 2000);

    let target = page;
    if (process.env.MANUAL_NAV === "1") {
      console.log("Open the e-notice inbox yourself, then press Enter here.");
      await ask("Press Enter when the table is visible: ");
      const tp = context.pages().filter((p) => /my\.tax\.gov\.ir\/Page\/ShowPaper/i.test(p.url()));
      if (!tp.length) throw new Error("The notices page is not open.");
      target = tp[tp.length - 1];
    } else {
      // Only this menu link is clicked. Nothing inside the notices table is ever clicked.
      const link = page.locator("a,button").filter({ hasText: RE_INBOX }).first();
      await link.waitFor({ state: "visible", timeout: 60000 });
      const [popup] = await Promise.all([context.waitForEvent("page", { timeout: 8000 }).catch(() => null), link.click()]);
      target = popup || page;
    }
    await target.waitForURL(/\/Page\/ShowPaper/i, { timeout: 60000 });
    await settle(target); check();
    await pause(3000 + Math.random() * 2000);

    const data = await target.evaluate(() => {
      const link = document.querySelector('a[onclick*="loadPapaer"]');
      const table = link && link.closest("table");
      if (!table) return null;
      return {
        heads: Array.from(table.querySelectorAll("th")).map((x) => x.innerText.trim()),
        rows: Array.from(table.querySelectorAll("tbody tr")).map((tr) =>
          Array.from(tr.children).map((c) => c.innerText.trim().replace(/\s+/g, " "))),
      };
    });
    if (!data) throw new Error("Notices table not found on the page. Nothing was saved.");
    if (data.heads.length !== 9) throw new Error(`Expected 9 columns, found ${data.heads.length}. Nothing was saved.`);

    const rows = data.rows.map((c, i) => {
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
  } catch (e) {
    console.error("\nStopped:", e.message);
    try { logNoticeError(e.message); } catch {}
    summary = { at: new Date().toISOString(), error: e.message };
    process.exitCode = 1;
  } finally {
    fs.writeFileSync(SUMMARY, JSON.stringify(summary, null, 2), "utf8");
    await browser.close().catch(() => {});
  }
})();
