// Demo activity events (agent path) + demo captchas. Fake data only.
const { db } = require("./db");
require("./captchas"); // creates the captchas tables
const crypto = require("crypto");
const rnd = (n) => Math.floor(Math.random() * n);
const iso = (m) => new Date(Date.now() - m * 60000).toISOString();
const sha = (x) => crypto.createHash("sha1").update(String(x)).digest("hex");

const T = ["buy", "sell-internal", "sell-export"];
function fullPath(att) {
  const ev = [["site_opening"], ["site_loaded"], ["captcha_reading"], ["form_filling"], ["otp_waiting"], ["otp_received"], ["otp_done"],
    ["login_success", { attempts: att, reused: false }],
    ["notice_open"], ["notice_list", { rows: 24, inserted: 2, updated: 1 }],
    ["notice_content_start", { n: 2 }], ["notice_content_done", { stored: 2, left: 0 }],
    ["fetch_counter"], ["fetch_enter_file"], ["fetch_menu"]];
  for (const ty of T) ev.push(["fetch_page", { type: ty }], ["fetch_download", { type: ty }], ["fetch_downloaded", { type: ty, rows: 20 + rnd(80) }]);
  ev.push(["import_start"], ["import_done"]);
  return ev;
}
const failPath = [["site_opening"], ["site_loaded"], ["captcha_reading"], ["form_filling"]];

const runs = db.prepare("SELECT id, status, attempts, started_at FROM runs ORDER BY id").all();
const ins = db.prepare("INSERT INTO run_steps (run_id, ts, step, detail, kind) VALUES (?,?,?,?,?)");
db.transaction(() => {
  for (const r of runs) {
    const base = new Date(r.started_at).getTime();
    const ev = r.status === "success" ? fullPath(r.attempts) : r.status === "stopped" ? failPath.slice(0, 3) : failPath;
    ev.forEach(([code, p], i) => ins.run(r.id, new Date(base + i * 20000).toISOString(), code, p ? JSON.stringify(p) : null, "activity"));
  }
})();

// ---- captchas (fake paths, no real images) ----
const cap = db.prepare("INSERT INTO captchas (run_id, created_at, sha1, path, ocr_candidates, label, label_source) VALUES (?,?,?,?,?,?,?)");
const att = db.prepare("INSERT INTO captcha_attempts (captcha_id, run_id, ts, candidate, result) VALUES (?,?,?,?,?)");
const ids = runs.map((r) => r.id);
db.transaction(() => {
  for (let i = 0; i < 40; i++) {
    const text = String(1000 + rnd(9000)), wrong = String(1000 + rnd(9000)), labeled = i % 3 !== 0;
    const src = labeled ? (i % 2 ? "login_accepted" : "manual") : null;
    const run = ids[rnd(ids.length)], t = iso(5000 - i * 100);
    const id = cap.run(run, t, sha("demo" + i), "demo/captcha-" + i + ".png", JSON.stringify([text, wrong]), labeled ? text : null, src).lastInsertRowid;
    if (i % 4 === 0) att.run(id, run, t, wrong, "rejected");
    att.run(id, run, t, text, labeled && src === "login_accepted" ? "accepted" : "rejected");
  }
})();
console.log("Demo activity events + 40 captchas inserted.");
