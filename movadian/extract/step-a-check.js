const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const SESSION = path.join(__dirname, "..", "login", "session.json");
// The tax year and period code (e.g. 140503) is part of the address.
const PAGE_URL = "https://tp.tax.gov.ir/invoice/buy?taxYearAndTaxPeriod=140503&invoiceScope=ALL";
const REPORT = path.join(__dirname, "step-a-report.txt");
// Persian words for "excel", "download", "output", written as unicode escapes to keep the source ASCII.
const WORDS = /excel|xls|download|export|\u0627[\u06a9\u0643]\u0633\u0644|\u062f\u0627\u0646\u0644\u0648\u062f|\u062e\u0631\u0648\u062c[\u06cc\u064a]/i;

(async () => {
  if (!fs.existsSync(SESSION)) {
    console.error("session.json not found. Run the login step first.");
    process.exit(1);
  }
  const lines = [];
  const out = s => { lines.push(s); console.log(s); };
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  try {
    const context = await browser.newContext({ storageState: SESSION });
    const page = await context.newPage();
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2000);

    const finalUrl = page.url();
    out(`Requested : ${PAGE_URL}`);
    out(`Final URL : ${finalUrl}`);
    out(`Same page : ${finalUrl.startsWith(PAGE_URL.split("?")[0])}`);
    out(`Title     : ${await page.title()}`);
    await page.screenshot({ path: path.join(__dirname, "step-a.png"), fullPage: true });


    const info = await page.evaluate(({ src, flags }) => {
      const re = new RegExp(src, flags);
      const attrNames = ["title", "aria-label", "alt", "class", "id", "href", "name", "data-original-title"];
      const nodes = Array.from(document.querySelectorAll(
        "button, a, [role='button'], input[type='button'], input[type='submit'], [onclick], i, svg, img"));
      const matches = [];
      for (const el of nodes) {
        const text = (el.innerText || el.value || "").trim().replace(/\s+/g, " ").slice(0, 80);
        const attrs = attrNames.map(a => `${a}=${el.getAttribute(a) || ""}`).join(" | ");
        if (!re.test(text + " " + attrs)) continue;
        matches.push({
          tag: el.tagName.toLowerCase(),
          text,
          attrs,
          html: el.outerHTML.slice(0, 250),
          visible: !!(el.offsetWidth || el.offsetHeight),
        });
      }
      const buttons = Array.from(new Set(
        Array.from(document.querySelectorAll("button, a, [role='button']"))
          .filter(el => el.offsetWidth || el.offsetHeight)
          .map(el => (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 40))
          .filter(Boolean)));
      return {
        rows: document.querySelectorAll("table tbody tr").length,
        matches: matches.slice(0, 40),
        buttons: buttons.slice(0, 60),
      };
    }, { src: WORDS.source, flags: WORDS.flags });

    out(`Table rows: ${info.rows}`);

    out(`\nCandidates for the Excel button: ${info.matches.length}`);
    info.matches.forEach((m, i) => {
      out(`\n[${i + 1}] <${m.tag}> visible=${m.visible} text="${m.text}"`);
      out(`    attrs: ${m.attrs}`);
      out(`    html : ${m.html}`);
    });
    out(`\nVisible buttons and links:\n${info.buttons.join(" | ")}`);
  } finally {
    await browser.close();
    fs.writeFileSync(REPORT, lines.join("\n"), "utf8");
    console.log(`\nReport saved: ${REPORT}`);
  }
})().catch(e => { console.error(e); process.exit(1); });