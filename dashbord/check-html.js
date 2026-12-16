const { db } = require("./invoices-db");
const r = db.prepare("select html from notice_content limit 1").get();
const h = r.html;
const mask = (s) => s.replace(/\d{6,}/g, (m) => "#" + m.length);
console.log("img tags:", [...h.matchAll(/<img[^>]*>/gi)].map((m) => mask(m[0]).slice(0, 300)));
console.log("tables:", (h.match(/<table/gi) || []).length, "| inline styles:", (h.match(/style="/gi) || []).length, "| width attrs:", (h.match(/\swidth=/gi) || []).length);
console.log("classes:", [...new Set([...h.matchAll(/class="([^"]*)"/g)].map((m) => m[1]))].slice(0, 25));
console.log("table tags:", [...h.matchAll(/<table[^>]*>/gi)].map((m) => mask(m[0]).slice(0, 160)).slice(0, 5));
console.log("structure:", mask(h.replace(/>[^<]+</g, "><").replace(/\s+/g, " ")).slice(0, 700));
