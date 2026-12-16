const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const SESSION = path.join(__dirname, "..", "login", "session.json");
const HOME = "https://tp.tax.gov.ir/counter";
const TARGET = "https://tp.tax.gov.ir/invoice/buy?taxYearAndTaxPeriod=140503&invoiceScope=ALL";
const REPORT = path.join(__dirname, "step-a-nav-report.txt");
// Persian words as unicode escapes: excel / download, "invoices" (menu), "internal purchase" (menu item).
const EXCEL = /excel|xls|download|export|\u0627[\u06a9\u0643]\u0633\u0644|\u062f\u0627\u0646\u0644\u0648\u062f/i;
const MENU_INVOICES = /\u0635\u0648\u0631\u062a\u062d\u0633\u0627\u0628/;
const MENU_BUY = /\u062e\u0631\u06cc\u062f \u062f\u0627\u062e\u0644\u06cc/;

(async () => {
  if (!fs.existsSync(SESSION)) { console.error("session.json not found."); process.exit(1); }
  const lines = [];
  const out = s => { lines.push(s); console.log(s); };
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  try {
    const context = await browser.newContext({ storageState: SESSION });
    const page = await context.newPage();
    const settle = async () => {
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(1500);
    };
    const where = label => out(`${label}: ${page.url()}`);

    // Step 1: open the counter home page and list the links that point to invoices.
    await page.goto(HOME, { waitUntil: "domcontentloaded", timeout: 60000 });
    await settle();
    where("1. After opening the counter");
    const links = await page.$$eval("a[href]", as => as.map(a => ({
      text: (a.innerText || "").trim().replace(/\s+/g, " ").slice(0, 50),
      href: a.getAttribute("href"),
      visible: !!(a.offsetWidth || a.offsetHeight),
    })));
    const inv = links.filter(l => /invoice/i.test(l.href || ""));
    out(`Links containing "invoice": ${inv.length}`);
    inv.slice(0, 40).forEach(l => out(`  visible=${l.visible} | ${l.text} -> ${l.href}`));

    // Step 2: try the direct address again, now that the app has started.
    await page.goto(TARGET, { waitUntil: "domcontentloaded", timeout: 60000 });
    await settle();
    where("2. After the direct address (second try)");

    // Step 3: if still not there, go through the menu by clicking (navigation only).
    if (!page.url().includes("/invoice/buy")) {
      await page.goto(HOME, { waitUntil: "domcontentloaded", timeout: 60000 });
      await settle();
      try {
        await page.getByText(MENU_INVOICES).first().click({ timeout: 5000 });
        await page.waitForTimeout(800);
        await page.getByText(MENU_BUY).first().click({ timeout: 5000 });
        await settle();
      } catch (e) {
        out(`Menu click failed: ${String(e.message).split("\n")[0]}`);
      }
      where("3. After menu clicks");
    }

    // Step 4: if the purchase page is open, look for the Excel button.
    await page.screenshot({ path: path.join(__dirname, "step-a-nav.png"), fullPage: true });
    if (page.url().includes("/invoice/")) {
      const info = await page.evaluate(({ src, flags }) => {
        const re = new RegExp(src, flags);
        const names = ["title", "aria-label", "alt", "class", "id", "href", "name"];
        const nodes = Array.from(document.querySelectorAll("button, a, [role='button'], [onclick], i, svg, img"));
        const matches = [];
        for (const el of nodes) {
          const text = (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 60);
          const attrs = names.map(a => `${a}=${el.getAttribute(a) || ""}`).join(" | ");
          if (!re.test(text + " " + attrs)) continue;
          matches.push({ tag: el.tagName.toLowerCase(), text, attrs, html: el.outerHTML.slice(0, 250), visible: !!(el.offsetWidth || el.offsetHeight) });
        }
        const buttons = Array.from(new Set(Array.from(document.querySelectorAll("button, a, [role='button']"))
          .filter(el => el.offsetWidth || el.offsetHeight)
          .map(el => (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 40)).filter(Boolean)));
        return { rows: document.querySelectorAll("table tbody tr").length, matches: matches.slice(0, 40), buttons: buttons.slice(0, 60) };
      }, { src: EXCEL.source, flags: EXCEL.flags });
      out(`\nTable rows: ${info.rows}`);
      out(`Candidates for the Excel button: ${info.matches.length}`);
      info.matches.forEach((m, i) => {
        out(`\n[${i + 1}] <${m.tag}> visible=${m.visible} text="${m.text}"`);
        out(`    attrs: ${m.attrs}`);
        out(`    html : ${m.html}`);
      });
      out(`\nVisible buttons and links:\n${info.buttons.join(" | ")}`);
    } else {
      out("\nThe purchase page was not reached.");
      const buttons = await page.$$eval("a, button, [role='button']", els =>
        Array.from(new Set(els.filter(e => e.offsetWidth || e.offsetHeight)
          .map(e => (e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 40)).filter(Boolean))).slice(0, 80));
      out(`Visible buttons and links:\n${buttons.join(" | ")}`);
    }
  } finally {
    await browser.close();
    fs.writeFileSync(REPORT, lines.join("\n"), "utf8");
    console.log(`\nReport saved: ${REPORT}`);
  }
})().catch(e => { console.error(e); process.exit(1); });