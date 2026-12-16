const http = require("http");
const TOKEN = process.env.OTP_TOKEN || "";
const PORT = Number(process.env.OTP_PORT || 8787);
// matches: "<kaf><dal> <ra><mim><zay> : 123456" (written with unicode escapes)
const CODE_RE = /[\u06A9\u0643]\u062F\s*\u0631\u0645\u0632\s*[:\uFF1A]\s*([0-9\u06F0-\u06F9]+)/;
const toAscii = (s) => s.replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
let latest = { code: null, at: 0 };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (!TOKEN || url.searchParams.get("token") !== TOKEN) { res.writeHead(403); return res.end("forbidden"); }
  if (req.method === "POST" && url.pathname === "/sms") {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 20000) req.destroy(); });
    req.on("end", () => {
      let text = body; try { const p = new URLSearchParams(body); if (p.has("content")) text = p.get("content"); } catch (e) {} const m = CODE_RE.exec(text);
      if (m) latest = { code: toAscii(m[1]), at: Date.now() };
      res.writeHead(200); res.end(m ? "ok" : "no code");
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/latest") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify(latest));
  }
  res.writeHead(404); res.end("not found");
});
server.listen(PORT, "0.0.0.0", () => console.log("OTP server on port " + PORT));
