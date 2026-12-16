// Notices tab (ابلاغیه‌ها). Loaded after the other tab scripts; registers itself in `tabs`.
(function () {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString("en-US");
  const MONO = new Set(["notice_id", "related_tracking_no", "national_id", "issue_date", "notice_date"]);
  const tone = (s) => (/قانونی/.test(s) ? "wait" : /حضوری|دستی/.test(s) ? "neutral" : "ok");
  const when = (iso) => { try { return new Date(iso).toLocaleString("fa-IR", { timeZone: "Asia/Tehran" }); } catch (e) { return iso; } };

  const ICON_SEARCH = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
  const ICON_DL = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14"/></svg>`;

  const CSS = `
  :host{display:block;width:100%;min-width:0;
    --c-card:var(--card,#fff);--c-line:var(--line,#e3e8ef);--c-muted:var(--muted,#667085);
    --c-text:var(--text,#1d2433);--c-accent:var(--accent,#2563eb);
    --c-soft:color-mix(in srgb,var(--c-text) 5%,var(--c-card));
    --c-zebra:color-mix(in srgb,var(--c-text) 2.5%,var(--c-card));
    --c-hover:color-mix(in srgb,var(--c-accent) 9%,var(--c-card));
    --ok:#138a4b;--wait:#b45f06;--bad:#c0392b;font-size:14px;line-height:1.7}
  *{box-sizing:border-box}
  [hidden]{display:none !important}
  button{font:inherit;color:inherit;cursor:pointer}
  .nt{direction:rtl;color:var(--c-text);display:flex;flex-direction:column;gap:14px;padding:4px 0 24px}
  .sp{flex:1}
  .head{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
  .head h2{margin:0;font-size:18px;font-weight:700}
  .sync{display:flex;align-items:center;gap:6px;color:var(--c-muted);font-size:13px}
  .dot{width:8px;height:8px;border-radius:50%;background:var(--ok)}
  .dot.old{background:var(--wait)}
  .dot.bad{background:var(--bad)}
  .btn{height:38px;padding:0 14px;border:1px solid var(--c-line);border-radius:8px;background:var(--c-card);display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
  .btn:hover{background:var(--c-soft)}
  .btn.primary{background:var(--c-accent);border-color:var(--c-accent);color:#fff}
  .btn:disabled{opacity:.45;cursor:default}
  .err{padding:12px 14px;border-radius:10px;border:1px solid color-mix(in srgb,var(--bad) 40%,var(--c-line));background:color-mix(in srgb,var(--bad) 8%,var(--c-card))}
  .err.warn{border-color:color-mix(in srgb,var(--wait) 40%,var(--c-line));background:color-mix(in srgb,var(--wait) 8%,var(--c-card))}
  .err bdi{direction:ltr;unicode-bidi:isolate}
  .kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
  @media (max-width:800px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
  .kpi{border:1px solid var(--c-line);border-radius:12px;background:var(--c-card);padding:10px 14px;text-align:right}
  button.kpi:hover{background:var(--c-soft)}
  .kpi span{display:block;color:var(--c-muted);font-size:13px}
  .kpi b{display:block;font-size:22px;line-height:1.4}
  .filters{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .field{display:flex;align-items:center;gap:8px;height:38px;padding:0 10px;border:1px solid var(--c-line);border-radius:8px;background:var(--c-card)}
  .field>span{color:var(--c-muted);font-size:13px;white-space:nowrap}
  .field svg{color:var(--c-muted);flex:none}
  .field input,.field select{border:0;outline:0;background:transparent;font:inherit;color:inherit;height:100%;min-width:0}
  .field.grow{flex:1 1 300px}
  .field.grow input{width:100%}
  .field input.d{width:104px;direction:ltr;text-align:left}
  .field select{cursor:pointer;color-scheme:light dark;max-width:260px}
  .field select option{background:var(--c-card);color:var(--c-text)}
  .chips{display:flex;flex-wrap:wrap;gap:8px}
  .chip{border:1px solid var(--c-line);border-radius:999px;background:var(--c-card);padding:2px 12px;display:inline-flex;gap:8px;align-items:center}
  .chip i{font-style:normal;color:var(--c-muted)}
  .chip.on{border-color:var(--c-accent);background:var(--c-hover)}
  .card{border:1px solid var(--c-line);border-radius:12px;background:var(--c-card);overflow:hidden}
  .scroll{overflow:auto;max-height:calc(100vh - 380px);min-height:240px}
  table{border-collapse:collapse;width:100%;min-width:900px}
  th,td{padding:8px 12px;text-align:right;border-bottom:1px solid var(--c-line);white-space:nowrap}
  th{position:sticky;top:0;background:var(--c-soft);cursor:pointer;font-weight:600;font-size:13px;user-select:none;z-index:1}
  th.on{color:var(--c-accent)}
  tbody tr:nth-child(even){background:var(--c-zebra)}
  tbody tr:hover{background:var(--c-hover)}
  tr.new td:first-child{box-shadow:inset -3px 0 0 var(--c-accent)}
  tr.gone{opacity:.6}
  td.mono{font-family:ui-monospace,Consolas,monospace;direction:ltr;text-align:right}
  td.empty{text-align:center;color:var(--c-muted);padding:32px}
  .tag{display:inline-block;padding:0 10px;border-radius:999px;font-size:12.5px;border:1px solid var(--c-line)}
  .tag.ok{color:var(--ok);border-color:color-mix(in srgb,var(--ok) 40%,var(--c-line))}
  .tag.wait{color:var(--wait);border-color:color-mix(in srgb,var(--wait) 40%,var(--c-line))}
  .tag.bad{color:var(--bad);border-color:color-mix(in srgb,var(--bad) 40%,var(--c-line))}
  .tag.newt{color:var(--c-accent);border-color:color-mix(in srgb,var(--c-accent) 40%,var(--c-line))}
  .cp{border:0;background:transparent;padding:0;font:inherit;direction:ltr}
  .cp:hover{color:var(--c-accent)}
  .cp.copied{color:var(--ok)}
  .pager{display:flex;align-items:center;gap:10px;padding:8px 12px;color:var(--c-muted);font-size:13px}
  .busy{opacity:.5}
  `;

  const TEMPLATE = `
  <div class="nt">
    <div class="head">
      <h2>ابلاغیه‌های مالیاتی</h2>
      <div class="sync" id="sync"></div>
      <div class="sp"></div>
      <button class="btn primary" data-a="xlsx">${ICON_DL}<span>دانلود اکسل</span></button>
    </div>
    <div id="warn" hidden></div>
    <div class="kpis" id="kpis"></div>
    <div class="filters">
      <label class="field grow">${ICON_SEARCH}<input data-f="q" placeholder="جستجو: شناسه ابلاغ، نوع برگه، شماره رهگیری، شماره ملی"></label>
      <label class="field"><span>نوع برگه</span><select data-f="type" id="typeSel"><option value="">همه</option></select></label>
      <label class="field"><span>بر اساس</span><select data-f="by"><option value="notice">تاریخ ابلاغ</option><option value="issue">تاریخ صدور</option></select></label>
      <label class="field"><span>از</span><input class="d" data-f="from" placeholder="1405/01/01" inputmode="numeric"></label>
      <label class="field"><span>تا</span><input class="d" data-f="to" placeholder="1405/12/29" inputmode="numeric"></label>
      <label class="field"><span>در سامانه</span><select data-f="row"><option value="active">موجود</option><option value="missing">حذف‌شده</option><option value="all">همه</option></select></label>
      <label class="field"><span>تعداد در صفحه</span><select data-f="size"><option>50</option><option selected>100</option><option>200</option><option>500</option></select></label>
      <button class="btn" data-a="reset" id="reset">پاک‌کردن فیلترها</button>
    </div>
    <div class="chips" id="chips"></div>
    <div id="err" class="err" hidden></div>
    <div class="card"><div class="scroll"><table id="tbl"></table></div><div class="pager" id="pager"></div></div>
  </div>`;

  window.renderNotices = async function (box) {
    const host = document.createElement("div");
    box.replaceChildren(host);
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS} tr.unread td{background:color-mix(in srgb,#f5b301 16%,var(--c-card))} tr.unread td:first-child{box-shadow:inset -4px 0 0 #d92d20} .utag{display:inline-block;background:#d92d20;color:#fff;border-radius:10px;padding:0 8px;margin-inline-end:6px;font-size:11px;font-weight:700;line-height:18px}</style>` + TEMPLATE;
    const $ = (s) => root.querySelector(s);

    const DEF = { q: "", type: "", status: "", by: "notice", from: "", to: "", row: "active", onlyNew: "", sort: "notice_key", dir: "desc", page: 1, size: 100 };
    const S = { ...DEF };
    let META = null, DATA = null, timer = null;

    const qs = (forExport) => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(S)) {
        if (v === "" || v == null) continue;
        if (forExport && (k === "page" || k === "size")) continue;
        p.set(k, v);
      }
      return p.toString();
    };
    const getJson = async (url) => {
      const r = await fetch(url, { credentials: "same-origin" });
      if (!r.ok) throw new Error(r.status + " " + r.statusText);
      return r.json();
    };
    const showErr = (m) => { const e = $("#err"); e.hidden = false; e.innerHTML = `خطا در دریافت اطلاعات: <bdi>${esc(m)}</bdi> <button class="btn" data-a="retry">تلاش دوباره</button>`; };
    const isFiltered = () => ["q", "type", "status", "from", "to", "onlyNew"].some((k) => S[k]) || S.row !== "active" || S.by !== "notice";

    function renderHead() {
      const m = META;
      const old = m.lastSync && Date.now() - new Date(m.lastSync).getTime() > 3 * 864e5;
      const bad = m.last && m.last.status === "error";
      $("#sync").innerHTML = m.lastSync
        ? `<span class="dot ${bad ? "bad" : old ? "old" : ""}"></span><span>آخرین دریافت موفق: ${esc(when(m.lastSync))}</span>`
        : `<span class="dot old"></span><span>هنوز دریافتی انجام نشده است</span>`;
      const w = $("#warn");
      if (bad) { w.hidden = false; w.className = "err warn"; w.innerHTML = `آخرین تلاش برای دریافت ابلاغیه‌ها ناموفق بود: <bdi>${esc(m.last.message || "")}</bdi>`; }
      else w.hidden = true;
      $("#kpis").innerHTML = `
        <div class="kpi"><span>ابلاغیه‌های موجود</span><b>${fmt(m.total)}</b></div>
        <button class="kpi" data-a="kNew"><span>جدید در ${fmt(m.newDays)} روز اخیر</span><b>${fmt(m.newCount)}</b></button>
        <button class="kpi" data-a="kMissing"><span>حذف‌شده از سامانه</span><b>${fmt(m.missing)}</b></button>
        <div class="kpi"><span>آخرین تاریخ ابلاغ</span><b style="direction:ltr">${esc(m.lastNotice || "-")}</b></div>`;
      $("#typeSel").innerHTML = `<option value="">همه</option>` + m.types.map((t) => `<option value="${esc(t.t)}">${esc(t.t)} (${fmt(t.n)})</option>`).join("");
    }

    function syncControls() {
      root.querySelectorAll("[data-f]").forEach((el) => { const v = S[el.dataset.f]; if (v !== undefined) el.value = v; });
      $("#reset").disabled = !isFiltered();
    }

    function renderChips() {
      const total = DATA.statuses.reduce((a, s) => a + s.n, 0);
      $("#chips").innerHTML =
        `<button class="chip ${S.status ? "" : "on"}" data-st=""><b>همه</b><i>${fmt(total)}</i></button>` +
        DATA.statuses.map((s) => `<button class="chip ${S.status === s.s ? "on" : ""}" data-st="${esc(s.s)}"><b>${esc(s.s)}</b><i>${fmt(s.n)}</i></button>`).join("");
    }

    function cell(k, r) {
      const v = r[k] ?? "";
      if (k === "paper_status") return `<td><span class="tag ${tone(v)}">${esc(v)}</span></td>`;
      if (k === "state") return `<td>${v ? `<span class="tag ${r.isNew ? "newt" : "bad"}">${esc(v)}</span>` : ""}</td>`;
      if (k === "notice_id") return `<td class="mono"><button class="cp" data-copy="${esc(v)}" title="کپی">${esc(v)}</button></td>`;
      if (MONO.has(k)) return `<td class="mono">${esc(v)}</td>`;
      return `<td>${esc(v)}</td>`;
    }

    function VL() { return (window.LABELS && window.LABELS.noticeView) || { head: "View", btn: "View", close: "Close" }; }
    function readSeen() { return (window.noticeReads && window.noticeReads.set) || null; }
    function unreadTag(r) {
      if (!SEEN || r.missing_since || SEEN.has(String(r.notice_id))) return "";
      return `<span class="utag">${esc(VL().unread || "NEW")}</span>`;
    }
    function viewCell(r) { return viewCell0(r).replace("<td>", "<td>" + unreadTag(r)); }
    function viewCell0(r) {
      const has = HAS.has(String(r.notice_id));
      return `<td>${has ? `<button class="btn" data-a="view" data-id="${esc(r.notice_id)}">${esc(VL().btn)}</button>` : ""}</td>`;
    }
    function openView(id) {
      const box = document.createElement("div");
      box.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center";
      box.innerHTML = `<div style="background:#fff;width:min(900px,94vw);height:88vh;border-radius:8px;display:flex;flex-direction:column;overflow:hidden"><div style="padding:8px;text-align:left"><button class="btn" data-x="1">${esc(VL().close)}</button></div><iframe sandbox="" style="flex:1;border:0" src="/api/notice-content/${encodeURIComponent(id)}/view"></iframe></div>`;
      box.addEventListener("click", (e) => { if (e.target === box || (e.target.dataset && e.target.dataset.x)) box.remove(); });
      document.body.appendChild(box);
    }

    function renderTable() {
      const cols = META.cols; SEEN = readSeen();
      const head = cols.map((c) => {
        const on = S.sort === c.sort;
        return `<th data-s="${c.sort}" class="${on ? "on" : ""}">${esc(c.title)}${on ? (S.dir === "asc" ? " " : " ") : ""}</th>`;
      }).join("");
      const body = DATA.rows.length
        ? DATA.rows.map((r) => `<tr class="${r.isNew ? "new" : ""}${r.missing_since ? " gone" : ""}${unreadTag(r) ? " unread" : ""}">` + cols.map((c) => cell(c.key, r)).join("") + `<td>${unreadTag(r)}</td>` + viewCell0(r) + "</tr>").join("")
        : `<tr><td class="empty" colspan="${cols.length + 2}">ابلاغیه‌ای با این فیلترها پیدا نشد.</td></tr>`;
      $("#tbl").innerHTML = `<thead><tr>${head}<th>${esc(VL().status || "")}</th><th>${esc(VL().head)}</th></tr></thead><tbody>${body}</tbody>`;
    }

    function renderPager() {
      const { count, page, size } = DATA;
      const from = count ? (page - 1) * size + 1 : 0;
      const to = Math.min(page * size, count);
      $("#pager").innerHTML =
        `<span>${fmt(from)}${fmt(to)} از ${fmt(count)}</span><span class="sp"></span>` +
        `<button class="btn" data-a="prev" ${page <= 1 ? "disabled" : ""}>قبلی</button>` +
        `<button class="btn" data-a="next" ${to >= count ? "disabled" : ""}>بعدی</button>`;
    }

    async function load() {
      $("#tbl").classList.add("busy");
      try {
        try { if (window.noticeReads) await window.noticeReads.load(); } catch (err) {}
        DATA = await getJson("/api/notices/list?" + qs());
        try { HAS = new Set((await getJson("/api/notice-content/ids")).map(String)); } catch (err) { HAS = new Set(); }
        $("#err").hidden = true;
        renderChips(); renderTable(); renderPager();
      } catch (e) { showErr(e.message); }
      $("#tbl").classList.remove("busy");
    }
    let HAS = new Set(); let SEEN = null;
    const refresh = () => { S.page = 1; syncControls(); load(); };

    root.addEventListener("input", (e) => {
      const t = e.target;
      if (t.dataset && t.dataset.f === "q") {
        clearTimeout(timer);
        timer = setTimeout(() => { S.q = t.value.trim(); refresh(); }, 300);
      }
    });
    root.addEventListener("change", (e) => {
      const f = e.target.dataset && e.target.dataset.f;
      if (f && f !== "q") { S[f] = f === "size" ? Number(e.target.value) : e.target.value.trim(); refresh(); }
    });
    root.addEventListener("click", (e) => {
      const cp = e.target.closest("[data-copy]");
      if (cp) {
        try { navigator.clipboard.writeText(cp.dataset.copy); cp.classList.add("copied"); setTimeout(() => cp.classList.remove("copied"), 900); } catch (err) {}
        return;
      }
      const chip = e.target.closest("[data-st]");
      if (chip) { S.status = S.status === chip.dataset.st ? "" : chip.dataset.st; refresh(); return; }
      const th = e.target.closest("th[data-s]");
      if (th) {
        const s = th.dataset.s;
        if (S.sort === s) S.dir = S.dir === "asc" ? "desc" : "asc"; else { S.sort = s; S.dir = "desc"; }
        refresh(); return;
      }
      const b = e.target.closest("[data-a]");
      if (!b) return;
      switch (b.dataset.a) {
        case "prev": S.page--; load(); break;
        case "next": S.page++; load(); break;
        case "retry": start(); break;
        case "view": openView(b.dataset.id); window.dispatchEvent(new CustomEvent("notice-viewed", { detail: b.dataset.id })); renderTable(); break;
        case "xlsx": location.href = "/api/notices/export.xlsx?" + qs(true); break;
        case "kNew": S.onlyNew = S.onlyNew ? "" : "1"; S.row = "active"; refresh(); break;
        case "kMissing": S.row = S.row === "missing" ? "active" : "missing"; S.onlyNew = ""; refresh(); break;
        case "reset": Object.assign(S, DEF, { size: S.size }); refresh(); break;
      }
    });

    async function start() {
      try {
        META = await getJson("/api/notices/meta");
        renderHead(); syncControls();
        await load();
      } catch (e) { showErr(e.message); }
    }
    start();
  };

  // Register the tab (the nav is built after this script has run).
  try {
    if (typeof tabs !== "undefined") tabs.notices = window.renderNotices;
    else console.error("notices-tab: `tabs` is not reachable from this script");
    if (window.LABELS && window.LABELS.tabs) window.LABELS.tabs.notices = "ابلاغیه‌ها";
  } catch (e) { console.error("notices-tab registration failed:", e); }
})();
