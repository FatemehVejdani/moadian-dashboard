const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const crypto = require("crypto");
const { db, now } = require("../../dashbord/invoices-db");

const SESSION_FILES = [
  path.join(__dirname, "session-extract.json"),
  path.join(__dirname, "..", "login", "session.json"),
];
const MY_HOME = "https://my.tax.gov.ir/";
const LIMIT = Math.min(25, Math.max(1, Number(process.env.LIMIT) || 1));
const ONLY_FN = process.env.FN || "";
const IMG_HOST = "accounts.tax.gov.ir";

db.exec(`
CREATE TABLE IF NOT EXISTS notice_content (
  notice_id TEXT PRIMARY KEY,
  view_path TEXT,
  html TEXT NOT NULL,
  text TEXT NOT NULL,
  sha1 TEXT NOT NULL,
  flags TEXT,
  fetched_at TEXT NOT NULL
);
`);

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const ask = (msg) => new Promise((res) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(msg, () => { rl.close(); res(); });
});
const toAscii = (s) => String(s ?? "")
  .replace(/[\u06F0-\u06F9]/g, (c) => c.charCodeAt(0) - 0x06f0)
  .replace(/[\u0660-\u0669]/g, (c) => c.charCodeAt(0) - 0x0660);
const clean = (s) => toAscii(s).replace(/\u064A/g, "\u06CC").replace(/\u0643/g, "\u06A9").replace(/\s+/g, " ").trim();
const mask = (s) => String(s).replace(/\d{6,}/g, (m) => "#" + m.length).replace(/[A-Za-z0-9+\/=_-]{32,}/g, "<tok>");
const tail = (id) => "..." + String(id).slice(-4);

// "notified" as unicode escapes (no Persian text in code)
const OK_SHOW = clean("\u0627\u0628\u0644\u0627\u063A \u0634\u062F\u0647");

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

async function inlineImages(html) {
  const srcs = [...new Set([...html.matchAll(/<img[^>]*\ssrc="(https?:[^"]+)"/gi)].map((m) => m[1]))];
  let out = html, failed = 0;
  for (const src of srcs) {
    try {
      if (new URL(src).hostname !== IMG_HOST) { failed++; continue; }
      const res = await fetch(src.replace(/^http:/, "https:"), { signal: AbortSignal.timeout(30000) });
      const type = (res.headers.get("content-type") || "").split(";")[0].trim();
      const buf = Buffer.from(await res.arrayBuffer());
      if (!res.ok || !/^image\/(png|jpeg|gif)$/i.test(type) || buf.length > 200 * 1024) { failed++; continue; }
      out = out.split(src).join("data:" + type + ";base64," + buf.toString("base64"));
    } catch { failed++; }
  }
  return { html: out, failed };
}

(async () => {
  const sess = pickSession();
  console.log(sess ? `Using saved session: ${path.basename(sess.file)}` : "No valid saved session. You will log in by hand.");
  const browser = await chromium.launch({ channel: "chrome", headless: process.env.HEADLESS !== "0" });
  let exitCode = 0;
  try {
    const context = await browser.newContext(sess ? { storageState: sess.file } : {});
    await context.addInitScript(() => { window.print = () => {}; });
    const page = await context.newPage();
    await page.goto(MY_HOME, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.waitForURL(/\/Page\/Dashboard/i, { timeout: 30000 }).catch(() => {});
    if (!/\/Page\/Dashboard/i.test(page.url())) {
      console.log("Not logged in. Log in by hand in the browser window (up to 15 minutes).");
      await page.waitForURL(/\/Page\/Dashboard/i, { timeout: 900000 });
    }
    console.log("Open the notices table yourself (do NOT open any notice), then press Enter here.");
    await ask("Press Enter when the table is visible: ");
    const tabs = context.pages().filter((p) => /my\.tax\.gov\.ir\/Page\/ShowPaper/i.test(p.url()));
    if (!tabs.length) throw new Error("The notices page is not open.");
    const target = tabs[tabs.length - 1];

    // Read-only scan: rows, the first three numbers of any onclick call, and the SOURCE of each function (never called)
    const scan = await target.evaluate(() => {
      const RX = /^\s*([A-Za-z_$][\w$]*)\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/;
      const parse = (el) => { const m = (el.getAttribute("onclick") || "").match(RX); return m ? { fn: m[1], a: m[2], b: m[3], c: m[4] } : null; };
      const callOf = (tr) => { for (const e of tr.querySelectorAll("[onclick]")) { const p = parse(e); if (p) return p; } return null; };
      let best = null, bestN = 0;
      for (const t of document.querySelectorAll("table")) {
        const n = Array.from(t.querySelectorAll("tbody tr")).filter((tr) => callOf(tr)).length;
        if (n > bestN) { best = t; bestN = n; }
      }
      if (!best) return null;
      const rows = Array.from(best.querySelectorAll("tbody tr")).map((tr) => ({
        cells: Array.from(tr.children).map((c) => c.innerText.trim().replace(/\s+/g, " ")),
        call: callOf(tr),
      }));
      const check = (name, depth) => {
        const f = window[name];
        if (typeof f !== "function") return { ok: false, why: "function not found" };
        const s = Function.prototype.toString.call(f);
        if (/\[native code\]/.test(s)) return { ok: false, why: "native" };
        const i = s.indexOf("ViewNotify");
        if (i >= 0) return { ok: true, snippet: s.slice(Math.max(0, i - 80), i + 140) };
        if (depth < 2) {
          for (const id of new Set(s.match(/[A-Za-z_$][\w$]*(?=\s*\()/g) || [])) {
            if (id !== name && typeof window[id] === "function") {
              const r = check(id, depth + 1);
              if (r.ok) return { ok: true, via: id, snippet: r.snippet };
            }
          }
        }
        return { ok: false, why: "no ViewNotify in function" };
      };
      const fns = {};
      for (const r of rows) if (r.call && !(r.call.fn in fns)) fns[r.call.fn] = check(r.call.fn, 0);
      return { rows, fns };
    });
    if (!scan) throw new Error("Notices table not found. Nothing was done.");

    const dbRows = db.prepare("SELECT notice_id, notice_key FROM notices").all();
    const inDb = new Map(dbRows.map((r) => [r.notice_id, r.notice_key || 0]));
    const stored = new Set(db.prepare("SELECT notice_id FROM notice_content").all().map((r) => r.notice_id));

    console.log("\nFUNCTIONS FOUND IN ROWS:");
    for (const [name, r] of Object.entries(scan.fns)) {
      const n = scan.rows.filter((x) => x.call && x.call.fn === name).length;
      console.log(` ${name}: ${n} rows | ${r.ok ? "OK" + (r.via ? " (via " + r.via + ")" : "") : "SKIPPED - " + r.why}`);
      if (r.ok) console.log("   source near ViewNotify:", mask(r.snippet.replace(/\s+/g, " ")));
    }

    const stat = { rows: scan.rows.length, hasContent: 0, noId: 0, noCall: 0, notNotified: 0, badFn: 0, otherFn: 0 };
    const todo = [];
    for (const r of scan.rows) {
      const id = r.cells.map(clean).find((c) => inDb.has(c));
      if (!id) { stat.noId++; continue; }
      if (!r.call) { stat.noCall++; continue; }
      if (stored.has(id)) { stat.hasContent++; continue; }
      if (!r.cells.some((c) => clean(c) === OK_SHOW)) { stat.notNotified++; continue; }
      if (!scan.fns[r.call.fn].ok) { stat.badFn++; continue; }
      if (ONLY_FN && r.call.fn !== ONLY_FN) { stat.otherFn++; continue; }
      todo.push({ id, fn: r.call.fn, key: inDb.get(id), path: `/Page/ViewNotify/${r.call.a}/${r.call.b}/${r.call.c}` });
    }
    todo.sort((a, b) => b.key - a.key); // newest first
    console.log("\nROWS:", stat.rows, "| already stored:", stat.hasContent, "| no id match:", stat.noId, "| no onclick:", stat.noCall,
      "| not notified (never opened):", stat.notNotified, "| function not verified:", stat.badFn, "| other function (FN filter):", stat.otherFn);
    console.log("ELIGIBLE:", todo.length, "| this run will open:", Math.min(LIMIT, todo.length));
    const batch = todo.slice(0, LIMIT);
    if (!batch.length) { console.log("Nothing to fetch."); return; }
    await ask(`\nAbout to open ${batch.length} notice(s) on the portal (same request as the 'show' button). Press Enter to go, or Ctrl+C to cancel: `);

    const ins = db.prepare(`INSERT OR REPLACE INTO notice_content (notice_id, view_path, html, text, sha1, flags, fetched_at)
      VALUES (@id, @path, @html, @text, @sha1, @flags, @t)`);
    let n = 0, bad = 0;
    for (const it of batch) {
      if (n++) await pause(5000 + Math.random() * 4000);
      const r = await target.evaluate(async (p) => {
        const res = await fetch(p, { credentials: "same-origin", headers: { "X-Requested-With": "XMLHttpRequest", Accept: "application/json" } });
        const out = { status: res.status };
        if (!res.ok) return out;
        let j;
        try { j = await res.json(); } catch (e) { out.notJson = true; return out; }
        out.flags = { isLoad: j.isLoad, isExpired: j.isExpired, isComplainForNotWork: j.isComplainForNotWork };
        if (typeof j.html !== "string" || j.html.length < 200) { out.empty = true; return out; }
        const doc = new DOMParser().parseFromString(j.html, "text/html");
        out.rawLen = j.html.length;
        out.hadScript = doc.querySelectorAll("script,iframe,object,embed").length;
        out.tables = doc.querySelectorAll("table").length;
        doc.querySelectorAll("script,iframe,object,embed,link,meta,base,form").forEach((e) => e.remove());
        doc.querySelectorAll("*").forEach((e) => {
          Array.from(e.attributes).forEach((a) => {
            if (/^on/i.test(a.name) || (/^(href|src|action)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) e.removeAttribute(a.name);
          });
        });
        out.html = doc.body.innerHTML;
        doc.querySelectorAll("br,p,div,tr,li,h1,h2,h3,h4,h5,h6").forEach((e) => e.appendChild(doc.createTextNode("\n")));
        doc.querySelectorAll("td,th").forEach((e) => e.appendChild(doc.createTextNode("  ")));
        out.text = (doc.body.textContent || "").replace(/[ \t\u00a0]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
        return out;
      }, it.path);

      if (r.status === 401 || r.status === 403 || r.status === 429) throw new Error(`The server answered ${r.status}. Stopping.`);
      if (r.status !== 200) throw new Error(`Unexpected status ${r.status}. Stopping.`);
      if (r.notJson || r.empty || !r.html) {
        bad++;
        console.log(`skipped ${tail(it.id)} (${it.fn}): ${r.notJson ? "not JSON" : "empty content"} flags ${JSON.stringify(r.flags)}`);
        if (bad >= 3) throw new Error("3 bad answers in this run. Stopping.");
        continue;
      }
      const img = await inlineImages(r.html);
      const flags = JSON.stringify({ ...r.flags, fn: it.fn });
      ins.run({ id: it.id, path: it.path, html: img.html, text: r.text, sha1: crypto.createHash("sha1").update(img.html).digest("hex"), flags, t: now() });
      console.log(`stored ${tail(it.id)} (${it.fn}) | html ${img.html.length}B | text ${r.text.length} chars | tables ${r.tables} | images not inlined ${img.failed} | removed scripts/frames ${r.hadScript} | flags ${JSON.stringify(r.flags)}`);
    }
    console.log("\nDone. notice_content now has", db.prepare("SELECT COUNT(*) n FROM notice_content").get().n, "row(s); eligible left:", todo.length - n + bad);
  } catch (e) {
    console.error("\nStopped:", e.message);
    exitCode = 1;
  } finally {
    await browser.close().catch(() => {});
    process.exitCode = exitCode;
  }
})();
