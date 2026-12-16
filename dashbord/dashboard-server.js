const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { spawn } = require("child_process");
const ExcelJS = require("exceljs");
const store = require("./db");
const captchaStore = require("./captchas");
const { db } = store;

// ---------- config ----------
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1"; // keep local; use an SSH tunnel on a server
const ADMIN_USER = process.env.ADMIN_USER || process.env.DASHBOARD_USER;
const ADMIN_PASS = process.env.ADMIN_PASS || process.env.DASHBOARD_PASS;
const VIEWER_USER = process.env.VIEWER_USER;
const VIEWER_PASS = process.env.VIEWER_PASS;
const LOGIN_DIR =
  process.env.LOGIN_DIR || path.resolve(__dirname, "..", "movadian", "login");
const STEP1 = path.join(LOGIN_DIR, "step1.js");
const OCR_BASE = process.env.OCR_BASE || "http://127.0.0.1:8765";
const SITE_URL = "https://my.tax.gov.ir/";

const LOG_DIR = path.resolve(__dirname, "logs");
const ARTIFACT_DIR = path.resolve(__dirname, "artifacts");
const PUBLIC_DIR = path.resolve(__dirname, "public");
for (const d of [LOG_DIR, ARTIFACT_DIR, PUBLIC_DIR]) fs.mkdirSync(d, { recursive: true });

if (!ADMIN_USER || !ADMIN_PASS) {
  console.error("Set ADMIN_USER and ADMIN_PASS before starting the server.");
  process.exit(1);
}


if (Boolean(VIEWER_USER) !== Boolean(VIEWER_PASS)) {
  console.error("Set both VIEWER_USER and VIEWER_PASS, or neither.");
  process.exit(1);
}
if (VIEWER_USER && VIEWER_USER === ADMIN_USER) {
  console.error("VIEWER_USER must differ from ADMIN_USER.");
  process.exit(1);
}

// ---------- auth (login page + cookie sessions, timing-safe, two roles) ----------
function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function credsMatch(user, pass, wantUser, wantPass) {
  if (!wantUser) return false;
  const okUser = safeEqual(user, wantUser);
  const okPass = safeEqual(pass, wantPass);
  return okUser && okPass;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const sessions = new Map(); // token -> { role, exp }
setInterval(() => {
  const t = Date.now();
  for (const [k, s] of sessions) if (s.exp < t) sessions.delete(k);
}, 10 * 60 * 1000).unref();

function parseCookies(req) {

  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function roleFor(user, pass) {
  if (credsMatch(user, pass, ADMIN_USER, ADMIN_PASS)) return "admin";
  if (credsMatch(user, pass, VIEWER_USER, VIEWER_PASS)) return "viewer";
  return null;
}

// Simple brute-force guard: 5 failures from one address lock it for 1 minute.
const fails = new Map(); // ip -> { n, until }
const isLocked = ip => (fails.get(ip) || { until: 0 }).until > Date.now();
function noteFail(ip) {
  const f = fails.get(ip) || { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= 5) { f.until = Date.now() + 60 * 1000; f.n = 0; }
  fails.set(ip, f);
}

function auth(req, res, next) {
  const token = parseCookies(req).sid;
  const s = token && sessions.get(token);
  if (s && s.exp > Date.now()) { req.role = s.role; return next(); }
  if (req.path.startsWith("/api/") || req.path.startsWith("/files/")) {
    return res.status(401).json({ error: "Authentication required" });
  }
  res.redirect("/login.html");

}

function requireAdmin(req, res, next) {
  if (req.role === "admin") return next();
  res.status(403).json({ error: "Admin access required" });
}

// Viewers never see process ids or raw error text.
function sanitizeRun(run, role) {
  if (role === "admin") return run;
  const { pid, error, ...rest } = run;
  return rest;
}

// ---------- process management ----------
const children = new Map(); // runId -> child process
const stopping = new Set(); // runIds stopped on purpose

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

function killTree(pid) {
  if (process.platform === "win32") {
    // /T also kills Chrome and other child processes
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
  } else {

    try {
      process.kill(-pid, "SIGTERM"); // whole process group (detached spawn)
    } catch {
      try { process.kill(pid, "SIGTERM"); } catch {}
    }
  }
}

// Runs left in "running" by a crashed server or process are closed on startup.
function closeOrphans() {
  const rows = db.prepare("SELECT id, pid FROM runs WHERE status = 'running'").all();
  for (const r of rows) {
    if (!r.pid || !isAlive(r.pid)) {
      store.addStep(r.id, "error", "Run left unfinished (process or server stopped)");
      store.addActivity(r.id, "run_interrupted");
      store.finishRun(r.id, "failed", "interrupted");
    }
  }
}
closeOrphans();

// ---------- helpers ----------
const limitOf = (req, def = 100) => Math.min(Number(req.query.limit) || def, 500);
const beforeOf = req => Number(req.query.before) || null; // cursor: rows with id < before
const one = sql => db.prepare(sql).get().c;

function fileRow(id) {
  return db.prepare("SELECT * FROM files WHERE id = ?").get(Number(id));
}

// Resolves a path stored in the files table; never leaves the artifacts folder.
function artifactPath(rel) {

  const abs = path.resolve(ARTIFACT_DIR, rel);
  if (!abs.startsWith(ARTIFACT_DIR + path.sep) || !fs.existsSync(abs)) return null;
  return abs;
}

function cellText(v) {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    if (v.richText) return v.richText.map(t => t.text).join("");
    if (v.result !== undefined) return cellText(v.result);
    if (v.text !== undefined) return cellText(v.text);
    if (v.error) return String(v.error);
    return JSON.stringify(v);
  }
  return String(v);
}

async function previewExcel(abs) {
  if (fs.statSync(abs).size > 20 * 1024 * 1024) throw new Error("File is too large to preview");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(abs);
  const sheets = [];
  wb.eachSheet(ws => {
    const cols = Math.min(ws.columnCount || 1, 40);
    const rows = [];
    let truncated = false;

    ws.eachRow({ includeEmpty: false }, row => {
      if (rows.length >= 200) { truncated = true; return; }
      rows.push(Array.from({ length: cols }, (_, i) => cellText(row.getCell(i + 1).value)));
    });

    sheets.push({ name: ws.name, rows, truncated });
  });
  return sheets;
}

// ---------- app ----------
const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => { res.set("X-Content-Type-Options", "nosniff"); next(); });
app.use(express.json());

// Public: login page and the assets it needs. Everything below requires a session.
app.get("/login.html", (req, res) => res.sendFile(path.join(PUBLIC_DIR, "login.html")));
app.get("/labels.js", (req, res) => res.sendFile(path.join(PUBLIC_DIR, "labels.js")));
app.use("/fonts", express.static(path.join(PUBLIC_DIR, "fonts")));

app.post("/api/login", (req, res) => {
  if (isLocked(req.ip)) return res.status(429).json({ error: "Too many attempts" });
  const b = req.body || {};
  const role = roleFor(String(b.username || ""), String(b.password || ""));
  if (!role) { noteFail(req.ip); return res.status(401).json({ error: "Invalid credentials" }); }
  fails.delete(req.ip);
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, { role, exp: Date.now() + SESSION_TTL_MS });
  res.set("Set-Cookie", `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`);
  res.json({ ok: true, role });
});

app.post("/api/logout", (req, res) => {
  const token = parseCookies(req).sid;
  if (token) sessions.delete(token);
  res.set("Set-Cookie", "sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");

  res.json({ ok: true });
});

app.use(auth);

app.get("/api/me", (req, res) => res.json({ role: req.role }));

// Overview numbers for accountants
app.get("/api/summary", (req, res) => {
  const count = where =>
    db.prepare(
      `SELECT COUNT(*) AS runs, COALESCE(SUM(status = 'success'), 0) AS ok FROM runs WHERE ${where}`
    ).get();
  res.json({
    lastSuccess: db.prepare(
      "SELECT id, started_at, finished_at FROM runs WHERE status = 'success' ORDER BY id DESC LIMIT 1"
    ).get() || null,
    lastRun: db.prepare(
      "SELECT id, status, started_at, finished_at FROM runs ORDER BY id DESC LIMIT 1"
    ).get() || null,
    today: count("date(started_at, 'localtime') = date('now', 'localtime')"),
    week: count("julianday(started_at) >= julianday('now', '-7 days')"),
    pendingRecords: one("SELECT COUNT(*) AS c FROM extracted_records WHERE exported_to_shaygan = 0"),
    totalRecords: one("SELECT COUNT(*) AS c FROM extracted_records"),
    totals: {
      runs: one("SELECT COUNT(*) AS c FROM runs"),
      files: one("SELECT COUNT(*) AS c FROM files"),
      activity: one("SELECT COUNT(*) AS c FROM run_steps WHERE kind = 'activity'"),
    },
    running: children.size > 0,
    ...(req.role === "admin" ? { captchas: captchaStore.stats() } : {}),
  });

});

// Kept for compatibility with the first page version.
app.get("/api/stats", (req, res) => {
  const byStatus = Object.fromEntries(
    db.prepare("SELECT status, COUNT(*) AS c FROM runs GROUP BY status").all()
      .map(r => [r.status, r.c])
  );
  res.json({
    total: one("SELECT COUNT(*) AS c FROM runs"),
    success: byStatus.success || 0,
    failed: byStatus.failed || 0,
    stopped: byStatus.stopped || 0,
    running: children.size,
    attempts: db.prepare("SELECT COALESCE(SUM(attempts), 0) AS a FROM runs").get().a,
    pendingRecords: one("SELECT COUNT(*) AS c FROM extracted_records WHERE exported_to_shaygan = 0"),
    last: db.prepare("SELECT * FROM runs ORDER BY id DESC LIMIT 1").get() || null,
  });
});

// Login history
app.get("/api/runs", (req, res) => {
  const before = beforeOf(req);
  const rows = db.prepare(`
    SELECT r.*,
      (SELECT COUNT(*) FROM run_steps s WHERE s.run_id = r.id) AS steps,
      (SELECT COUNT(*) FROM extracted_records e WHERE e.run_id = r.id) AS records
    FROM runs r WHERE (? IS NULL OR r.id < ?) ORDER BY r.id DESC LIMIT ?`
  ).all(before, before, limitOf(req, 50));
  res.json(rows.map(r => sanitizeRun(r, req.role)));
});


app.get("/api/runs/:id", (req, res) => {
  const id = Number(req.params.id);
  const run = db.prepare("SELECT * FROM runs WHERE id = ?").get(id);
  if (!run) return res.status(404).json({ error: "Run not found" });
  const admin = req.role === "admin";
  const steps = db.prepare(
    `SELECT * FROM run_steps WHERE run_id = ? ${admin ? "" : "AND kind = 'activity'"} ORDER BY id`
  ).all(id);
  res.json({
    run: sanitizeRun(run, req.role),
    active: children.has(id),
    steps: admin
      ? steps
      : steps.map(({ id, ts, step, detail, kind }) => ({ id, ts, step, detail, kind })),
    records: db.prepare("SELECT * FROM extracted_records WHERE run_id = ? ORDER BY id").all(id),
    files: db.prepare("SELECT id, kind, label, created_at FROM files WHERE run_id = ? ORDER BY id").all(id),
    ...(admin ? { captchas: captchaStore.listCaptchas({ runId: id, limit: 200 }) } : {}),
  });
});

// Activity feed across all runs (events for accountants), newest first
app.get("/api/activity", (req, res) => {
  const before = beforeOf(req);
  res.json(
    db.prepare(`
      SELECT id, run_id, ts, step AS code, detail AS params
      FROM run_steps WHERE kind = 'activity' AND (? IS NULL OR id < ?)
      ORDER BY id DESC LIMIT ?`).all(before, before, limitOf(req))
  );
});

// Extracted records across all runs

app.get("/api/records", (req, res) => {
  const before = beforeOf(req);
  const pending = req.query.pending === "1" ? 1 : 0;
  res.json(
    db.prepare(`
      SELECT id, run_id, field_name, field_value, created_at, exported_to_shaygan, exported_at
      FROM extracted_records
      WHERE (? IS NULL OR id < ?) AND (? = 0 OR exported_to_shaygan = 0)
      ORDER BY id DESC LIMIT ?`).all(before, before, pending, limitOf(req, 200))
  );
});

app.post("/api/records/:id/exported", (req, res) => {
  store.setExported(Number(req.params.id), Boolean(req.body && req.body.value));
  res.json({ ok: true });
});

// ---------- output files: view, preview, and explicit download ----------
// Viewers may only open Excel files (list, preview, view, download).
app.use(["/files/:id", "/api/files/:id"], (req, res, next) => {
  if (req.role === "admin") return next();
  const f = fileRow(req.params.id);
  if (f && f.kind !== "excel") return res.status(403).json({ error: "Excel files only" });
  next();
});

app.get("/api/files", (req, res) => {
  const before = beforeOf(req);
  const kind = req.role !== "admin" ? "excel" : (["excel", "screenshot", "dump"].includes(req.query.kind) ? req.query.kind : null);
  res.json(
    db.prepare(`
      SELECT id, run_id, kind, label, created_at FROM files
      WHERE (? IS NULL OR id < ?) AND (? IS NULL OR kind = ?)
      ORDER BY id DESC LIMIT ?`).all(before, before, kind, kind, limitOf(req, 50))
  );
});

// Content preview for the UI: Excel as table, text dump as text, screenshot as image url
app.get("/api/files/:id/preview", async (req, res) => {
  const f = fileRow(req.params.id);

  if (!f) return res.status(404).json({ error: "File not found" });
  const abs = artifactPath(f.path);
  if (!abs) return res.status(404).json({ error: "File is missing on disk" });
  try {
    if (f.kind === "excel") return res.json({ type: "table", sheets: await previewExcel(abs) });
    if (f.kind === "screenshot") return res.json({ type: "image", url: `/files/${f.id}` });
    const buf = fs.readFileSync(abs);
    const MAX = 200 * 1024;
    res.json({
      type: "text",
      text: buf.subarray(0, MAX).toString("utf8"),
      truncated: buf.length > MAX,
    });
  } catch (e) {
    res.status(500).json({ error: "Could not read file: " + e.message });
  }
});

// Inline view only (images and text). Nothing is ever sent as a download here.
const INLINE_TYPES = new Set([".png", ".jpg", ".jpeg", ".txt"]);
app.get("/files/:id", (req, res) => {
  const f = fileRow(req.params.id);
  if (!f) return res.status(404).send("Not found");
  const abs = artifactPath(f.path);
  if (!abs) return res.status(404).send("Not found");
  if (!INLINE_TYPES.has(path.extname(abs).toLowerCase())) {
    return res.status(415).send("No inline view for this file type. Use preview or download.");
  }
  res.sendFile(abs);
});

// Download happens only when this URL is requested explicitly.

app.get("/files/:id/download", (req, res) => {
  const f = fileRow(req.params.id);
  if (!f) return res.status(404).send("Not found");
  const abs = artifactPath(f.path);
  if (!abs) return res.status(404).send("Not found");
  res.download(abs, path.basename(abs));
});

// ---------- admin only ----------
// Captcha dataset
app.use("/api/inv", require("./invoices-routes"));
app.use("/api/inv-changes", require("./invoice-changes-routes"));
app.use("/api/inv-reads", require("./invoice-reads-routes"));
app.use("/api/notice-content", require("./notice-content-routes"));
app.use("/api/notices", require("./notices-routes"));
app.use("/api/notice-reads", require("./notice-reads-routes"));
app.use("/api/acc", require("./accounting-routes"));
app.get("/api/captchas/stats", requireAdmin, (req, res) => res.json(captchaStore.stats()));

app.get("/api/captchas/export.csv", requireAdmin, (req, res) => {
  res.set("Content-Type", "text/csv; charset=utf-8");
  res.set("Content-Disposition", 'attachment; filename="captcha-training.csv"');
  res.send(captchaStore.labelsCsv());
});

app.get("/api/captchas/export-all.csv", requireAdmin, (req, res) => {
  res.set("Content-Type", "text/csv; charset=utf-8");
  res.set("Content-Disposition", 'attachment; filename="captcha-all.csv"');
  res.send("\uFEFFsep=,\r\n" + captchaStore.allCsv());
});

app.get("/api/captchas", requireAdmin, (req, res) => {
  const q = req.query.labeled;
  res.json(captchaStore.listCaptchas({
    limit: limitOf(req, 60),
    before: beforeOf(req),
    labeled: q === "1" ? true : q === "0" ? false : null,
    runId: Number(req.query.run_id) || null,
  }));
});

app.get("/api/captchas/:id/image", requireAdmin, (req, res) => {
  const abs = captchaStore.imagePath(Number(req.params.id));
  if (!abs) return res.status(404).send("Not found");
  res.set("Cache-Control", "private, max-age=3600");

  res.sendFile(abs);
});

app.post("/api/captchas/:id/label", requireAdmin, (req, res) => {
  const label = String((req.body && req.body.label) || "");
  if (label.length > 32) return res.status(400).json({ error: "Label is too long" });
  if (!captchaStore.setLabel(Number(req.params.id), label)) {
    return res.status(404).json({ error: "Captcha not found" });
  }
  res.json({ ok: true });
});

// Last ~64 KB of the run's console output
app.get("/api/runs/:id/log", requireAdmin, (req, res) => {
  const file = path.join(LOG_DIR, `run-${Number(req.params.id)}.log`);
  if (!fs.existsSync(file)) return res.json({ text: "" });
  const stat = fs.statSync(file);
  const size = Math.min(stat.size, 65536);
  const buf = Buffer.alloc(size);
  const fd = fs.openSync(file, "r");
  fs.readSync(fd, buf, 0, size, stat.size - size);
  fs.closeSync(fd);
  res.json({ text: buf.toString("utf8") });
});

app.get("/api/ocr-health", requireAdmin, async (req, res) => {
  try {
    await fetch(OCR_BASE, { signal: AbortSignal.timeout(1500) });
    res.json({ up: true });
  } catch {
    res.json({ up: false });
  }

});

app.post("/api/runs/start", requireAdmin, (req, res) => {
  if (children.size > 0) {
    return res.status(409).json({ error: "A run is already in progress" });
  }
  if (!fs.existsSync(STEP1)) {
    return res.status(500).json({ error: `step1.js not found: ${STEP1}` });
  }

  const runId = store.createRun(SITE_URL);
  const out = fs.openSync(path.join(LOG_DIR, `run-${runId}.log`), "a");
  const child = spawn(process.execPath, [STEP1], {
    cwd: LOGIN_DIR,
    env: { ...process.env, RUN_ID: String(runId) },
    stdio: ["ignore", out, out],
    detached: process.platform !== "win32",
  });
  fs.closeSync(out);

  store.setPid(runId, child.pid);

  children.set(runId, child);
  store.addActivity(runId, "run_started", { source: "dashboard" });
  store.addStep(runId, "process", `Started process ${child.pid}`);

  child.on("error", err => {
    children.delete(runId);
    store.addStep(runId, "error", "Failed to start process: " + err.message);
    store.addActivity(runId, "run_failed");
    store.finishRun(runId, "failed", err.message);
  });


  child.on("exit", (code, signal) => {
    children.delete(runId);
    const row = db.prepare("SELECT status FROM runs WHERE id = ?").get(runId);
    if (row && row.status === "running") {
      if (stopping.has(runId)) {
        store.addActivity(runId, "run_stopped");
        store.finishRun(runId, "stopped", "Stopped manually");
      } else {
        const msg = `Process exited (code=${code}, signal=${signal}) without recording a result`;
        store.addStep(runId, "error", msg);
        store.addActivity(runId, "run_interrupted");
        store.finishRun(runId, "failed", msg);
      }
    }
    stopping.delete(runId);
  });

  res.json({ ok: true, runId });
});

app.post("/api/runs/:id/stop", requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const child = children.get(id);
  if (!child) return res.status(404).json({ error: "This run is not in progress" });
  stopping.add(id);
  store.addStep(id, "stop", "Manual stop from dashboard");
  killTree(child.pid);
  res.json({ ok: true });
});

// Raw artifacts are admin only; accountants use /files/:id

app.use("/artifacts", requireAdmin, express.static(ARTIFACT_DIR));
app.use(express.static(PUBLIC_DIR));

app.listen(PORT, HOST, () => {
  console.log(`Dashboard: http://${HOST}:${PORT}`);
});