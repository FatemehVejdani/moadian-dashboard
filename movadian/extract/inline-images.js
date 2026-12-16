const crypto = require("crypto");
const { db } = require("../../dashbord/invoices-db");

const ALLOWED_HOST = "accounts.tax.gov.ir";
const MAX_BYTES = 200 * 1024;
const OK_TYPES = /^image\/(png|jpeg|gif)$/i;

(async () => {
  const rows = db.prepare("SELECT notice_id, html FROM notice_content").all();
  const upd = db.prepare("UPDATE notice_content SET html = ?, sha1 = ? WHERE notice_id = ?");
  let changed = 0, skipped = 0, failed = 0;
  for (const r of rows) {
    const srcs = [...new Set([...r.html.matchAll(/<img[^>]*\ssrc="(https?:[^"]+)"/gi)].map((m) => m[1]))];
    if (!srcs.length) { skipped++; continue; }
    let html = r.html, ok = true;
    for (const src of srcs) {
      try {
        const u = new URL(src);
        if (u.hostname !== ALLOWED_HOST) { console.log("skip host:", u.hostname); ok = false; continue; }
        const res = await fetch(src.replace(/^http:/, "https:"), { signal: AbortSignal.timeout(30000) });
        const type = (res.headers.get("content-type") || "").split(";")[0].trim();
        const buf = Buffer.from(await res.arrayBuffer());
        if (!res.ok || !OK_TYPES.test(type) || buf.length > MAX_BYTES) { console.log("rejected:", res.status, type, buf.length); ok = false; continue; }
        html = html.split(src).join("data:" + type + ";base64," + buf.toString("base64"));
      } catch (e) { console.log("error:", e.cause ? e.cause.code : e.message); ok = false; }
    }
    if (html !== r.html) { upd.run(html, crypto.createHash("sha1").update(html).digest("hex"), r.notice_id); changed++; }
    if (!ok) failed++;
  }
  console.log("rows:", rows.length, "| updated:", changed, "| no remote images:", skipped, "| problems:", failed);
})();
