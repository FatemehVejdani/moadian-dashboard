const { db } = require("./invoices-db");
const h = db.prepare("select html from notice_content limit 1").get().html;
const m = h.match(/<img[^>]*src="([^"]+)"/i);
if (!m) { console.log("no img"); process.exit(); }
(async () => {
  for (const u of [m[1], m[1].replace(/^http:/, "https:")]) {
    try {
      const r = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(30000) });
      const b = Buffer.from(await r.arrayBuffer());
      console.log(u.slice(0, 5), "-> status", r.status, "| type", r.headers.get("content-type"), "|", b.length, "bytes");
    } catch (e) { console.log(u.slice(0, 5), "-> error", e.cause ? e.cause.code : e.message); }
  }
})();
