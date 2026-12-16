const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const ask = (m) => new Promise((res) => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question(m, () => { rl.close(); res(); }); });
const mk = (s) => String(s).replace(/\d+/g, "#");
const files = [path.join(__dirname, "session-extract.json"), path.join(__dirname, "..", "login", "session.json")].filter((f) => fs.existsSync(f));
const sess = files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  try {
    const context = await browser.newContext(sess ? { storageState: sess } : {});
    const page = await context.newPage();
    await page.goto("https://my.tax.gov.ir/", { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.waitForURL(/\/Page\/Dashboard/i, { timeout: 900000 });
    await ask("Open the notices table (click nothing else), then press Enter: ");
    const tab = context.pages().filter((p) => /\/Page\/ShowPaper/i.test(p.url())).pop();
    if (!tab) throw new Error("notices page not open");
    const info = await tab.evaluate(() => {
      const link = document.querySelector('a[onclick*="loadPapaer"]');
      const table = link && link.closest("table");
      const rows = table ? Array.from(table.querySelectorAll("tbody tr")) : [];
      return rows.map((tr) => ({
        cells: tr.children.length,
        anchors: Array.from(tr.querySelectorAll("a,button")).map((a) => (a.getAttribute("onclick") || a.getAttribute("href") || "").slice(0, 80)),
        c6: (tr.children[6] ? tr.children[6].innerText.trim() : ""),
        c7: (tr.children[7] ? tr.children[7].innerText.trim() : ""),
      }));
    });
    const g = {};
    for (const r of info) {
      const k = r.cells + " cells | " + mk(JSON.stringify(r.anchors)) + " | " + mk(r.c6) + " | " + mk(r.c7);
      g[k] = (g[k] || 0) + 1;
    }
    console.log("total rows:", info.length);
    Object.entries(g).sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log(n, "x", k));
  } catch (e) { console.error("Stopped:", e.message); }
  finally { await browser.close().catch(() => {}); }
})();
