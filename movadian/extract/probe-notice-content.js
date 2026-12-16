const { chromium } = require("playwright");
const readline = require("readline");
const mk = (s) => String(s).replace(/\d{8,}/g, (m) => "#" + m.length).replace(/[A-Za-z0-9+\/=_-]{24,}/g, "<tok>");
function ask(msg) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(msg, (a) => { rl.close(); res(a); }));
}
function shape(v, d = 0) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "[" + v.length + "]" + (v.length && d < 3 ? " of " + shape(v[0], d + 1) : "");
  if (typeof v === "object") return d >= 3 ? "{...}" : "{" + Object.keys(v).slice(0, 30).map((k) => k + ": " + shape(v[k], d + 1)).join(", ") + "}";
  return typeof v === "string" ? "string(" + v.length + ")" : typeof v;
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  const context = await browser.newContext();
  await context.addInitScript(() => { window.print = () => {}; });
  const seen = [];
  context.on("page", (p) => console.log("NEW_TAB_OPENED:", mk(p.url())));
  context.on("response", async (res) => {
    try {
      const u = new URL(res.url());
      if (u.hostname !== "my.tax.gov.ir") return;
      const req = res.request();
      const rt = req.resourceType();
      const ct = res.headers()["content-type"] || "";
      if (!["xhr", "fetch", "document", "image", "other"].includes(rt) && !/pdf|image/i.test(ct)) return;
      if (/\.(css|js|woff2?|ttf|svg|ico)$/i.test(u.pathname)) return;
      const qs = Array.from(u.searchParams.keys()).join(",");
      let post = "";
      const pd = req.postData();
      if (pd) { try { post = " POSTKEYS=" + Object.keys(JSON.parse(pd)).join(","); } catch (e) { post = " POST(form/other, " + pd.length + "B, keys=" + Array.from(new URLSearchParams(pd).keys()).join(",") + ")"; } }
      let extra = "";
      try {
        if (/json/i.test(ct)) extra = " SHAPE=" + mk(shape(await res.json()));
        else if (/html/i.test(ct)) { const t = await res.text(); extra = " HTML(" + t.length + "B)"; }
        else { const b = await res.body(); extra = " BODY(" + b.length + "B)"; }
      } catch (e) {}
      if (res.status() === 429 || res.status() === 403) console.log("!!! WARNING status " + res.status() + " " + u.pathname);
      seen.push(req.method() + " " + res.status() + " " + rt + " " + mk(u.pathname) + (qs ? " ?" + qs : "") + " [" + ct + "]" + post + extra);
    } catch (e) {}
  });

  const pg = await context.newPage();
  try { await pg.goto("https://my.tax.gov.ir/", { waitUntil: "domcontentloaded", timeout: 120000 }); } catch (e) { console.log("goto error:", e.message); }
  console.log(">>> Log in, open the notices table, then open ONE notice yourself (click 'show' on it).");
  console.log(">>> When its content is visible on screen, press Enter here. Script clicks nothing.");
  for (;;) {
    const a = await ask("\nEnter = snapshot | q = quit: ");
    if (a.trim().toLowerCase() === "q") break;
    try {
      for (const p of context.pages().filter((x) => /tax\.gov\.ir/.test(x.url()))) {
        const info = await p.evaluate(() => {
          const vis = (e) => e.offsetParent !== null || e.getClientRects().length > 0;
          const frames = Array.from(document.querySelectorAll("iframe,embed,object")).map((e) => ({ tag: e.tagName, src: (e.src || e.data || "").slice(0, 200), type: e.type || "", visible: vis(e) }));
          const modals = Array.from(document.querySelectorAll('.modal,[role=dialog],dialog,[class*=popup],[class*=Popup],[class*=paper],[id*=paper],[id*=Paper]'))
            .filter(vis).map((e) => ({ tag: e.tagName, id: e.id, cls: String(e.className).slice(0, 60), textLen: (e.innerText || "").length, text: (e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 250), imgs: e.querySelectorAll("img").length, tables: e.querySelectorAll("table").length }));
          const links = Array.from(document.querySelectorAll("a[download],a[href$='.pdf'],a[href*='Download'],a[href*='download']")).map((a) => (a.getAttribute("href") || "").slice(0, 150));
          const btns = Array.from(document.querySelectorAll("button,a")).filter(vis).map((e) => (e.innerText || e.title || "").trim().replace(/\s+/g, " ")).filter((t) => t && t.length < 30);
          return { frames, modals, links, btns: Array.from(new Set(btns)).slice(0, 40), bodyTextLen: (document.body.innerText || "").length };
        });
        console.log("\nPAGE:", mk(new URL(p.url()).pathname));
        console.log(mk(JSON.stringify(info, null, 1)));
      }
    } catch (e) { console.log("snapshot error:", mk(e.message)); }
  }
  console.log("\n--- REQUESTS ---");
  Array.from(new Set(seen)).forEach((l) => console.log(l));
  await browser.close();
})();
