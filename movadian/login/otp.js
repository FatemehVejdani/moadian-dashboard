const http = require("http");
const HOST = process.env.OTP_HOST || "127.0.0.1";
const PORT = process.env.OTP_PORT || "8787";
const TOKEN = process.env.OTP_TOKEN || "";

function getLatestCode() {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: HOST, port: PORT, path: "/latest?token=" + encodeURIComponent(TOKEN), timeout: 5000 },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => {
          if (res.statusCode !== 200) return reject(new Error("OTP server status " + res.statusCode));
          try { resolve(JSON.parse(body).code || null); } catch (e) { reject(e); }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("OTP server timeout")));
    req.on("error", reject);
  });
}

async function waitForNewCode(oldCode, { timeoutMs = 300000, pollMs = 2000 } = {}) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const c = await getLatestCode().catch(() => null);
    if (c && c !== oldCode) return c;
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return null;
}

module.exports = { getLatestCode, waitForNewCode };

if (require.main === module) {
  getLatestCode().then((c) => console.log("code:", c)).catch((e) => console.error("ERROR:", e.message));
}
