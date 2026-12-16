const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const SESSION = path.join(__dirname, "..", "login", "session.json");
const URLS = [
  "https://my.tax.gov.ir/Page/Dashboard",
  "https://tp.tax.gov.ir/invoice/buy?taxYearAndTaxPeriod=140503&invoiceScope=ALL",
];

(async () => {
  if (!fs.existsSync(SESSION)) { console.error("session.json not found."); process.exit(1); }
  const st = fs.statSync(SESSION);
  console.log("session.json saved:", st.mtime.toISOString(), `(${Math.round((Date.now() - st.mtimeMs) / 60000)} minutes ago)`);
  const state = JSON.parse(fs.readFileSync(SESSION, "utf8"));
  console.log("Cookies (names only, values hidden):");
  for (const c of state.cookies || []) {
    const exp = c.expires && c.expires > 0 ? new Date(c.expires * 1000).toISOString() : "session-only";
    console.log(`  ${c.domain} | ${c.name} | expires: ${exp}`);
  }
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  try {
    const context = await browser.newContext({ storageState: SESSION });
    const page = await context.newPage();
    for (const url of URLS) {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(1500);
      console.log(`\nRequested: ${url}\nFinal    : ${page.url()}`);
    }
  } finally {
    await browser.close();

  }
})().catch(e => { console.error(e); process.exit(1); });