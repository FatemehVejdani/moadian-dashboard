const { getLatestCode, waitForNewCode } = require("./otp");

// Call BEFORE the first submit: remembers the current newest code.
async function rememberOldCode() {
  return await getLatestCode().catch(() => null);
}

// Call AFTER the captcha was accepted (OTP page is open).
async function submitOtp(page, oldCode, log) {
  const say = (c) => { try { if (log) log.activity(c); } catch (e) {} };
  // Detect: OTP page, or straight to the dashboard (no OTP needed)?
  const t0 = Date.now();
  let kind = null;
  while (Date.now() - t0 < 30000) {
    let u = "";
    try { u = new URL(page.url()).pathname; } catch (e) {}
    if (/\/Page\/Dashboard/i.test(u)) { kind = "dashboard"; break; }
    if (await page.locator("#OtpButton").isVisible().catch(() => false)) { kind = "otp"; break; }
    await page.waitForTimeout(500);
  }
  if (kind === "dashboard") { say("otp_skipped"); return; }
  if (!kind) {
    let p2 = "";
    try { p2 = new URL(page.url()).pathname; } catch (e) {}
    throw new Error("After login: neither OTP page nor dashboard (path: " + p2 + ").");
  }
  say("otp_waiting");
  const code = await waitForNewCode(oldCode);
  if (!code) throw new Error("OTP not received in time.");
  say("otp_received");

  const input = page.locator("input:visible");
  if ((await input.count()) !== 1) throw new Error("OTP page: expected exactly one visible input.");

  await input.click();
  await input.pressSequentially(code, { delay: 60 });
  await page.waitForTimeout(800);
  if (process.env.OTP_MANUAL_CLICK === "1") {
    console.log("Code typed. Click the confirm button yourself now.");
  } else {
    await page.locator("#OtpButton").click();
  }
  await page.waitForURL(/\/Page\/Dashboard/, { timeout: 60000 });
  say("otp_done");
}

module.exports = { rememberOldCode, submitOtp };
