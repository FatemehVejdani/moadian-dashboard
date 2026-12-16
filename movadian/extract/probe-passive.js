const { chromium } = require("playwright");
const readline = require("readline");
const mask = (s) => String(s).replace(/\d{8,}/g, "***");

function shape(v, d = 0) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "[" + v.length + "]" + (v.length && d < 3 ? " of " + shape(v[0], d + 1) : "");
  if (typeof v === "object") {
    if (d >= 3) return "{...}";
    return "{" + Object.keys(v).slice(0, 30).map((k) => k + ": " + shape(v[k], d + 1)).join(", ") + "}";
  }
  if (typeof v === "number") return Math.abs(v) < 100000 ? String(v) : "number";
  return typeof v;
}

function ask(msg) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(msg, (a) => { rl.close(); res(a); }));
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  const context = await browser.newContext();
  const seen = new Map();
  let reported = false;

  context.on("response", async (res) => {
    try {
      const req = res.request();
      if (!["xhr", "fetch", "document"].includes(req.resourceType())) return;
      const u = new URL(res.url());
      const st = res.status();
      const ct = res.headers()["content-type"] || "";
      const qs = Array.from(u.searchParams.keys()).join(",");
      let post = "";
      const pd = req.postData();
      if (pd) { try { post = " POSTKEYS=" + Object.keys(JSON.parse(pd)).join(","); } catch (e) { post = " POST(non-json)"; } }
      let sh = "";
      if (/json/i.test(ct) && !u.pathname.includes("/token")) {
        try { sh = " SHAPE=" + mask(shape(await res.json())); } catch (e) {}
      }
      if (st === 429 || st === 403) console.log("!!! WARNING status " + st + " " + u.host + u.pathname);
      seen.set(req.method() + " " + u.host + mask(u.pathname),
        req.method() + " " + st + " " + u.host + mask(u.pathname) + (qs ? " ?" + qs : "") + " [" + ct + "]" + post + sh);
    } catch (e) {}
  });

  function report() {
    if (reported) return;
    reported = true;
    console.log("\n--- REQUESTS ---");
    Array.from(seen.values()).forEach((l) => console.log(l));
  }
  browser.on("disconnected", () => { report(); process.exit(0); });

  async function snapshot() {
    const pages = context.pages().filter((p) => /tax\.gov\.ir/.test(p.url()));
    const p = pages[pages.length - 1];
    if (!p) { console.log("no tax.gov.ir tab found"); return; }
    const u = new URL(p.url());
    const info = await p.evaluate(() => {
      const t = document.querySelector("table");
      const headers = t ? Array.from(t.querySelectorAll("th")).map((x) => x.innerText.trim()) : [];
      const rows = t ? t.querySelectorAll("tbody tr").length : 0;
      const firstRowCells = t && t.querySelector("tbody tr") ? t.querySelector("tbody tr").children.length : 0;
      const pager = Array.from(document.querySelectorAll("[class*=pag],[class*=Pag],[class*=total],[class*=count]"))
        .filter((e) => e.offsetParent !== null)
        .map((e) => e.tagName + "." + e.className + " :: " + (e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 80));
      const buttons = Array.from(document.querySelectorAll("a,button"))
        .filter((e) => e.offsetParent !== null)
        .map((e) => (e.innerText || e.title || "").trim().replace(/\s+/g, " "))
        .filter((x) => x && x.length < 30);
      return { tables: document.querySelectorAll("table").length, headers, rows, firstRowCells, pager, buttons };
    });
    console.log("URL:", u.host + mask(u.pathname) + (u.search ? " ?" + Array.from(u.searchParams.keys()).join(",") : ""));
    console.log("TABLES:", info.tables, " ROWS:", info.rows, " FIRST_ROW_CELLS:", info.firstRowCells);
    console.log("HEADERS:", JSON.stringify(info.headers));
    console.log("PAGER_LIKE:", JSON.stringify(info.pager.map(mask).slice(0, 15)));
    console.log("BUTTONS:", JSON.stringify(Array.from(new Set(info.buttons)).map(mask).slice(0, 40)));
  }

  const pg = await context.newPage();
  try {
    await pg.goto("https://my.tax.gov.ir/", { waitUntil: "domcontentloaded", timeout: 120000 });
  } catch (e) {
    console.log("goto error:", e.message);
  }
  console.log(">>> Chrome is open on my.tax.gov.ir. Log in yourself, go to the notices table.");
  console.log(">>> This script clicks nothing and opens nothing. It only listens.");
  for (;;) {
    const a = await ask("\nEnter = snapshot of current page | q = finish: ");
    if (a.trim().toLowerCase() === "q") break;
    try { await snapshot(); } catch (e) { console.log("snapshot error:", mask(e.message)); }
  }
  report();
  await browser.close();
})();
