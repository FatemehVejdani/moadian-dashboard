const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const readline = require("readline");

const OUT = path.join(__dirname, "manual-log.jsonl");
const SAMPLES = path.join(__dirname, "samples");
const SESSION_OUT = path.join(__dirname, "session-manual.json");
const START_URL = "https://my.tax.gov.ir/";
const TP = "tp.tax.gov.ir";

fs.mkdirSync(SAMPLES, { recursive: true });
fs.writeFileSync(OUT, "");
const log = o => fs.appendFileSync(OUT, JSON.stringify({ t: new Date().toISOString(), ...o }) + "\n");
const mask = s => String(s || "")
  .replace(/((?:token|authorization|password|pass|csrf|cookie|captcha)[^&,}:=]*["']?\s*[:=]\s*)("[^"]*"|[^&,}\s]*)/gi, '$1"XXX"')
  .slice(0, 3000);
// Only the tax-payer app keeps its query string and request body. The login site never does.
const safeUrl = u => { try { const x = new URL(u); return x.hostname === TP ? u : x.origin + x.pathname; } catch { return u; } };
const watched = t => t === "xhr" || t === "fetch" || t === "document";

// Runs inside every page: reports what was clicked, never what was typed.
const CLICK_HOOK = () => {
  document.addEventListener("click", e => {
    try {
      const el = e.target.closest("a,button,[role='button'],li,input,[onclick]") || e.target;
      const tag = el.tagName.toLowerCase();
      const typed = tag === "input" && !["button", "submit", "checkbox", "radio"].includes((el.getAttribute("type") || "text").toLowerCase());
      const attrs = {};
      for (const a of ["id", "class", "href", "title", "aria-label", "name", "type", "role"]) {
        if (el.getAttribute(a)) attrs[a] = el.getAttribute(a).slice(0, 120);
      }

      const chain = [];
      let n = el;
      for (let i = 0; n && i < 4; i++, n = n.parentElement) {
        chain.push(n.tagName.toLowerCase() + (n.id ? "#" + n.id : "") + (n.classList.length ? "." + Array.from(n.classList).slice(0, 2).join(".") : ""));
      }
      window.__recClick({
        url: location.origin + location.pathname,
        tag, attrs, path: chain.reverse().join(" > "),
        text: typed ? "" : (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 60),
        html: typed ? "" : el.outerHTML.slice(0, 250),
      });
    } catch {}
  }, true);
};

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  const context = await browser.newContext({ acceptDownloads: true });
  let clicks = 0, downloads = 0, closed = false;
  browser.on("disconnected", () => { closed = true; });

  await context.exposeFunction("__recClick", info => { clicks++; log({ kind: "click", ...info }); });
  await context.addInitScript(CLICK_HOOK);

  context.on("request", req => {
    if (!watched(req.resourceType())) return;
    const tp = new URL(req.url()).hostname === TP;
    log({ kind: "request", method: req.method(), type: req.resourceType(), url: safeUrl(req.url()), body: tp ? mask(req.postData()) : "" });
  });
  context.on("response", res => {
    if (!watched(res.request().resourceType())) return;
    const h = res.headers();

    log({ kind: "response", status: res.status(), url: safeUrl(res.url()), contentType: h["content-type"], disposition: h["content-disposition"] });
  });
  const attach = p => {
    p.on("framenavigated", f => { if (f === p.mainFrame()) log({ kind: "navigate", url: safeUrl(f.url()) }); });
    p.on("download", async d => {
      try {
        const dest = path.join(SAMPLES, `${Date.now()}-${d.suggestedFilename()}`);
        await d.saveAs(dest);
        downloads++;
        log({ kind: "download", url: safeUrl(d.url()), file: d.suggestedFilename(), bytes: fs.statSync(dest).size });
        console.log("Download saved:", dest);
      } catch (e) { log({ kind: "download-error", error: String(e.message).split("\n")[0] }); }
    });
  };
  context.on("page", attach);
  const page = await context.newPage();
  attach(page);
  await page.goto(START_URL, { waitUntil: "domcontentloaded" });

  console.log("Browser is open. Do everything by hand at normal speed. Do NOT close the browser window.");
  console.log("When you are done, come back here and press Enter.");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  await new Promise(r => rl.question("Press Enter to finish... ", r));
  rl.close();

  if (!closed) {
    try { await context.storageState({ path: SESSION_OUT }); console.log("Fresh session saved:", SESSION_OUT, "(treat it like a password)"); }
    catch (e) { console.log("Session not saved:", String(e.message).split("\n")[0]); }
    await browser.close().catch(() => {});
  } else {
    console.log("The browser was closed early, so the session was not saved.");
  }

  console.log(`Clicks: ${clicks} | Downloads: ${downloads}`);
  console.log("Log:", OUT);
})().catch(e => { console.error(e); process.exit(1); });