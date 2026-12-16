// Loaded after the main script in index.html. Replaces four tabs.
state.period = 7;
const KEY = new Set(["run_started", "login_success", "run_succeeded", "run_failed", "run_stopped", "run_interrupted", "cooldown", "snapshot_saved"]);
const SEV = { run_failed: "bad", login_rejected: "bad", login_success: "ok", otp_done: "ok", otp_skipped: "ok", run_succeeded: "ok", cooldown: "warn", run_stopped: "warn", run_interrupted: "warn" };
const dayKey = d => d.toLocaleDateString("en-CA");
const sel = (opts, cur, pick) => h("select", { class: "sel", onchange: e => pick(e.target.value) },
  opts.map(([k, t]) => h("option", { value: k, selected: String(k) === String(cur) }, t)));
const copyText = async (t, msgEl, okText) => {
  try { await navigator.clipboard.writeText(t); msgEl.textContent = okText; } catch (e) { msgEl.textContent = e.message; }
};

async function fetchRuns(days) {
  const cutoff = days ? Date.now() - days * 864e5 : 0;
  const out = [];
  let before = null;
  for (let i = 0; i < 10; i++) {
    const rows = await api(`/api/runs?limit=100${before ? `&before=${before}` : ""}`);
    if (!rows.length) break;
    out.push(...rows);
    before = rows[rows.length - 1].id;
    if (cutoff && new Date(rows[rows.length - 1].started_at) < cutoff) break;
  }
  return cutoff ? out.filter(r => new Date(r.started_at) >= cutoff) : out;
}

// ---------- overview ----------
function buckets(runs, days) {
  const now = new Date(), out = [];
  const hourKey = d => dayKey(d) + "T" + d.getHours();
  if (days === 1) {
    for (let i = 23; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 36e5);
      out.push({ key: hourKey(d), label: nf(d.getHours()), ok: 0, bad: 0, stop: 0 });
    }
  } else {
    let n = days || 30;
    if (!days && runs.length) n = Math.min(60, Math.max(1, Math.ceil((now - new Date(runs[runs.length - 1].started_at)) / 864e5) + 1));
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 864e5);
      out.push({ key: dayKey(d), label: d.toLocaleDateString("fa-IR", { month: "numeric", day: "numeric" }), ok: 0, bad: 0, stop: 0 });
    }
  }
  const idx = new Map(out.map(b => [b.key, b]));
  for (const r of runs) {
    const d = new Date(r.started_at);
    const b = idx.get(days === 1 ? hourKey(d) : dayKey(d));
    if (!b) continue;
    if (r.status === "success") b.ok++; else if (r.status === "failed") b.bad++; else b.stop++;
  }
  return out;
}

function timeChart(bs) {
  const max = Math.max(1, ...bs.map(b => b.ok + b.bad + b.stop));
  const step = Math.ceil(bs.length / 8);
  return [
    h("div", { class: "chart" }, bs.map(b => h("div", { class: "col", title: `${b.label}: ${nf(b.ok)} / ${nf(b.bad)} / ${nf(b.stop)}` },
      ["ok", "bad", "stop"].map(k => b[k] ? h("div", { class: "seg " + k, style: `height:${b[k] * 100 / max}%` }) : null)))),
    h("div", { class: "axis" }, bs.map((b, i) => h("span", {}, i % step === 0 ? b.label : ""))),
  ];
}

function hbars(items) {
  const max = Math.max(1, ...items.map(i => i[1]));
  return items.map(([lab, n, cls]) => h("div", { class: "hbar" },
    h("span", { class: "lab" }, lab),
    h("div", { class: "track" }, h("div", { class: "fill " + (cls || ""), style: `width:${n * 100 / max}%` })),
    h("span", { class: "num" }, nf(n))));
}

async function overviewTab(box) {
  const D = L.dash, S = L.summary, days = state.period;
  const [s, runs] = await Promise.all([api("/api/summary"), fetchRuns(days)]);
  state.summary = s;
  const okR = runs.filter(r => r.status === "success"), badR = runs.filter(r => r.status === "failed");
  const stopN = runs.length - okR.length - badR.length;
  const avg = (a, f) => a.length ? a.reduce((t, x) => t + f(x), 0) / a.length : null;
  const avgAtt = avg(okR, r => r.attempts);
  const avgDur = avg(okR.filter(r => r.finished_at), r => (new Date(r.finished_at) - new Date(r.started_at)) / 1000);
  const rate = okR.length + badR.length ? Math.round(okR.length * 100 / (okR.length + badR.length)) : null;
  const durText = avgDur == null ? "-" : avgDur < 60 ? `${nf(Math.round(avgDur))} ${L.sec}` : `${nf(Math.round(avgDur / 60))} ${L.min}`;

  const ranges = [[1, 1], [2, 2], [3, 3], [4, 5], [6, 10], [11, 1e9]];
  const att = ranges.map(([lo, hi]) => [
    lo === hi ? nf(lo) : hi > 1e8 ? nf(lo) + "+" : `${nf(lo)}–${nf(hi)}`,
    okR.filter(r => r.attempts >= lo && r.attempts <= hi).length]);

  const bar = h("div", { class: "bar" }, D.periods.map(([k, t]) =>
    h("button", { class: "btn" + (days === k ? " on" : ""), onclick: () => { state.period = k; show("overview"); } }, t)));

  const cards = h("div", { class: "cards" },
    card(S.lastLogin, s.lastSuccess ? fmt(s.lastSuccess.finished_at || s.lastSuccess.started_at) : S.none),
    card(S.lastRun, s.lastRun ? [statusEl(s.lastRun.status), " ", h("span", { class: "small" }, fmt(s.lastRun.started_at))] : L.history.empty),
    card(D.runs, nf(runs.length)),
    card(D.rate, rate == null ? "-" : nf(rate) + "%"),
    card(D.avgAttempts, avgAtt == null ? "-" : nf(Math.round(avgAtt * 10) / 10)),
    card(D.avgDuration, durText),
    card(S.pending, nf(s.pendingRecords)));

  const legend = h("div", { class: "legend" },
    h("span", {}, h("i", { class: "dot ok" }), D.ok), h("span", {}, h("i", { class: "dot bad" }), D.bad), h("span", {}, h("i", { class: "dot warn" }), D.stop));

  const grid = h("div", { class: "grid2" },
    h("div", { class: "card" }, h("h3", {}, D.daily), legend, timeChart(buckets(runs, days))),
    h("div", { class: "card" }, h("h3", {}, D.attemptsDist), runs.length ? hbars(att) : h("div", { class: "muted" }, D.noData)),
    h("div", { class: "card" }, h("h3", {}, D.statusSplit),
      hbars([[D.ok, okR.length, "ok"], [D.bad, badR.length, "bad"], [D.stop, stopN, "warn"]])));

  const fails = badR.slice(0, 5);
  const failBox = h("div", {}, h("h3", {}, D.recentFail),
    fails.length
      ? h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, L.history.cols.map(t => h("th", {}, t)))),
        h("tbody", {}, fails.map(r => h("tr", { class: "click", onclick: () => { state.run = r.id; show(state.role === "admin" ? "tech" : "activity"); } },
          h("td", {}, nf(r.id)), h("td", {}, fmt(r.started_at)), h("td", {}, statusEl(r.status)), h("td", {}, duration(r)), h("td", {}, nf(r.attempts)))))))
      : h("div", { class: "muted" }, D.noFail));

  box.replaceChildren(bar, cards, grid, failBox);
  if (state.role === "admin") {
    api("/api/captchas/stats").then(st => box.append(h("div", { class: "muted" }, L.captchas.stats(st)))).catch(() => {});
  }
}

// ---------- activity ----------
function runCard(r, open) {
  const body = h("div", { class: "tl", hidden: true });
  const arrow = h("span", { class: "small grow" }, "▾");
  let done = false;
  async function toggle() {
    body.hidden = !body.hidden;
    arrow.textContent = body.hidden ? "▾" : "▴";
    if (body.hidden || done) return;
    done = true;
    body.replaceChildren(h("div", { class: "muted" }, L.loading));
    try {
      const d = await api(`/api/runs/${r.id}`);
      const all = d.steps.filter(x => x.kind === "activity");
      const shown = state.feed.key ? all.filter(x => KEY.has(x.step)) : all;
      const evs = shown.map(x => h("div", { class: "ev" },
        h("i", { class: "dot " + (SEV[x.step] || "") }),
        h("span", { class: "time" }, new Date(x.ts).toLocaleTimeString("fa-IR")),
        h("span", {}, sentence(x.step, x.detail))));
      body.replaceChildren(...[
        ...(evs.length ? evs : [h("div", { class: "muted" }, L.activity.empty)]),
        all.length > shown.length ? h("div", { class: "small" }, L.feed.hidden(nf(all.length - shown.length))) : null,
      ].filter(Boolean));
    } catch (e) { body.replaceChildren(h("div", { class: "err" }, L.loadError + e.message)); }
  }
  const head = h("button", { class: "runhead", onclick: toggle },
    statusEl(r.status), h("strong", {}, `${L.activity.run} ${nf(r.id)}`),
    h("span", { class: "small" }, fmt(r.started_at)), h("span", { class: "small" }, duration(r)),
    h("span", { class: "small" }, `${L.feed.attempts}: ${nf(r.attempts)}`), arrow);
  if (open) toggle();
  return h("div", { class: "runcard" }, head, body);
}

async function activityTab(box) {
  const A = L.feed, F = state.feed || (state.feed = { status: "", key: true });
  box.append(h("h2", {}, L.activity.title));
  if (state.run) {
    box.append(h("div", { class: "filter" }, L.activity.filtered(nf(state.run)),
      h("button", { class: "btn", onclick: () => { state.run = null; show("activity"); } }, L.activity.showAll)));
    const d = await api(`/api/runs/${state.run}`);
    box.append(runCard(d.run, true));
    return;
  }
  const chk = h("input", { type: "checkbox", checked: F.key });
  chk.addEventListener("change", () => { F.key = chk.checked; show("activity"); });
  const st = [["", A.all], ...["success", "failed", "stopped"].map(k => [k, L.status[k] || k])];
  box.append(h("div", { class: "bar" },
    st.map(([k, t]) => h("button", { class: "btn" + (F.status === k ? " on" : ""), onclick: () => { F.status = k; show("activity"); } }, t)),
    h("label", { class: "check" }, chk, " ", A.keyOnly)));
  await paged(box, {
    url: (b, l) => `/api/runs?limit=${l}${b ? `&before=${b}` : ""}`,
    row: r => (F.status && r.status !== F.status) ? document.createComment("") : runCard(r, false),
    empty: L.activity.empty, limit: 40,
  });
}

// ---------- captchas ----------
const resCls = a => /^(accept|success|ok)/i.test(a.result) ? "ok" : /^(reject|fail|wrong)/i.test(a.result) ? "bad" : "none";
const finalRes = c => { const r = (c.attempts || []).map(resCls); return r.includes("ok") ? "ok" : r.includes("bad") ? "bad" : "none"; };
const ocrMatch = c => (c.label && (c.ocr_candidates || []).length)
  ? (String(c.ocr_candidates[0]).toLowerCase() === String(c.label).toLowerCase() ? "yes" : "no") : "";

function captchaEl(c) {
  const X = L.cx, el = captchaCard(c);
  const chip = (t, cls) => h("span", { class: "chip " + (cls || "") }, t);
  const m = ocrMatch(c);
  el.append(h("div", { class: "cmeta" },
    chip("#" + c.id),
    c.run_id != null ? chip(`${L.activity.run} ${nf(c.run_id)}`) : null,
    c.created_at ? chip(fmt(c.created_at)) : null,
    (c.ocr_config || c.config) ? chip(`${X.config}: ${c.ocr_config || c.config}`) : null,
    chip(X[finalRes(c)], finalRes(c)),
    m ? chip(m === "yes" ? X.ocrOk : X.ocrBad, m === "yes" ? "ok" : "bad") : null));
  return el;
}

async function captchasTab(box) {
  const C = L.captchas, X = L.cx, F = state.cx || (state.cx = { lab: "", res: "", src: "", ocr: "" });
  const redo = () => show("captchas");
  box.append(h("h2", {}, C.title));
  const stats = h("div", { class: "muted" });
  api("/api/captchas/stats").then(s => { stats.textContent = C.stats(s); }).catch(() => {});
  box.append(stats, h("div", { class: "bar" },
    sel([["", C.filterAll], ["1", C.filterLabeled], ["0", C.filterUnlabeled]], F.lab, v => { F.lab = v; redo(); }),
    sel([["", X.resultAll], ["ok", X.ok], ["bad", X.bad], ["none", X.none]], F.res, v => { F.res = v; redo(); }),
    h("a", { class: "btn", href: "/api/captchas/export.csv" }, X.exportTraining),
    h("a", { class: "btn", href: "/api/captchas/export-all.csv" }, X.exportAll)));
  const grid = h("div", { class: "cgrid" }), note = h("div", { class: "muted" });
  const more = h("button", { class: "btn", hidden: true, onclick: () => load() }, L.showMore);
  box.append(grid, more, note);
  let before = null;
  const pass = c => (!F.res || finalRes(c) === F.res)
    && (!F.src || (F.src === "none" ? !c.label : c.label && c.label_source === F.src))
    && (!F.ocr || ocrMatch(c) === F.ocr);
  async function load() {
    more.disabled = true;
    let added = 0, end = false;
    try {
      for (let i = 0; i < 6 && added < 12 && !end; i++) {
        const rows = await api(`/api/captchas?limit=24${F.lab ? `&labeled=${F.lab}` : ""}${before ? `&before=${before}` : ""}`);
        if (rows.length) before = rows[rows.length - 1].id;
        end = rows.length < 24;
        rows.filter(pass).forEach(c => { grid.append(captchaEl(c)); added++; });
      }
      note.textContent = end ? (grid.children.length ? L.noMore : C.empty) : "";
      more.hidden = end;
    } catch (e) { note.textContent = L.loadError + e.message; }
    more.disabled = false;
  }
  await load();
}

// ---------- technical ----------
async function buildReport(id, d) {
  let log = "", ocr = "";
  try { log = (await api(`/api/runs/${id}/log`)).text || ""; } catch {}
  try { ocr = JSON.stringify(await api("/api/ocr-health")); } catch {}
  return ["RUN REPORT", JSON.stringify(d.run, null, 2), "OCR HEALTH", ocr,
    "STEPS", d.steps.map(s => `${s.ts} ${s.kind || ""} ${s.step} ${s.detail || ""}`).join("\n"),
    "LOG (last 200 lines)", log.split("\n").slice(-200).join("\n")].join("\n\n");
}

async function techTab(box) {
  const T = L.tech, V = L.dev;
  box.append(h("h2", {}, T.title));
  const runs = await api("/api/runs?limit=100");
  if (!runs.length) { box.append(h("div", { class: "muted" }, T.pick)); return; }
  const ids = runs.map(r => r.id);
  if (!state.run) state.run = ids[0];
  const opts = runs.map(r => [r.id, `${nf(r.id)} · ${fmt(r.started_at)} · ${L.status[r.status] || r.status}`]);
  if (!ids.includes(state.run)) { ids.unshift(state.run); opts.unshift([state.run, nf(state.run)]); }
  const i = ids.indexOf(state.run);
  const go = id => { state.run = id; show("tech"); };
  const msg = h("span", { class: "small" });
  const d = await api(`/api/runs/${state.run}`);
  box.append(h("div", { class: "bar" },
    h("button", { class: "btn", disabled: i >= ids.length - 1, onclick: () => go(ids[i + 1]) }, "◂ " + V.older),
    sel(opts, state.run, v => go(Number(v))),
    h("button", { class: "btn", disabled: i <= 0, onclick: () => go(ids[i - 1]) }, V.newer + " ▸"),
    h("button", { class: "btn primary", onclick: async () => copyText(await buildReport(state.run, d), msg, V.copied) }, V.copyReport),
    msg));
  box.append(h("div", { class: "bar" }, ["steps", "log", "raw"].map(k => h("button", {
    class: "btn" + (state.techSub === k ? " on" : ""),
    onclick: () => { state.techSub = k; show("tech"); },
  }, k === "raw" ? V.raw : T.tabs[k]))));

  if (state.techSub === "log") {
    const dl = await api(`/api/runs/${state.run}/log`);
    if (!dl.text) { box.append(h("div", { class: "muted" }, T.noLog)); return; }
    const pre = h("pre", {}, dl.text);
    const q = h("input", { class: "sel", placeholder: V.filterLog });
    q.addEventListener("input", () => {
      const k = q.value.toLowerCase();
      pre.textContent = k ? dl.text.split("\n").filter(x => x.toLowerCase().includes(k)).join("\n") : dl.text;
    });
    box.append(h("div", { class: "bar" }, q), pre);
    return;
  }
  if (state.techSub === "raw") {
    box.append(h("pre", {}, JSON.stringify({ run: d.run, steps: d.steps }, null, 2)));
    return;
  }
  if (d.run.error) box.append(h("div", { class: "err", dir: "auto" }, T.error + d.run.error));
  const counts = {};
  d.steps.forEach(s => { counts[s.step] = (counts[s.step] || 0) + 1; });
  box.append(h("div", { class: "cards" },
    card(V.status, statusEl(d.run.status)), card(V.duration, duration(d.run)),
    card(V.attempts, nf(d.run.attempts)), card(V.steps, nf(d.steps.length))),
    h("div", { class: "bar chips" }, Object.entries(counts).map(([k, n]) => h("span", { class: "chip" }, `${k} × ${n}`))));
  if (!d.steps.length) { box.append(h("div", { class: "muted" }, T.noSteps)); return; }
  const tbody = h("tbody");
  const q = h("input", { class: "sel", placeholder: V.filterSteps, dir: "ltr" });
  function draw() {
    const k = q.value.toLowerCase();
    let prev = null;
    const rows = d.steps.map(s => {
      const t = new Date(s.ts).getTime(), delta = prev == null ? null : (t - prev) / 1000;
      prev = t;
      return { s, delta };
    }).filter(({ s }) => !k || `${s.step} ${s.detail || ""}`.toLowerCase().includes(k));
    tbody.replaceChildren(...rows.map(({ s, delta }) => h("tr", { class: delta > 60 ? "slow" : "" },
      h("td", {}, fmt(s.ts)),
      h("td", { dir: "ltr" }, s.step),
      h("td", { dir: "auto" }, s.detail || ""),
      h("td", {}, delta == null ? "-" : nf(Math.round(delta * 10) / 10)))));
    if (!rows.length) tbody.append(h("tr", {}, h("td", { colspan: 4 }, V.noMatch)));
  }
  q.addEventListener("input", draw);
  draw();
  box.append(h("div", { class: "bar" }, q),
    h("div", { class: "scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, [...T.cols, V.delta].map(t => h("th", {}, t)))), tbody)));
}

tabs.overview = overviewTab;
tabs.activity = activityTab;
tabs.captchas = captchasTab;
tabs.tech = techTab;