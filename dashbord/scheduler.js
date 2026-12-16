const fs = require("fs"), path = require("path"), net = require("net");
const { spawn } = require("child_process");
const Database = require("better-sqlite3");
const lockout = require("./lockout");

const SKEW_MIN = 32;                       // server clock is behind; set 0 after NTP is fixed
const START = 6 * 60 + 30, END = 13 * 60;
const DAILY_RUNS_MAX = 6;
const DRY = process.argv.includes("--dry");
const FORCE = process.argv.includes("--force");
const DATA = path.join(__dirname, "data");
const STATE = path.join(DATA, "state.json");
const LOCK = path.join(DATA, "scheduler.lock");
const LOGDIR = path.join(__dirname, "logs");
const STEP1 = path.resolve(__dirname, "..", "movadian", "login", "step1.js");
const RETRY_MIN = [[15, 30], [20, 40], [30, 45]];   // minutes, by consecutive failures

const now = new Date(Date.now() + SKEW_MIN * 60000);
const part = (o) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tehran", ...o }).format(now);
const wd = part({ weekday: "short" });
const [d, m, y] = part({ year: "numeric", month: "2-digit", day: "2-digit" }).split("/");
const today = `${y}-${m}-${d}`;
const [hh, mm] = part({ hour: "2-digit", minute: "2-digit", hour12: false }).split(":").map(Number);
const minutes = hh * 60 + mm;
let extra = false;
try { extra = fs.readFileSync(path.join(DATA, "extra-run"), "utf8").trim() === today; } catch {}
const goal = (wd === "Fri" ? 1 : 2) + (extra ? 1 : 0);
const rand = (a, b) => a + Math.random() * (b - a);

function say(run, why) {
  console.log(`[scheduler ${today} ${hh}:${String(mm).padStart(2, "0")}] ${run ? "RUN" : "SKIP"}: ${why}`);
}
function bye(why) { say(false, why); process.exit(0); }

const fresh = () => ({ day: today, nextTry: 0, noticeDone: false, fails: 0, started: 0 });
let state = fresh();
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE, "utf8")) }; } catch {}
if (state.day !== today) state = { ...fresh(), fails: state.fails || 0 };
const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 1));

if (lockout.isDisabled()) bye("DISABLED file exists");
if (!FORCE && (minutes < START || minutes > END)) bye("outside 06:30-13:00");

const db = new Database(path.join(DATA, "runs.db"), { readonly: true });
const rows = db.prepare("select status, started_at, finished_at from runs where started_at >= ? order by id desc").all(new Date(Date.now() - 36 * 3600000).toISOString());
const dayOf = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(new Date(new Date(iso).getTime() + SKEW_MIN * 60000));
const successToday = rows.filter((r) => r.status === "success" && dayOf(r.finished_at) === today).length;
const running = rows.some((r) => r.status === "running" && Date.now() - new Date(r.started_at).getTime() < 30 * 60000);
db.close();

if (!FORCE && successToday >= goal) bye(`already ${successToday}/${goal} successes today`);
const MIN_GAP_H = 3; const lastOk = rows.find((r) => r.status === "success" && dayOf(r.finished_at) === today); if (!FORCE && lastOk && Date.now() - new Date(lastOk.finished_at).getTime() < MIN_GAP_H * 3600000) bye(`min gap ${MIN_GAP_H}h after last success not reached`);
if (running) bye("another run is in progress");
if (state.started >= DAILY_RUNS_MAX) bye(`daily run cap ${DAILY_RUNS_MAX} reached, waiting for tomorrow`);
if (!FORCE && Date.now() < state.nextTry) bye(`retry window not reached (${new Date(state.nextTry).toISOString()})`);

function ocrUp() {
  return new Promise((res) => {
    const s = net.connect({ host: "127.0.0.1", port: 8765, timeout: 2000 });
    s.on("connect", () => { s.destroy(); res(true); });
    s.on("error", () => res(false));
    s.on("timeout", () => { s.destroy(); res(false); });
  });
}

(async () => {
  if (!(await ocrUp())) bye("OCR down (port 8765)");

  // single-instance lock
  let fd;
  try { fd = fs.openSync(LOCK, "wx"); fs.writeSync(fd, String(process.pid)); }
  catch {
    let stale = true;
    try { process.kill(Number(fs.readFileSync(LOCK, "utf8")), 0); stale = false; } catch {}
    if (!stale) bye("lock held by another scheduler");
    fs.unlinkSync(LOCK); fd = fs.openSync(LOCK, "wx"); fs.writeSync(fd, String(process.pid));
  }
  const unlock = () => { try { fs.closeSync(fd); fs.unlinkSync(LOCK); } catch {} };

  const wantNotice = !state.noticeDone;
  say(true, `successes ${successToday}/${goal}, notices ${wantNotice ? "with text" : "list only"}, started today ${state.started}${DRY ? " (dry, nothing started)" : ""}`);
  if (DRY) { unlock(); return; }

  state.started++; save();
  fs.mkdirSync(LOGDIR, { recursive: true });
  const logFile = path.join(LOGDIR, `scheduler-${today}.log`);
  const out = fs.openSync(logFile, "a");
  fs.writeSync(out, `\n===== ${new Date().toISOString()} start =====\n`);

  const env = { ...process.env, MAX_ATTEMPTS: "3", NOTICE_CONTENT: wantNotice ? "on" : "off", NOTICE_MAX: "10" };
  delete env.NOTICE_BACKFILL; delete env.RUN_ID;
  const child = spawn(process.execPath, [STEP1], { cwd: path.dirname(STEP1), env, stdio: ["ignore", out, out] });
  const killer = setTimeout(() => child.kill("SIGTERM"), 40 * 60000);

  child.on("close", (code) => {
    clearTimeout(killer); fs.closeSync(out);
    const log = fs.readFileSync(logFile, "utf8").split("===== ").pop();
    const blocked = /RESP (403|429) /.test(log);

    const db2 = new Database(path.join(DATA, "runs.db"), { readonly: true });
    const last = db2.prepare("select status, error from runs order by id desc limit 1").get();
    db2.close();
    const ok = code === 0 && last && last.status === "success";

    if (blocked) {
      lockout.disable("site returned 403/429");
      state.nextTry = Date.now() + 3600000; save();
      console.log("[scheduler] DISABLED: site returned 403/429"); unlock(); return;
    }
    if (ok) {
      state.fails = 0; state.nextTry = 0;
      if (wantNotice) state.noticeDone = true;
      console.log("[scheduler] success");
    } else {
      state.fails++;
      const [a, b] = RETRY_MIN[Math.min(state.fails, RETRY_MIN.length) - 1];
      const wait = rand(a, b);
      state.nextTry = Date.now() + wait * 60000;
      console.log(`[scheduler] failed (${last ? String(last.error).slice(0, 80) : "no run row"}); retry in ${wait.toFixed(0)} min`);
    }
    save(); unlock();
  });
})();
