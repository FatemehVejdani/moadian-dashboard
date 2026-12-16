const store = require("./db");
const captchas = require("./captchas");

// If the dashboard started this process, it passes RUN_ID in the environment.
// If step1.js is launched by hand, a new run is created here.
function startRun(site) {
  const envId = Number(process.env.RUN_ID);
  if (envId) {
    store.setPid(envId, process.pid);
    return envId;
  }
  const id = store.createRun(site, process.pid);
  store.addActivity(id, "run_started", { source: "manual" });
  return id;
}

function makeLogger(runId) {
  return {
    runId,
    // Developer detail, visible to admin only.
    step(step, detail = null, artifactPath = null) {
      console.log(`[${step}]${detail ? " " + detail : ""}`);
      store.addStep(runId, step, detail, artifactPath);
    },
    // Event for accountants. The code is translated to text by the dashboard UI.
    activity(code, params = null) {
      console.log(`[activity] ${code}${params ? " " + JSON.stringify(params) : ""}`);
      store.addActivity(runId, code, params);
    },
    attempts(n) {
      store.setAttempts(runId, n);
    },

    record(name, value) {
      store.addRecord(runId, name, value);
    },
    // kind: 'excel' | 'screenshot' | 'dump'; relPath is relative to the artifacts folder
    file(kind, label, relPath) {
      store.addFile(runId, kind, label, relPath);
    },
    // Saves the original captcha image into the dataset. Returns the captcha id.
    captcha(buffer, candidates = null) {
      const { id, isNew } = captchas.saveCaptcha(runId, buffer, candidates);
      store.addStep(
        runId, "captcha",
        `captcha #${id}${isNew ? "" : " (seen before)"} candidates: ${JSON.stringify(candidates || [])}`
      );
      console.log(`[captcha] #${id}${isNew ? " saved" : " already in dataset"}`);
      return id;
    },
    captchaResult(captchaId, candidate, accepted) {
      captchas.recordAttempt(captchaId, runId, candidate, accepted);
    },
    success() {
      store.addActivity(runId, "run_succeeded");
      store.finishRun(runId, "success");
    },
    fail(message) {
      store.addStep(runId, "error", message);
      store.addActivity(runId, "run_failed");
      store.finishRun(runId, "failed", message);
    },
  };
}


module.exports = { startRun, makeLogger };