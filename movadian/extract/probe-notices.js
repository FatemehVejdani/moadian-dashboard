// Read-only probe for the e-notices inbox (manual login version).
// Never opens a notice. Never clicks print. Saves no session. Downloads nothing.
const { chromium } = require("playwright");
const readline = require("readline");

const RE_SECTION = /\u0627\u0637\u0644\u0627\u0639[\u06CC\u064A]\u0647.*\u0627\u0628\u0644\u0627\u063A[\u06CC\u064A]\u0647/;
const RE_INBOX = /[\u06A9\u0643]\u0627\u0631\u062A\u0627\u0628\u0644\s*\u0627\u0628\u0644\u0627\u063A/;
const RE_PRINT = /\u0686\u0627\u067E|\u067E\u0631\u06CC\u0646\u062A|print/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pause = () => sleep(3000 + Math.random() * 2000);
const mask = (s) => String(s).replace(/\d{8,}/g, "***");

function ask(msg) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(msg, () => { rl.close(); res(); }));
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  const context = await browser.newContext();
  await context.addInitScript(() => { window.print = () => {}; });

  const reqs = [];
  let blocked = null;
  context.on("response", (res) => {
    try {
      const st = res.status();
      const u = new URL(res.url());
      const isToken = u.pathname.includes("/access-management/web/v1/token");
      if (st === 429 || st === 403 || (st === 401 && !isToken)) blocked = st + " " + u.host + u.pathname;
      const rt = res.request().resourceType();
      if (["xhr", "fetch", "document"].includes(rt)) {
        reqs.push(res.request().method() + " " + st + " " + u.host + mask(u.pathname) +
          " [" + (res.headers()["content-type"] || "") + "]");
      }
    } catch (e) {}
  });
  const check = () => { if (blocked) throw new Error("BLOCKED " + blocked); };

  let page = await context.newPage();
  page.setDefaultTimeout(120000);
  const settle = async () => { try { await page.waitForLoadState("networkidle", { timeout: 60000 }); } catch (e) {} };

  async function listClickables() {
    const names = await page.evaluate(() =>
      Array.from(document.querySelectorAll("a,button,li,[role=menuitem]"))
        .filter((e) => e.offsetParent !== null)
        .map((e) => (e.innerText || "").trim().replace(/\s+/g, " "))
        .filter((t) => t && t.length < 60));
    console.log("VISIBLE_NAMES:", JSON.stringify(Array.from(new Set(names)).map(mask).slice(0, 80)));
  }

  async function clickByRe(re, label) {
    const loc = page.getByText(re).first();
    if (!(await loc.count())) { console.log("NOT_FOUND:", label); return false; }
    const txt = (await loc.innerText()) || "";
    if (RE_PRINT.test(txt)) { console.log("SKIPPED_PRINT_LIKE:", label); return false; }
    await loc.click();
    console.log("CLICKED:", label);
    return true;
  }

  const onList = () => /ShowPaper/i.test(page.url());

  try {
    await page.goto("https://my.tax.gov.ir/", { waitUntil: "domcontentloaded", timeout: 120000 });
    console.log("");
    console.log(">>> Log in manually in the opened Chrome window.");
    console.log(">>> When you see the dashboard (right sidebar menu), come back here and press Enter.");
    await ask("Press Enter after login: ");
    check();

    // use the newest tab that is on the tax site
    const pages = context.pages().filter((p) => /tax\.gov\.ir/.test(p.url()));
    if (pages.length) page = pages[pages.length - 1];
    page.setDefaultTimeout(120000);
    console.log("URL_AFTER_LOGIN:", new URL(page.url()).host + new URL(page.url()).pathname);
    await settle(); await pause();

    if (!onList()) {
      const ok1 = await clickByRe(RE_SECTION, "section");
      if (ok1) { await settle(); check(); await pause(); }
      const ok2 = ok1 ? await clickByRe(RE_INBOX, "inbox") : false;
      if (ok2) { await sleep(3000); await settle(); check(); await pause(); }
      if (!onList()) {
        await listClickables();
        console.log(">>> Auto-click did not reach the inbox.");
        console.log(">>> Click the two menu items yourself until the inbox table is visible, then press Enter.");
        await ask("Press Enter when the inbox table is visible: ");
        const p2 = context.pages().filter((p) => /tax\.gov\.ir/.test(p.url()));
        if (p2.length) page = p2[p2.length - 1];
        await settle(); check();
      }
    }

    console.log("URL_NOW:", new URL(page.url()).host + new URL(page.url()).pathname);
    const info = await page.evaluate(() => {
      const t = document.querySelector("table");
      const headers = t ? Array.from(t.querySelectorAll("th")).map((x) => x.innerText.trim()) : [];
      const rows = t ? t.querySelectorAll("tbody tr").length : 0;
      const pager = Array.from(document.querySelectorAll("[class*=pag],[class*=Pag],[class*=total],[class*=count],[class*=info]"))
        .filter((e) => e.offsetParent !== null)
        .map((e) => e.tagName + "." + e.className + " :: " + (e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 80));
      const buttons = Array.from(document.querySelectorAll("a,button"))
        .filter((e) => e.offsetParent !== null)
        .map((e) => (e.innerText || e.title || "").trim().replace(/\s+/g, " "))
        .filter((t) => t && t.length < 30);
      return { tables: document.querySelectorAll("table").length, headers, rows, pager, buttons };
    });
    console.log("TABLES:", info.tables);
    console.log("HEADERS:", JSON.stringify(info.headers));
    console.log("ROW_COUNT:", info.rows);
    console.log("PAGER_LIKE:", JSON.stringify(info.pager.map(mask).slice(0, 15)));
    console.log("BUTTON_NAMES:", JSON.stringify(Array.from(new Set(info.buttons)).map(mask).slice(0, 40)));
    await page.screenshot({ path: "notices-probe.png", fullPage: true });
  } catch (e) {
    console.log("ERROR:", mask(e.message));
  }

  console.log("--- REQUESTS (method status host+path [content-type]) ---");
  Array.from(new Set(reqs)).forEach((r) => console.log(r));
  await ask("Done. Press Enter to close the browser: ");
  await browser.close();
})();
