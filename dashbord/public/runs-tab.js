// Runs tab: replaces "activity" and "history". Loaded after panel.js.
(function () {
  const L = window.LABELS, R = L.runs;
  const css = `
#nav button[data-tab="history"]{display:none}
.rr{margin-top:10px;padding-top:10px;border-top:1px solid var(--line)}
.rr-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
.rr-bar{height:6px;border-radius:3px;background:var(--line);overflow:hidden;margin-bottom:12px}
.rr-bar i{display:block;height:100%;background:var(--ok)}
.rr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}
.rr-ph{border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:var(--card)}
.rr-ph>b{display:block;font-size:13px;margin-bottom:6px}
.rr-s{display:flex;align-items:center;gap:8px;padding:4px 0;font-size:13px;flex-wrap:wrap}
.rr-d{width:20px;height:20px;border-radius:50%;display:grid;place-items:center;font-size:11px;font-style:normal;flex:none;border:2px solid var(--line);color:var(--muted)}
.rr-s.done .rr-d{background:var(--ok);border-color:var(--ok);color:#fff}
.rr-s.active .rr-d{border-color:var(--run);background:var(--run-bg)}
.rr-s.bad .rr-d{background:var(--bad);border-color:var(--bad);color:#fff}
.rr-s.pending .rr-l{color:var(--muted)}
.rr-l{flex:1;min-width:110px}
.rr-ev{margin-top:12px}
.rr-ev>summary{cursor:pointer;font-weight:600;padding:8px 0;list-style:none}
.rr-ev>summary::-webkit-details-marker{display:none}
.rr-ev>summary::before{content:"\\25BE";margin-inline-end:6px;color:var(--muted)}
.rr-ev[open]>summary::before{content:"\\25B4"}
.rr-evl{max-height:260px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:6px 10px;background:var(--card);display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));column-gap:20px}
.rr-evl .ev{padding:3px 0;font-size:13px;border-bottom:1px dashed var(--line)}
.rm-scroll{overflow-x:visible}
.rm-track{display:block;width:100%;min-width:0}
.rm-bands{display:flex}
.rm-band{width:auto;min-width:0}
.rm-n{width:auto;flex:1 1 0;min-width:0;padding:0 2px}
.rm-n .lbl{font-size:12px}
.flow-top .btn{display:none}
@media (max-width:1100px){
  .rm-scroll{overflow-x:auto}
  .rm-track{min-width:1972px}
  .flow-top .btn{display:inline-block}
}
`;
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);

  function route(events, run) {
    const items = flowItems(events, run).items;
    if (run.status === "success" && items[SAVE_I].cls === "done") {
      items[REFRESH_I].cls = "done";
      items[REFRESH_I].sub = "";
    }
    const doneN = items.filter(x => x.cls === "done").length;
    const totalN = Math.max(1, items.filter(x => x.cls !== "skip").length);
    const stepRow = (s, i) => {
      const it = items[i]; if (it.cls === "skip") return null;
      const mark = it.cls === "done" ? "\u2713" : it.cls === "bad" ? "!" : it.cls === "active" ? "" : nf(i + 1);
      return h("div", { class: "rr-s " + it.cls },
        h("i", { class: "rr-d" }, mark),
        h("span", { class: "rr-l" }, L.flow.st[s.key]),
        h("span", { class: "small" }, it.ms ? fmtSec(it.ms) : ""),
        it.sub ? h("span", { class: "small" }, it.sub) : null);
    };
    return h("div", { class: "rr" },
      h("div", { class: "rr-top" }, h("strong", {}, R.route),
        h("span", { class: "small" }, L.flow.progress(nf(doneN), nf(totalN)))),
      h("div", { class: "rr-bar" }, h("i", { style: `width:${Math.round(doneN * 100 / totalN)}%` })),
      h("div", { class: "rr-grid" }, PHASES.filter(ph => FLOW.some((s, i) => s.ph === ph && items[i].cls !== "skip")).map(ph =>
        h("div", { class: "rr-ph" }, h("b", {}, L.flow.ph[ph]),
          FLOW.map((s, i) => s.ph === ph ? stepRow(s, i) : null)))));
  }

  function runCard(r, open) {
    const body = h("div", { hidden: true });
    const arrow = h("span", { class: "small grow" }, "\u25BE");
    let done = false;
    async function toggle() {
      body.hidden = !body.hidden;
      arrow.textContent = body.hidden ? "\u25BE" : "\u25B4";
      if (body.hidden || done) return;
      done = true;
      body.replaceChildren(h("div", { class: "muted" }, L.loading));
      try {
        const d = await api(`/api/runs/${r.id}`);
        const acts = d.steps.filter(x => x.kind === "activity");
        const events = acts.map(x => ({ code: x.step, detail: x.detail, ts: x.ts }))
          .sort((a, b) => new Date(a.ts) - new Date(b.ts));
        const run = { id: r.id, status: (d.run && d.run.status) || r.status };
        const err = d.run && (d.run.error || d.run.error_message);
        const SKIP = new Set(["fetch_download", "fetch_page", "form_filling", "captcha_reading", "site_opening", "fetch_counter"]);
        const lastIdx = new Map();
        acts.forEach((x, i) => lastIdx.set(x.step + "|" + (parseP(x.detail).type || ""), i));
        const useful = acts.filter((x, i) => !SKIP.has(x.step) && lastIdx.get(x.step + "|" + (parseP(x.detail).type || "")) === i);
        const evs = useful.map(x => h("div", { class: "ev" },
          h("i", { class: "dot " + ((typeof SEV !== "undefined" && SEV[x.step]) || "") }),
          h("span", { class: "time" }, new Date(x.ts).toLocaleTimeString("fa-IR")),
          h("span", {}, sentence(x.step, x.detail))));
    
        const files = (d.files || []).map(f => h("div", { class: "item" },
          h("strong", {}, fileTitle(f) || L.files.kinds[f.kind] || f.kind),
          h("span", { class: "time" }, fmt(f.created_at)),
          h("button", { class: "btn", onclick: () => openFile(f) }, L.files.view),
          h("a", { class: "btn", href: `/files/${f.id}/download` }, L.files.download)));
        body.replaceChildren(...[
          (run.status === "failed" && err) ? h("div", { class: "err", dir: "auto" }, R.error + err) : null,
          route(events, run),
          h("details", { class: "rr-ev" },
            h("summary", {}, `${R.events} (${nf(evs.length)})`),
            h("div", { class: "rr-evl" }, ...(evs.length ? evs : [h("div", { class: "muted" }, R.noEvents)]))),
          files.length ? h("div", { class: "rr-ev" }, h("strong", {}, R.files), ...files) : null,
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

  async function runsTab(box) {
    state.runsStatus = state.runsStatus || "";
    const F = state;
    box.append(h("h2", {}, R.title));
    const st = [["", L.feed.all], ...["success", "failed", "stopped"].map(k => [k, L.status[k] || k])];
    box.append(h("div", { class: "bar" }, st.map(([k, t]) =>
      h("button", { class: "btn" + (F.runsStatus === k ? " on" : ""),
        onclick: () => { F.runsStatus = k; show("activity"); } }, t))));
    await paged(box, {
      url: (b, l) => `/api/runs?limit=${l}${b ? `&before=${b}` : ""}`,
      row: r => {
        if (F.runsStatus && r.status !== F.runsStatus) return document.createComment("");
        return runCard(r, false);
      },
      empty: L.activity.empty, limit: 40,
    });
  }

  tabs.activity = runsTab;
  tabs.history = runsTab;
})();
