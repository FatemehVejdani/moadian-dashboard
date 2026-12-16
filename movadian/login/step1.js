const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { startRun, makeLogger } = require("../../dashbord/runlog");
const { spawnSync } = require("child_process");
const { rememberOldCode, submitOtp } = require("./otp-step");

const IMAGE_PATH = path.resolve(__dirname, "test-check.png");
const SESSION_PATH = path.resolve(__dirname, "session.json"); // same value as a password: keep it private
const ARTIFACT_DIR = path.resolve(__dirname, "..", "..", "dashbord", "artifacts");
const OCR_SERVER = "http://127.0.0.1:8765/predict";
const OCR_SERVER_BASE = "http://127.0.0.1:8765";
const SITE_URL = "https://my.tax.gov.ir/";

// Credentials come only from the environment. Nothing is stored in this file.
const USERNAME = process.env.TAX_USERNAME;
const PASSWORD = process.env.TAX_PASSWORD;

const USERNAME_SELECTOR = "#nationalcode";
const PASSWORD_SELECTOR = "#pass";
const CAPTCHA_IMAGE_SELECTOR = "#img-captcha";
const THIRD_FIELD_SELECTOR = "#CaptchaCode";
const SUBMIT_BUTTON_SELECTOR = "#submit";
const SUBMIT_LABEL_SELECTOR = 'label[for="submit"]';

// Optional: selector of the error message shown after a wrong captcha.
const ERROR_SELECTOR = "";

const MAX_ROUNDS = 20;
const MAX_TOTAL_ATTEMPTS = Number(process.env.MAX_ATTEMPTS || 30);
const SUBMIT_WAIT_MS = 2500;
const COOLDOWN_EVERY = 3;
const COOLDOWN_MS = 3 * 60 * 1000;

let log; // run logger, created in main
let totalAttempts = 0;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function humanPause(minMs, maxMs) {
  await sleep(minMs + Math.random() * (maxMs - minMs));
}

async function gotoPatient(page, url) {
  for (let i = 1; i <= 3; i++) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
      return;
    } catch (err) {
      if (i === 3) throw err;
      log.activity("site_slow", { n: i, max: 3 });
      await humanPause(20000, 40000);
    }
  }
}

async function ensureOcrServerUp() {
  try {
    await fetch(OCR_SERVER_BASE, { signal: AbortSignal.timeout(1500) });
  } catch (err) {
    throw new Error(
      "OCR server is not reachable at " + OCR_SERVER_BASE + ". Start it first:\n" +
        "  python step2-ocr-copy.py serve --configs original,gray_x2\n" +
        "(" + err.message + ")"
    );
  }
}

async function ocrCandidates(imagePath) {
  let res;
  try {
    res = await fetch(`${OCR_SERVER}?image=${encodeURIComponent(imagePath)}`);
  } catch (err) {
    throw new Error("Could not reach the OCR server mid-run (it may have crashed): " + err.message);
  }
  const data = await res.json();
  if (!data.ok || !Array.isArray(data.candidates)) return [];
  return data.candidates.map(t => String(t).trim()).filter(Boolean);
}

// Saves the captcha image to disk and returns its hash and original bytes.
async function saveCaptcha(page) {
  const captchaImage = page.locator(CAPTCHA_IMAGE_SELECTOR);
  await captchaImage.waitFor({ state: "visible" });
  await captchaImage.evaluate(el => el.decode());
  const buffer = await captchaImage.screenshot({ path: IMAGE_PATH });
  console.log("Image saved:", IMAGE_PATH, fs.statSync(IMAGE_PATH).size, "bytes");
  return { hash: crypto.createHash("md5").update(buffer).digest("hex"), buffer };
}

async function fillForm(page, captchaText) {
  log.activity("form_filling");
  const usernameField = page.locator(USERNAME_SELECTOR);
  const passwordField = page.locator(PASSWORD_SELECTOR);
  const captchaField = page.locator(THIRD_FIELD_SELECTOR);

  if ((await usernameField.count()) > 0 && (await passwordField.count()) > 0) {
    await usernameField.fill(USERNAME);
    await passwordField.fill(PASSWORD);
  } else {
    log.step("form", "Login fields not found");
  }

  if ((await captchaField.count()) === 0) {
    throw new Error("Captcha field not found; check THIRD_FIELD_SELECTOR.");
  }
  await captchaField.fill(captchaText);
}

async function clickSubmit(page) {
  const button = page.locator(SUBMIT_BUTTON_SELECTOR);
  const label = page.locator(SUBMIT_LABEL_SELECTOR);

  if ((await button.count()) > 0 && (await button.isVisible())) {
    await button.click();
  } else if ((await label.count()) > 0) {
    await label.click();
  } else {
    throw new Error("Submit button/label not found.");
  }
}

// Submit and decide whether the captcha was accepted. Includes a periodic cooldown.
// NOTE: the accept/reject detection below is still a guess until tested on the real site.
async function submitAndCheck(page, loginUrl) {
  totalAttempts++;

  if (totalAttempts > MAX_TOTAL_ATTEMPTS) {
    throw new Error(
      `Stopping after ${MAX_TOTAL_ATTEMPTS} real login attempts, to avoid the account or IP being locked out.`
    );
  }

  if (totalAttempts > 1 && (totalAttempts - 1) % COOLDOWN_EVERY === 0) {
    log.activity("cooldown", { seconds: Math.round(COOLDOWN_MS / 1000) });
    await sleep(COOLDOWN_MS);
  } else {
    await humanPause(800, 2000);
  }

  log.attempts(totalAttempts);
  log.activity("login_attempt", { n: totalAttempts, max: MAX_TOTAL_ATTEMPTS });
  await clickSubmit(page);
  await page.waitForTimeout(SUBMIT_WAIT_MS);
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});

  if (page.url() !== loginUrl) return true;

  if (ERROR_SELECTOR) {
    const err = page.locator(ERROR_SELECTOR);
    if ((await err.count()) > 0 && (await err.first().isVisible())) return false;
  }

  const stillThere = await page.locator(THIRD_FIELD_SELECTOR).count();
  return stillThere === 0;
}

async function solveLogin(page) {
  const loginUrl = page.url();

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    console.log(`\n========== ROUND ${round}/${MAX_ROUNDS} ==========`);

    let shot = await saveCaptcha(page);
    log.activity("captcha_reading");
    let candidates = await ocrCandidates(IMAGE_PATH);
    let captchaId = log.captcha(shot.buffer, candidates);

    let i = 0;
    while (i < candidates.length) {
      const candidate = candidates[i];
      console.log(`Trying candidate ${i + 1}/${candidates.length}: ${candidate}`);

      await fillForm(page, candidate);

      if (await submitAndCheck(page, loginUrl)) {
        log.captchaResult(captchaId, candidate, true);
        log.activity("login_success", { attempts: totalAttempts });
        return candidate;
      }

      log.captchaResult(captchaId, candidate, false);
      log.activity("login_rejected", { n: totalAttempts });

      const next = await saveCaptcha(page);
      if (next.hash !== shot.hash) {
        shot = next;
        log.activity("captcha_reading");
        candidates = await ocrCandidates(IMAGE_PATH);
        captchaId = log.captcha(shot.buffer, candidates);
        i = 0;
        continue;
      }

      i++;
    }

    log.activity("page_reload");
    log.activity("site_opening");
    await gotoPatient(page, SITE_URL);
    log.activity("site_loaded");
    await humanPause(1000, 2500);
  }

  throw new Error(`Login not accepted after ${MAX_ROUNDS} rounds.`);
}

// Screenshot and text of the tax dashboard, registered for the dashboard UI.
async function saveSnapshot(page) {
  const rel = `run-${log.runId}`;
  const dir = path.join(ARTIFACT_DIR, rel);
  fs.mkdirSync(dir, { recursive: true });

  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

  await page.screenshot({ path: path.join(dir, "tax-dashboard.png"), fullPage: true });
  log.file("screenshot", "tax-dashboard.png", `${rel}/tax-dashboard.png`);

  const text = await page.locator("body").innerText();
  fs.writeFileSync(path.join(dir, "tax-dashboard.txt"), text, "utf8");
  log.file("dump", "tax-dashboard.txt", `${rel}/tax-dashboard.txt`);

  log.activity("snapshot_saved");
}

// ---------- reuse of a saved login (no captcha, no OCR, no real login attempt) ----------
const SESSION_FILES = [path.resolve(__dirname, "..", "extract", "session-extract.json"), SESSION_PATH];
const SESSION_MIN_MINUTES = Number(process.env.SESSION_MIN_MINUTES || 30);

function pickSavedSession() {
  let best = null;
  for (const f of SESSION_FILES) {
    try {
      const st = JSON.parse(fs.readFileSync(f, "utf8"));
      const c = (st.cookies || []).find(x => x.name === "TaxpayerToken");
      if (!c) continue;
      const leftMin = (c.expires * 1000 - Date.now()) / 60000;
      if (leftMin < SESSION_MIN_MINUTES) continue;
      const m = fs.statSync(f).mtimeMs;
      if (!best || m > best.m) best = { file: f, m, leftMin };
    } catch {}
  }
  return best;
}

// Needed only when a real login is going to happen.
async function preflightForLogin() {
  if (!USERNAME || !PASSWORD) {
    throw new Error("Set TAX_USERNAME and TAX_PASSWORD in the environment.");
  }
  await ensureOcrServerUp();
}

function attachDialog(page) {
  page.on("dialog", async d => {
    log.step("dialog", d.message());
    await d.dismiss();
  });
}

async function tryReuse(browser, saved) {
  log.activity("session_check");
  log.step("session", `Trying saved session ${path.basename(saved.file)} (${Math.round(saved.leftMin)} min left)`);
  const context = await browser.newContext({ storageState: saved.file });
  context.setDefaultTimeout(120000);
  context.setDefaultNavigationTimeout(120000);
  const page = await context.newPage();
  attachDialog(page);
  await gotoPatient(page, SITE_URL);
  try {
    await page.waitForURL(/\/Page\/Dashboard/i, { timeout: 30000 });
    return { context, page };
  } catch {
    log.activity("session_expired");
    log.step("session", "Saved session was not accepted (landed on " + new URL(page.url()).pathname + ")");
    await context.close().catch(() => {});
    return null;
  }
}
(async () => {
  let browser;
  const runId = startRun(SITE_URL); // uses RUN_ID from the dashboard, or creates a manual run
  log = makeLogger(runId);

  try {
    // 1) Reuse a saved login if the portal still accepts it.
    const saved = pickSavedSession();
    if (!saved) await preflightForLogin();

    browser = await chromium.launch({ headless: process.env.HEADLESS !== "0", channel: "chrome" });
    let context, page;

    const reused = saved ? await tryReuse(browser, saved) : null;
    if (reused) {
      ({ context, page } = reused);
      log.activity("login_success", { attempts: 0, reused: true });
    } else {
      // 2) Normal login with captcha (unchanged behaviour).
      if (saved) await preflightForLogin();
      context = await browser.newContext();
      context.setDefaultTimeout(120000);
      context.setDefaultNavigationTimeout(120000);
      page = await context.newPage();
      attachDialog(page);
      await gotoPatient(page, SITE_URL);
      const oldOtp = await rememberOldCode();
      await solveLogin(page);
      await submitOtp(page, oldOtp, log);
    }
    log.step("page", `${page.url()} | ${await page.title()}`);

    await saveSnapshot(page);

    // Saved session lets the extraction step reuse this login.
    await context.storageState({ path: SESSION_PATH });
    log.step("session", "Session state saved");

    await browser.close();

    const extractDir = path.resolve(__dirname, "..", "extract");
    const childEnv = { ...process.env, AUTO_RUN: "1", RUN_ID: String(log.runId) };

    // Notices: read-only list; text step follows NOTICE_CONTENT (default dry). A failure here must not fail the run.
    const nt = spawnSync(process.execPath, [path.join(extractDir, "fetch-notices-auto.js")], { stdio: "inherit", cwd: extractDir, env: childEnv, timeout: 25 * 60 * 1000 });
    if (nt.status !== 0) {
      log.step("notices", "fetch-notices-auto.js exit code " + nt.status);
      log.activity("notices_failed");
    }

    const f = spawnSync(process.execPath, [path.join(extractDir, "fetch-all.js")], { stdio: "inherit", cwd: extractDir, env: childEnv });
    if (f.status !== 0) throw new Error("fetch-all.js failed, exit code " + f.status);

    // Copy this run's Excel files into the artifacts folder so the Files tab can list them.
    // Import may delete the raw file later, so a copy is needed. Nothing is downloaded to the user.
    try {
      const summaryFile = path.join(extractDir, "last-fetch.json");
      const items = JSON.parse(fs.readFileSync(summaryFile, "utf8")).filter(e => e.file);
      const relDir = path.join("excel", "run" + log.runId);
      fs.mkdirSync(path.join(ARTIFACT_DIR, relDir), { recursive: true });
      for (const e of items) {
        const src = path.join(extractDir, "raw", e.file);
        if (!fs.existsSync(src)) continue;
        const name = `run${log.runId}-${e.type}-${e.period}.xlsx`;
        fs.copyFileSync(src, path.join(ARTIFACT_DIR, relDir, name));
        log.file("excel", "inv:" + e.type, path.join(relDir, name).replace(/\\/g, "/"));
      }
    } catch (err) {
      console.error("Could not register Excel files:", err.message);
    }

    log.activity("import_start");
    const im = spawnSync(process.execPath, [path.join(extractDir, "import-invoices.js")], { stdio: "inherit", cwd: extractDir, env: childEnv });
    if (im.status !== 0) throw new Error("import-invoices.js failed, exit code " + im.status);
    log.activity("import_done");
    try {
      const dt = spawnSync(process.execPath, [path.join(extractDir, "fetch-details.js")], { stdio: "inherit", cwd: extractDir, env: { ...childEnv, DETAIL_MAX: "40" }, timeout: 40 * 60 * 1000 });
      log.step("details", "fetch-details.js exit code " + dt.status);
    } catch (e) { log.step("details", "fetch-details.js failed: " + e.message); }


    log.success();

  } catch (error) {
    console.error("\nERROR:", error.message);
    process.exitCode = 1;
    log.fail(error.message);
    if (browser && browser.isConnected()) {
      await browser.close();
    }
  }
})();