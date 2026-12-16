(function () {
  const EVERY = 60 * 1000;
  const BASE_TITLE = document.title;
  const T = () => (window.LABELS && window.LABELS.noticeNew) || { banner: "new notice(s)", open: "Open" };
  let ids = [];

  // "Read" state lives in the database (one set per role) and is shared with notices-tab.js via window.noticeReads.
  const R = (window.noticeReads = {
    set: null,
    at: 0,
    async load(force) {
      if (!force && R.set && Date.now() - R.at < 30000) return R.set;
      const r = await fetch("/api/notice-reads/ids", { credentials: "same-origin" });
      if (!r.ok) throw new Error(r.status + " " + r.statusText);
      const j = await r.json();
      R.set = new Set((j.read || []).map(String));
      R.at = Date.now();
      return R.set;
    },
    mark(id) {
      id = String(id);
      if (R.set) R.set.add(id);
      fetch("/api/notice-reads", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      }).catch(() => {});
    },
  });

  const onNotices = () => { const b = document.querySelector("#nav button.on"); return !!b && b.dataset.tab === "notices"; };
  const tabBtn = () => document.querySelector('#nav button[data-tab="notices"]');
  const unseenCount = () => (R.set ? ids.filter((i) => !R.set.has(i)).length : 0);

  function ensureBanner() {
    let el = document.getElementById("noticeBanner");
    if (el) return el;
    const nav = document.getElementById("nav");
    if (!nav) return null;
    el = document.createElement("div");
    el.id = "noticeBanner";
    el.style.cssText = "display:none;align-items:center;gap:10px;padding:9px 20px;background:#fff4e5;border-bottom:1px solid #f5c26b;color:#7a4b00;font-weight:600;cursor:pointer";
    el.addEventListener("click", () => { const b = tabBtn(); if (b) b.click(); });
    nav.insertAdjacentElement("afterend", el);
    return el;
  }

  function render() {
    const n = unseenCount();
    const btn = tabBtn();
    if (btn) {
      let s = btn.querySelector(".nbadge");
      if (!s) {
        s = document.createElement("span");
        s.className = "nbadge";
        s.style.cssText = "background:#d92d20;color:#fff;border-radius:10px;padding:0 7px;margin-inline-start:6px;font-size:12px;font-weight:700;line-height:18px;display:none";
        btn.appendChild(s);
      }
      s.textContent = String(n);
      s.style.display = n ? "inline-block" : "none";
    }
    const bn = ensureBanner();
    if (bn) {
      const show = n > 0 && !onNotices();
      bn.style.display = show ? "flex" : "none";
      if (show) bn.textContent = n + " " + T().banner + " \u2014 " + T().open;
    }
    document.title = n ? "(" + n + ") " + BASE_TITLE : BASE_TITLE;
  }

  async function poll() {
    try {
      const r = await fetch("/api/notices/list?size=1000", { credentials: "same-origin" });
      if (!r.ok) return;
      const j = await r.json();
      ids = (j.rows || []).filter((x) => !x.missing_since).map((x) => String(x.notice_id));
      await R.load(true);
      render();
    } catch (e) {}
  }

  // a notice becomes "read" only when its content is opened with the view button
  window.addEventListener("notice-viewed", (e) => {
    const id = String(e.detail || "");
    if (!id) return;
    R.mark(id);
    render();
  });

  setInterval(render, 2000);
  setInterval(poll, EVERY);
  setTimeout(poll, 1500);
  setTimeout(poll, 8000);
  window.addEventListener("run-finished", () => setTimeout(poll, 800));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
})();