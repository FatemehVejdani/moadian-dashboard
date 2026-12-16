(function () {
  "use strict";

  const fmt = n => Number(n || 0).toLocaleString("en-US");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = s => String(s ?? "").replace(/ي/g, "ی").replace(/ك/g, "ک");

  const KINDS_ORDER = ["buy", "sell-internal", "sell-export"];
  const KIND_TONE = { "buy": "buy", "sell-internal": "sin", "sell-export": "sex" };
  const KIND_BY_LABEL = { "خرید": "buy", "فروش داخلی": "sin", "فروش صادراتی": "sex" };
  const DEFAULT_COLS = ["kind", "issue_date", "tax_id", "party_name", "party_id", "invoice_type",
    "status", "base_amount", "vat", "total", "doc_real", "doc_0004"];
  const MONO = new Set(["doc_real", "doc_0004", "tax_id", "party_id", "party_eco", "ref_tax_id", "issue_date", "inserted_at"]);
  const COLS_KEY = "inv-cols-v5", SUM_KEY = "inv-sum-open";

  function tone(status) {
    const s = norm(status);
    if (/باطل|(^|\s)رد\s*شده/.test(s)) return "bad";
    if (/انتظار/.test(s)) return "wait";
    if (/تایید|تأیید/.test(s)) return "ok";
    return "neutral";
  }

  const ICON_SEARCH = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
  const ICON_DL = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14"/></svg>`;

  const CSS = `
  .ichg{border:0;border-radius:10px;padding:1px 8px;margin-inline-start:6px;font:inherit;font-size:12px;font-weight:700;cursor:pointer;color:#fff}
  .ichg.new{background:#d92d20}
  .ichg.chg{background:#f79009}
  :host{display:block;width:100%;min-width:0;
    --c-card:var(--card,#fff);--c-line:var(--line,#e3e8ef);--c-muted:var(--muted,#667085);
    --c-text:var(--text,#1d2433);--c-accent:var(--accent,#2563eb);
    --c-soft:color-mix(in srgb,var(--c-text) 5%,var(--c-card));
    --c-zebra:color-mix(in srgb,var(--c-text) 2.5%,var(--c-card));
    --c-hover:color-mix(in srgb,var(--c-accent) 9%,var(--c-card));
    --ok:#138a4b;--wait:#b45f06;--bad:#c0392b;--r:12px;font-size:14px;line-height:1.7}
  *{box-sizing:border-box}
  [hidden]{display:none !important}
  .inv{direction:rtl;color:var(--c-text);display:flex;flex-direction:column;gap:14px;padding:4px 0 24px}
  .sp{flex:1}
  button{font:inherit;color:inherit;cursor:pointer}

  .head{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
  .head h2{margin:0;font-size:18px;font-weight:700}
  .sync{display:flex;align-items:center;gap:6px;color:var(--c-muted);font-size:13px}
  .dot{width:8px;height:8px;border-radius:50%;background:var(--ok)}
  .dot.old{background:var(--wait)}

  .btn{height:38px;padding:0 14px;border:1px solid var(--c-line);border-radius:8px;background:var(--c-card);
    display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
  .btn:hover{background:var(--c-soft)}
  .btn.primary{background:var(--c-accent);border-color:var(--c-accent);color:#fff}
  .btn.primary:hover{filter:brightness(1.08)}
  .btn:disabled{opacity:.45;cursor:default}
  .btn:focus-visible,.field:focus-within,.chip:focus-visible,.kcard:focus-visible{outline:2px solid var(--c-accent);outline-offset:1px}

  .err{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:12px 14px;border-radius:10px;
    border:1px solid color-mix(in srgb,var(--bad) 40%,var(--c-line));background:color-mix(in srgb,var(--bad) 8%,var(--c-card));direction:ltr;text-align:left}

  .filters{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .field{display:flex;align-items:center;gap:8px;height:38px;padding:0 10px;border:1px solid var(--c-line);border-radius:8px;background:var(--c-card)}
  .field>span{color:var(--c-muted);font-size:13px;white-space:nowrap}
  .field svg{color:var(--c-muted);flex:none}
  .field input,.field select{border:0;outline:0;background:transparent;font:inherit;color:inherit;height:100%;min-width:0}
  .field.grow{flex:1 1 320px}
  .field.grow input{width:100%}
  .field input.d{width:104px;direction:ltr;text-align:left}
  .field select{cursor:pointer}
  .field select,.field input{color-scheme:light dark}
  .field select option{background:var(--c-card);color:var(--c-text)}

  .kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
  @media (max-width:1150px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
  @media (max-width:620px){.kpis{grid-template-columns:1fr}}
  .kcard{display:block;width:100%;text-align:right;border:1px solid var(--c-line);border-radius:var(--r);background:var(--c-card);padding:14px 16px}
  button.kcard:hover{background:var(--c-hover)}
  .kcard.on{border-color:var(--c-accent);box-shadow:0 0 0 1px var(--c-accent)}
  .kcard.net{background:var(--c-soft)}
  .kcard .t{display:flex;align-items:center;gap:8px;color:var(--c-muted);font-size:13px}
  .kcard .big{font-size:22px;font-weight:700;margin-top:6px;direction:ltr;text-align:right;font-variant-numeric:tabular-nums;line-height:1.4}
  .kcard .cap{font-size:12px;color:var(--c-muted);margin-bottom:10px}
  .kcard .row{display:flex;justify-content:space-between;gap:10px;font-size:13px;padding:2px 0;color:var(--c-muted)}
  .kcard .row b{color:var(--c-text);font-weight:600;direction:ltr;font-variant-numeric:tabular-nums}
  .kd{width:10px;height:10px;border-radius:3px;display:inline-block}
  .kd.buy{background:#f59e0b}.kd.sin{background:#22a55a}.kd.sex{background:#3b82f6}
  .note{margin-top:10px;padding:8px 12px;border-radius:8px;font-size:13px;color:var(--wait);
    background:color-mix(in srgb,#f59e0b 14%,var(--c-card))}
  .note a{color:var(--c-accent);cursor:pointer;text-decoration:underline;margin-inline-start:8px}

  .gcard{position:relative;display:flex;flex-direction:column;border:1px solid var(--c-line);border-radius:var(--r);
    background:var(--c-card);overflow:hidden;min-height:480px}
  .gcard .bar{height:2px;opacity:0;background:linear-gradient(90deg,transparent,var(--c-accent),transparent);
    background-size:40% 100%;background-repeat:no-repeat;animation:mv 1s linear infinite;position:absolute;top:0;left:0;right:0;z-index:5}
  .gcard.busy .bar{opacity:1}
  @keyframes mv{from{background-position:-40% 0}to{background-position:140% 0}}
  .gtop{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-bottom:1px solid var(--c-line)}
  .grow1{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .cnt{font-weight:700;font-size:15px}
  .chips{display:flex;flex-wrap:wrap;gap:6px}
  .chip{height:32px;padding:0 12px;border:1px solid var(--c-line);border-radius:16px;background:var(--c-card);
    display:inline-flex;align-items:center;gap:8px;font-size:13px}
  .chip:hover{background:var(--c-soft)}
  .chip i{font-style:normal;color:var(--c-muted);font-variant-numeric:tabular-nums}
  .chip .d{width:8px;height:8px;border-radius:50%;background:var(--c-muted)}
  .chip .d.ok{background:var(--ok)}.chip .d.wait{background:var(--wait)}.chip .d.bad{background:var(--bad)}
  .chip.on{background:var(--c-accent);border-color:var(--c-accent);color:#fff}
  .chip.on i{color:#fff;opacity:.85}

  details.cols{position:relative}
  details.cols>summary{list-style:none}
  details.cols>summary::-webkit-details-marker{display:none}
  .pop{position:absolute;inset-inline-end:0;top:calc(100% + 6px);z-index:20;min-width:250px;max-height:380px;overflow:auto;
    background:var(--c-card);border:1px solid var(--c-line);border-radius:10px;padding:8px;box-shadow:0 12px 32px rgba(0,0,0,.18)}
  .pop label{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;cursor:pointer}
  .pop label:hover{background:var(--c-soft)}
  .pop .rs{width:100%;margin-top:6px;justify-content:center}

  .scroller{flex:1 1 auto;min-height:0;overflow:auto;transition:opacity .15s}
  .scroller.busy{opacity:.55;pointer-events:none}
  table{border-collapse:separate;border-spacing:0;width:100%;min-width:max-content}
  th,td{padding:11px 14px;text-align:right;white-space:nowrap;vertical-align:middle;border-bottom:1px solid var(--c-line)}
  th{position:sticky;top:0;z-index:2;background:var(--c-soft);color:var(--c-muted);font-size:13px;font-weight:600;cursor:pointer;user-select:none}
  th:hover,th.sorted{color:var(--c-text)}
  th .ar{font-size:10px;margin-inline-start:4px}
  td{background:var(--c-card);font-size:14.5px}
  tbody tr:nth-child(even) td{background:var(--c-zebra)}
  tbody tr:hover td{background:var(--c-hover)}
  tr.gone td{opacity:.5}
  tr.gone .copy{text-decoration:line-through}
  td.n{direction:ltr;text-align:right;font-variant-numeric:tabular-nums}
  td.n .z{color:var(--c-muted)}
  td.nm{white-space:normal;min-width:200px;max-width:320px}
  .sub{color:var(--c-muted);font-size:12px}
  .mono{font-family:ui-monospace,Consolas,"Courier New",monospace;font-size:12.5px;direction:ltr;unicode-bidi:plaintext}
  td.mono{text-align:right}
  .copy{background:none;border:0;padding:0;cursor:copy}
  .copy:hover{color:var(--c-accent)}
  .ref{color:#6b3fb5;font-weight:600}

  .tag{display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:12px;font-size:12.5px;white-space:nowrap}
  .tag.buy{color:#9a5300;background:color-mix(in srgb,#f59e0b 16%,var(--c-card))}
  .tag.sin{color:#17703a;background:color-mix(in srgb,#22a55a 16%,var(--c-card))}
  .tag.sex{color:#1d4fb8;background:color-mix(in srgb,#3b82f6 16%,var(--c-card))}
  .tag.x{color:var(--bad);background:color-mix(in srgb,var(--bad) 12%,var(--c-card))}
  .tag.w{color:var(--wait);background:color-mix(in srgb,#f59e0b 16%,var(--c-card))}
  .tag.m{color:var(--c-muted);background:var(--c-soft)}
  .pill{display:inline-flex;align-items:center;gap:7px}
  .pill i{width:8px;height:8px;border-radius:50%;background:var(--c-muted)}
  .pill.ok i{background:var(--ok)}.pill.wait i{background:var(--wait)}.pill.bad i{background:var(--bad)}
  .pill+.tag{margin-inline-start:6px}

  .empty{padding:56px 16px;text-align:center;color:var(--c-muted);white-space:normal}
  .empty b{display:block;color:var(--c-text);font-size:16px;margin-bottom:6px}
  .empty .btn{margin-top:12px}

  .gfoot{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border-top:1px solid var(--c-line)}
  .gfoot .info{color:var(--c-muted)}

  .toast{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#1d2433;color:#fff;padding:8px 16px;
    border-radius:8px;font-size:13px;opacity:0;pointer-events:none;transition:opacity .2s;z-index:50}
  .toast.show{opacity:1}
  `;

  window.renderInvoices = async function (box) {
    box.innerHTML = "";
    const host = document.createElement("div");
    host.style.cssText = "display:block;width:100%;min-width:0";
    box.append(host);
    const root = host.attachShadow({ mode: "open" });

    root.innerHTML = `<style>${CSS}</style>
    <div class="inv">
      <div class="head">
        <h2>صورتحساب‌های سامانه مودیان</h2>
        <div class="sync" id="sync"></div>
        <span class="sp"></span>
      </div>

      <div class="err" id="err" hidden><span id="errt"></span><button type="button" class="btn" data-a="retry">تلاش دوباره</button></div>

      <div class="filters">
        <div class="field grow">${ICON_SEARCH}<input type="search" data-f="q" placeholder="جستجو: شماره مالیاتی، نام یا شناسه طرف حساب"></div>
        <label class="field"><span>دوره</span><select data-f="period"></select></label>
        <label class="field"><select data-f="kind"></select></label>
        <label class="field"><span>از</span><input class="d" data-f="from" placeholder="1405/07/01" inputmode="numeric"></label>
        <label class="field"><span>تا</span><input class="d" data-f="to" placeholder="1405/07/30" inputmode="numeric"></label>
        <label class="field"><span>اعتبار</span><select data-f="validity">
          <option value="valid">معتبر</option><option value="excluded">باطل و جایگزین‌شده</option><option value="all">همه</option></select></label>
        <label class="field"><span>در سامانه</span><select data-f="row">
          <option value="active">موجود</option><option value="missing">حذف‌شده</option><option value="all">همه</option></select></label>
        <button type="button" class="btn" data-a="only" id="onlybtn"></button> <button type="button" class="btn" data-a="reset" id="reset">پاک کردن فیلترها</button>
      </div>


      <section class="gcard" id="gcard">
        <div class="bar"></div>
        <div class="gtop">
          <div class="grow1">
            <span class="cnt" id="cnt"></span><span class="sp"></span>
            <details class="cols" id="colsd"><summary class="btn">ستون‌ها</summary><div class="pop" id="pop"></div></details>
            <button type="button" class="btn" data-a="seenAll">${(window.LABELS && window.LABELS.invChanges && window.LABELS.invChanges.all) || "Mark all"}</button> <button type="button" class="btn primary" data-a="xlsx">${ICON_DL} دانلود اکسل</button> <button type="button" class="btn" data-a="xlsxd">${ICON_DL} اکسل با جزئیات</button>
          </div>
          <div class="chips" id="chips"></div>
        </div>
        <div class="scroller" id="scroller"><table><thead id="thead"></thead><tbody id="tbody"></tbody></table></div>
        <div class="gfoot">
          <span class="info" id="info"></span><span class="sp"></span>
          <button type="button" class="btn" data-a="prev" id="prev">قبلی</button>
          <span id="pi"></span>
          <button type="button" class="btn" data-a="next" id="next">بعدی</button>
          <label class="field"><span>تعداد در صفحه</span><select data-f="size">
            <option>50</option><option selected>100</option><option>200</option><option>500</option></select></label>
        </div>
      </section>
    </div>
    <div class="toast" id="toast"></div>`;

    const $ = s => root.querySelector(s);

    // ---------- عرض کامل و ارتفاع مناسب ----------
    const MW = (window.__invMw = window.__invMw || new Map());
    const token = (window.__invTok = (window.__invTok || 0) + 1);
    for (let el = box; el && el !== document.body; el = el.parentElement) {
      if (!MW.has(el) && getComputedStyle(el).maxWidth !== "none") { MW.set(el, el.style.maxWidth); el.style.maxWidth = "none"; }
    }
    const nav = document.getElementById("nav");
    const fit = () => {
      const navH = nav ? nav.getBoundingClientRect().height : 0;
      $("#gcard").style.maxHeight = Math.max(480, Math.round((window.innerHeight - navH - 24) * 1.4)) + "px";
    };
    window.addEventListener("resize", fit);
    fit();
    const guard = setInterval(() => {
      if (host.isConnected) return;
      clearInterval(guard);
      window.removeEventListener("resize", fit);
      if (window.__invTok === token) { MW.forEach((v, e) => { e.style.maxWidth = v; }); MW.clear(); }
    }, 500);

    // ---------- وضعیت ----------
    const S = { q: "", period: "", kind: "", from: "", to: "", validity: "valid", row: "active",
      status: "", sort: "issue_key", dir: "desc", page: 1, size: 100, only: "" };
    let META, rows = [], aggAll = [], count = 0, visible = new Set(), seq = 0, timer, toastT;
    let sumOpen = true;
    try { sumOpen = localStorage.getItem(SUM_KEY) !== "0"; } catch {}

    const isFiltered = () => !!(S.q || S.period || S.kind || S.from || S.to || S.status || S.validity !== "valid" || S.row !== "active" || S.only === "1");
    const validOk = r => S.validity === "all" || (S.validity === "valid" ? r.validity === "valid" : r.validity !== "valid");

    function qs(o = {}) {
      const p = new URLSearchParams();
      for (const k of ["q", "period", "from", "to", "validity", "row"]) if (S[k]) p.set(k, S[k]);
      if (S.kind && !o.noKind) p.set("kind", S.kind);
      if (S.status) p.set("status", S.status);
      if (S.only === "1" && window.InvChanges) p.set("keys", window.InvChanges.keys().join(","));
      p.set("sort", S.sort); p.set("dir", S.dir);
      if (o.size) { p.set("page", 1); p.set("size", o.size); }
      else if (o.paging) { p.set("page", S.page); p.set("size", S.size); }
      if (o.cols) p.set("cols", META.cols.filter(c => visible.has(c.key)).map(c => c.key).join(","));
      return p;
    }
    async function api(url) {
      const r = await fetch(url, { credentials: "same-origin" });
      if (r.status === 401) throw new Error("نشست شما تمام شده است. دوباره وارد شوید.");
      if (!r.ok) throw new Error(`${r.status} ${r.statusText} — ${url.split("?")[0]}`);
      return r.json();
    }
    function toast(t) {
      const el = $("#toast"); el.textContent = t; el.classList.add("show");
      clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), 1400);
    }
    async function copyText(t) {
      try { await navigator.clipboard.writeText(t); }
      catch {
        const ta = document.createElement("textarea"); ta.value = t; document.body.append(ta); ta.select();
        try { document.execCommand("copy"); } catch {} ta.remove();
      }
      toast("شماره کپی شد");
    }
    function showErr(m) { $("#err").hidden = !m; $("#errt").textContent = m || ""; }
    function setBusy(b) { $("#gcard").classList.toggle("busy", b); $("#scroller").classList.toggle("busy", b); }

    // ---------- رندر ----------
    function renderHead() {
      let html = "هنوز همگام‌سازی نشده";
      if (META.lastSync) {
        const old = (Date.now() - new Date(META.lastSync).getTime()) > 24 * 36e5;
        html = `<span class="dot ${old ? "old" : ""}"></span>آخرین همگام‌سازی با سامانه: ` +
          new Date(META.lastSync).toLocaleString("fa-IR", { timeZone: "Asia/Tehran" }) + (old ? " (بیش از ۲۴ ساعت پیش)" : "");
      }
      $("#sync").innerHTML = html;
    }

    function renderKpis() {
      const scope = aggAll.filter(r => validOk(r) && (!S.status || (r.status ?? "") === S.status));
      const by = {}; KINDS_ORDER.forEach(k => { by[k] = { n: 0, base: 0, vat: 0, total: 0 }; });
      let ok = 0, wait = 0, other = 0;
      for (const r of scope) {
        const k = by[r.kind]; if (!k) continue;
        k.n += r.n; k.base += r.base; k.vat += r.vat; k.total += r.total;
        if (r.kind === "buy") { const t = tone(r.status); if (t === "ok") ok += r.vat; else if (t === "wait") wait += r.vat; else other += r.vat; }
      }
      const sellVat = by["sell-internal"].vat + by["sell-export"].vat;
      const net = sellVat - by.buy.vat;
      const kindCard = k => `
        <button type="button" class="kcard ${S.kind === k ? "on" : ""}" data-kind="${k}" aria-pressed="${S.kind === k}">
          <div class="t"><i class="kd ${KIND_TONE[k]}"></i>${esc(META.kinds[k])}</div>
          <div class="big">${fmt(by[k].total)}</div>
          <div class="cap">جمع صورتحساب</div>
          <div class="row"><span>تعداد</span><b>${fmt(by[k].n)}</b></div>
          <div class="row"><span>بهای بدون مالیات</span><b>${fmt(by[k].base)}</b></div>
          <div class="row"><span>مالیات</span><b>${fmt(by[k].vat)}</b></div>
        </button>`;
      $("#kpis").innerHTML = KINDS_ORDER.map(kindCard).join("") + `
        <div class="kcard net">
          <div class="t">مالیات فروش − مالیات خرید</div>
          <div class="big">${fmt(net)}</div>
          <div class="cap">${net >= 0 ? "مالیات فروش بیشتر از خرید است" : "مالیات خرید بیشتر از فروش است"}</div>
          <div class="row"><span>مالیات فروش</span><b>${fmt(sellVat)}</b></div>
          <div class="row"><span>مالیات خرید</span><b>${fmt(by.buy.vat)}</b></div>
          <div class="row"><span>خرید تأییدشده</span><b>${fmt(ok)}</b></div>
          <div class="row"><span>خرید در انتظار واکنش</span><b>${fmt(wait)}</b></div>
        </div>`;

      let c = 0, rp = 0;
      for (const r of aggAll) {
        if (S.kind && r.kind !== S.kind) continue;
        if (S.status && (r.status ?? "") !== S.status) continue;
        if (r.validity === "cancelled") c += r.n; else if (r.validity === "replaced") rp += r.n;
      }
      const note = $("#note");
      if (S.validity === "valid" && (c || rp)) {
        const parts = [c ? `${fmt(c)} باطل‌شده` : "", rp ? `${fmt(rp)} جایگزین‌شده با اصلاحی` : ""].filter(Boolean).join(" و ");
        note.innerHTML = `${parts} در جمع‌ها نیامده‌اند.<a data-a="showExcl">نمایش</a>`;
        note.hidden = false;
      } else note.hidden = true;
    }

    function renderChips() {
      const stat = new Map(); let all = 0, allTotal = 0;
      for (const r of aggAll) {
        if (!validOk(r)) continue;
        if (S.kind && r.kind !== S.kind) continue;
        const k = r.status ?? "";
        const s = stat.get(k) || { n: 0, total: 0 };
        s.n += r.n; s.total += r.total; stat.set(k, s); all += r.n; allTotal += r.total;
      }
      if (S.status && !stat.has(S.status)) stat.set(S.status, { n: 0, total: 0 });
      const chip = (label, st, n, total) =>
        `<button type="button" class="chip ${st === S.status ? "on" : ""}" data-st="${esc(st)}" title="جمع: ${fmt(total)}" aria-pressed="${st === S.status}">
          ${st ? `<span class="d ${tone(st)}"></span>` : ""}<b>${esc(label)}</b><i>${fmt(n)}</i></button>`;
      $("#chips").innerHTML = chip("همه", "", all, allTotal) +
        [...stat.entries()].sort((a, b) => b[1].n - a[1].n).map(([k, s]) => chip(k || "بدون وضعیت", k, s.n, s.total)).join("");
    }

    function chg(r) {
      const IC = window.InvChanges;
      if (!IC || !META) return "";
      const raw = Object.keys(META.kinds).find(k => META.kinds[k] === r.kind) || r.kind;
      const s = IC.status(raw, r.tax_id);
      if (!s) return "";
      const L = (window.LABELS && window.LABELS.invChanges) || { n: "New", c: "Changed", all: "Mark all" };
      const dash = x => (x == null || x === "" ? "-" : x);
      const tip = s.type === "changed" ? s.d.map(x => x[0] + ": " + dash(x[1]) + " \u2190 " + dash(x[2])).join("\n") : "";
      const cls = s.type === "new" ? "new" : "chg";
      return `<button type="button" class="ichg ${cls}" data-a="seen" data-k="${esc(s.key)}" title="${esc(tip)}">${esc(s.type === "new" ? L.n : L.c)}</button>`;
    }

    function cell(c, r) {
      const v = r[c.key];
      switch (c.key) {
        case "kind":
          return `<td><span class="tag ${KIND_BY_LABEL[v] || ""}">${esc(v)}</span></td>`;
        case "tax_id":
          return `<td><button type="button" class="copy mono" data-copy="${esc(v)}" title="کلیک برای کپی">${esc(v)}</button> <a href="/api/inv/detail-page?kind=${encodeURIComponent((META && Object.keys(META.kinds).find(k => META.kinds[k] === r.kind)) || r.kind)}&tax_id=${encodeURIComponent(v)}" target="_blank" rel="noopener" class="tag" style="text-decoration:none;font-size:11px">\u062C\u0632\u0626\u06CC\u0627\u062A</a></td>`;
        case "party_name": {
          const sub = !visible.has("party_id") && r.party_id ? `<div class="sub mono">${esc(r.party_id)}</div>` : "";
          return `<td class="nm">${esc(v)}${sub}</td>`;
        }
        case "status": {
          const extra = r.missing_since ? `<span class="tag m">حذف‌شده از سامانه</span>`
            : r.validity === "replaced" ? `<span class="tag w">جایگزین‌شده</span>` : "";
          return `<td><span class="pill ${tone(v)}"><i></i>${esc(v) || "—"}</span>${extra}${chg(r)}</td>`;
        }
        case "state": {
          const cls = r.missing_since ? "m" : r.validity === "cancelled" ? "x" : r.validity === "replaced" ? "w" : "";
          return `<td>${v ? `<span class="tag ${cls}">${esc(v)}</span>` : ""}</td>`;
        }
        case "invoice_type": {
          const tip = r.ref_tax_id ? ` title="مرجع: ${esc(r.ref_tax_id)}"` : "";
          return `<td${tip} class="${/اصلاح|ابطال/.test(norm(v)) ? "ref" : ""}">${esc(v)}</td>`;
        }
      }
      if (c.num) return `<td class="n">${v == null ? "—" : Number(v) === 0 ? `<span class="z">0</span>` : fmt(v)}</td>`;
      if (MONO.has(c.key)) return `<td class="mono">${esc(v)}</td>`;
      return `<td>${esc(v)}</td>`;
    }

    function renderTable() {
      const cols = META.cols.filter(c => visible.has(c.key));
      $("#thead").innerHTML = "<tr><th style=\"cursor:default\">#</th>" + cols.map(c =>   // <-- تغییر
        `<th data-s="${c.sort}" class="${S.sort === c.sort ? "sorted" : ""}">${esc(c.title)}` +
        `${S.sort === c.sort ? `<span class="ar">${S.dir === "asc" ? "▲" : "▼"}</span>` : ""}</th>`).join("") + "</tr>";
      $("#tbody").innerHTML = rows.length
        ? rows.map((r, i) => `<tr data-t="${esc(r.tax_id)}" data-kd="${esc((META && Object.keys(META.kinds).find(k => META.kinds[k] === r.kind)) || r.kind)}" class="${r.missing_since || r.validity === "cancelled" || r.validity === "replaced" ? "gone" : ""}">` +   // <-- تغییر
            `<td class="n"><span class="xchev">&#9656;</span> ${(S.page - 1) * S.size + i + 1}</td>` +  
            cols.map(c => cell(c, r)).join("") + "</tr>").join("")
        : `<tr><td colspan="${cols.length + 1}" style="padding:0"><div class="empty"><b>موردی پیدا نشد</b>   // <-- تغییر
            فیلترها را تغییر دهید یا پاکشان کنید.<br>${isFiltered() ? `<button type="button" class="btn" data-a="reset">پاک کردن فیلترها</button>` : ""}</div></td></tr>`;
    }

    function renderFoot() {
      const pages = Math.max(1, Math.ceil(count / S.size));
      const from = count ? (S.page - 1) * S.size + 1 : 0;
      const to = Math.min(S.page * S.size, count);
      $("#cnt").textContent = `${fmt(count)} صورتحساب`;
      $("#info").textContent = count ? `نمایش ${fmt(from)} تا ${fmt(to)} از ${fmt(count)}` : "";
      $("#pi").textContent = `صفحه ${fmt(S.page)} از ${fmt(pages)}`;
      $("#prev").disabled = S.page <= 1;
      $("#next").disabled = S.page >= pages;
    }

    function renderPop() {
      $("#pop").innerHTML = META.cols.map(c =>
        `<label><input type="checkbox" data-c="${c.key}" ${visible.has(c.key) ? "checked" : ""}> ${esc(c.title)}</label>`).join("") +
        `<button type="button" class="btn rs" data-a="colsReset">بازگشت به ستون‌های پیش‌فرض</button>`;
    }

    function paintOnly() {
      const b = $("#onlybtn"); if (!b) return;
      const IC = window.InvChanges;
      const n = IC ? IC.count() : 0;
      const L = (window.LABELS && window.LABELS.invChanges && window.LABELS.invChanges.only) || "Changes only";
      b.textContent = L + " (" + n + ")";
      b.classList.toggle("primary", S.only === "1");
    }

    function syncControls() {
      root.querySelectorAll("[data-f]").forEach(el => { el.value = S[el.dataset.f]; });
      $("#reset").disabled = !isFiltered();
    }

    function renderAll() {
      renderHead(); renderChips(); renderTable(); renderFoot(); paintOnly();
      $("#reset").disabled = !isFiltered();
    }

    async function load() {
      const my = ++seq;
      setBusy(true); showErr("");
      try {
        const main = api("/api/inv/list?" + qs({ paging: true }));
        const alt = S.kind ? api("/api/inv/list?" + qs({ noKind: true, size: 10 })) : null;
        const [r, r2] = await Promise.all([main, alt]);
        if (my !== seq) return;
        rows = r.rows; count = r.count; aggAll = (r2 || r).agg;
        renderAll();
      } catch (e) {
        if (my === seq) showErr("خطا در دریافت صورتحساب‌ها: " + e.message);
      } finally {
        if (my === seq) setBusy(false);
      }
    }
    const refresh = () => { S.page = 1; load(); };

    // ---------- شروع ----------
    try { META = await api("/api/inv/meta"); }
    catch (e) { showErr("خطا در دریافت اطلاعات: " + e.message); return; }

    const loadVisible = () => {
      const keys = META.cols.map(c => c.key);
      try {
        const saved = JSON.parse(localStorage.getItem(COLS_KEY) || "null");
        if (Array.isArray(saved)) return new Set(saved.filter(k => keys.includes(k)));
      } catch {}
      return new Set(DEFAULT_COLS.filter(k => keys.includes(k)));
    };
    visible = loadVisible();

    $('[data-f="period"]').innerHTML = `<option value="">همه</option>` +
      META.periods.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
        $('[data-f="kind"]').innerHTML = `<option value="">${$('[data-f="period"]').options[0].text}</option>` +
    KINDS_ORDER.map(k => `<option value="${k}">${esc(META.kinds[k])}</option>`).join("");
    renderPop(); syncControls(); renderHead();

    // ---------- رویدادها ----------
    root.addEventListener("input", e => {
      const t = e.target;
      if (t.dataset && t.dataset.f === "q") {
        clearTimeout(timer);
        timer = setTimeout(() => { S.q = t.value.trim(); $("#reset").disabled = !isFiltered(); refresh(); }, 300);
      }
    });
    root.addEventListener("change", e => {
      const t = e.target;
      if (t.dataset.c) {
        if (t.checked) visible.add(t.dataset.c); else visible.delete(t.dataset.c);
        try { localStorage.setItem(COLS_KEY, JSON.stringify([...visible])); } catch {}
        renderTable(); return;
      }
      const f = t.dataset.f;
      if (f && f !== "q") { S[f] = f === "size" ? Number(t.value) : t.value.trim(); refresh(); }
    });
    root.addEventListener("click", e => {
      if (!e.target.closest("details.cols")) $("#colsd").open = false;

      const cp = e.target.closest("[data-copy]");
      if (cp) { copyText(cp.dataset.copy); return; }

      const kc = e.target.closest("[data-kind]");
      if (kc) { S.kind = S.kind === kc.dataset.kind ? "" : kc.dataset.kind; S.status = ""; refresh(); return; }

      const chip = e.target.closest("[data-st]");
      if (chip) { S.status = chip.dataset.st; refresh(); return; }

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
        case "retry": load(); break;
        case "only": S.only = S.only === "1" ? "" : "1"; refresh(); break;
        case "seen": if (window.InvChanges) window.InvChanges.markRead(b.dataset.k); break;
        case "seenAll": if (window.InvChanges) window.InvChanges.markAll(); break;
        case "xlsx": location.href = (window.MV_PREFIX || "") + "/api/inv/export.xlsx?" + qs({ cols: true }); break;
        case "xlsxd": location.href = (window.MV_PREFIX || "") + "/api/inv/export-detail.xlsx?" + qs({ cols: true }); break;
        case "showExcl": S.validity = "excluded"; syncControls(); refresh(); break;
        case "toggleSum":
          sumOpen = !sumOpen;
          try { localStorage.setItem(SUM_KEY, sumOpen ? "1" : "0"); } catch {}
          renderHead(); break;
        case "colsReset":
          visible = new Set(DEFAULT_COLS.filter(k => META.cols.some(c => c.key === k)));
          try { localStorage.setItem(COLS_KEY, JSON.stringify([...visible])); } catch {}
          renderPop(); renderTable(); break;
        case "reset":
          Object.assign(S, { q: "", period: "", kind: "", from: "", to: "", validity: "valid", row: "active", status: "", only: "" });
          syncControls(); refresh(); break;
      }
    });

    window.addEventListener("inv-changes-updated", () => { try { renderTable(); paintOnly(); } catch (e) {} });
    load();
  };
})();

/* ---- inline invoice details (expandable sub-row) ---- */
(function () {
  var st = document.createElement("style");
  st.textContent = ".xchev{display:inline-block;width:12px;opacity:.5;transition:transform .15s}tr.xopen .xchev{transform:rotate(90deg);opacity:1}#tbody tr[data-t]{cursor:pointer}tr.xd>td{padding:0!important;background:var(--head,transparent)}.xd-box{padding:5px 14px;font-size:12px;display:flex;flex-wrap:wrap;gap:3px 16px;align-items:center;color:var(--muted)}.xd-i{display:flex;gap:6px;white-space:nowrap}.xd-i b{color:var(--text);font-weight:500;max-width:240px;overflow:hidden;text-overflow:ellipsis}.xd-lnk{margin-inline-start:auto;font-size:11.5px;color:var(--accent,inherit);text-decoration:none}.xd-lnk:hover{text-decoration:underline}.xd-m{font-size:12px;color:var(--muted)}.xd-wrap{padding:8px 14px}.xd-scroll{overflow-x:auto}.xd-t{width:100%;border-collapse:collapse;font-size:12px}.xd-t th,.xd-t td{padding:5px 8px;border-bottom:1px solid var(--line,rgba(128,128,128,.25));text-align:start;vertical-align:top}.xd-t th{color:var(--muted);font-weight:500;white-space:nowrap}.xd-t td.n,.xd-t th.n{text-align:end;white-space:nowrap;font-variant-numeric:tabular-nums}.xd-t tfoot td{font-weight:600;border-bottom:0}.xd-foot{display:flex;gap:16px;align-items:center;padding-top:6px}";
  document.head.appendChild(st);

  var cache = {};
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function num(v) { return v == null || v === "" ? "" : Number(v).toLocaleString("en-US"); }

  function render(j, url) {
    var link = '<a class="xd-lnk" href="' + esc(url) + '" target="_blank" rel="noopener">\u062C\u0632\u0626\u06CC\u0627\u062A \u06A9\u0627\u0645\u0644</a>';
    if (!j.details) return '<div class="xd-box"><span class="xd-m">\u062C\u0632\u0626\u06CC\u0627\u062A \u0647\u0646\u0648\u0632 \u062F\u0631\u06CC\u0627\u0641\u062A \u0646\u0634\u062F\u0647</span>' + link + "</div>";
    var cols = [
      ["#", "line_no", 0],
      ["\u06A9\u062F \u06A9\u0627\u0644\u0627", "product_id", 0],
      ["\u0634\u0631\u062D", "description", 0],
      ["\u0648\u0627\u062D\u062F", "unit", 0],
      ["\u062A\u0639\u062F\u0627\u062F", "quantity", 1],
      ["\u0641\u06CC", "fee", 1],
      ["\u0642\u0628\u0644 \u0627\u0632 \u062A\u062E\u0641\u06CC\u0641", "before_discount", 1],
      ["\u062A\u062E\u0641\u06CC\u0641", "discount", 1],
      ["\u0628\u0639\u062F \u0627\u0632 \u062A\u062E\u0641\u06CC\u0641", "after_discount", 1],
      ["\u0646\u0631\u062E \u0645\u0627\u0644\u06CC\u0627\u062A", "vat_rate", 0],
      ["\u0645\u0627\u0644\u06CC\u0627\u062A", "vat_amount", 1],
      ["\u062C\u0645\u0639", "total_amount", 1]
    ];
    var sums = { before_discount: 0, discount: 0, after_discount: 0, vat_amount: 0, total_amount: 0 };
    var h = '<div class="xd-wrap">';
    if (j.items.length) {
      h += '<div class="xd-m">\u0627\u0642\u0644\u0627\u0645 (' + j.items.length + ')</div><div class="xd-scroll"><table class="xd-t"><thead><tr>';
      cols.forEach(function (c) { h += "<th" + (c[2] ? ' class="n"' : "") + ">" + c[0] + "</th>"; });
      h += "</tr></thead><tbody>";
      j.items.forEach(function (x) {
        h += "<tr>";
        cols.forEach(function (c) {
          var v = x[c[1]];
          h += "<td" + (c[2] ? ' class="n"' : "") + ">" + (c[2] ? num(v) : esc(v)) + "</td>";
        });
        h += "</tr>";
        for (var k in sums) sums[k] += Number(x[k]) || 0;
      });
      h += '</tbody><tfoot><tr><td colspan="6">\u062C\u0645\u0639 \u06A9\u0644</td>'
        + '<td class="n">' + num(sums.before_discount) + '</td><td class="n">' + num(sums.discount) + '</td><td class="n">' + num(sums.after_discount) + "</td><td></td>"
        + '<td class="n">' + num(sums.vat_amount) + '</td><td class="n">' + num(sums.total_amount) + "</td></tr></tfoot></table></div>";
    }
    h += '<div class="xd-foot">';
    if (j.payments.length) {
      var ps = j.payments.reduce(function (a, p) { return a + (Number(p.paid_amount) || 0); }, 0);
      h += '<span class="xd-m">\u067E\u0631\u062F\u0627\u062E\u062A: ' + num(ps) + "</span>";
    }
    return h + link + "</div></div>";
  }

  var openSet = {}, seenBody = new WeakSet();
  function keyOf(tr) { return tr.dataset.kd + "|" + tr.dataset.t; }
  function closeRow(tr) {
    var nx = tr.nextElementSibling;
    tr.classList.remove("xopen");
    if (nx && nx.classList.contains("xd")) nx.remove();
  }
  function openRow(tr) {
    var k = tr.dataset.kd, t = tr.dataset.t, key = k + "|" + t;
    openSet[key] = 1;
    tr.classList.add("xopen");
    var rt = tr.getRootNode();
    if (rt !== document && !rt.querySelector("style.xdst")) {
      var src = Array.prototype.find.call(document.head.querySelectorAll("style"), function (x) { return x.textContent.indexOf(".xchev") >= 0; });
      if (src) { var s2 = src.cloneNode(true); s2.className = "xdst"; rt.appendChild(s2); }
    }
    var sub = document.createElement("tr"); sub.className = "xd";
    var td = document.createElement("td"); td.colSpan = tr.children.length;
    sub.appendChild(td); tr.after(sub);
    var q = "?kind=" + encodeURIComponent(k) + "&tax_id=" + encodeURIComponent(t);
    var url = "/api/inv/detail-page" + q;
    if (cache[key]) { td.innerHTML = render(cache[key], url); return; }
    td.innerHTML = '<div class="xd-box"><div class="xd-m">\u062F\u0631 \u062D\u0627\u0644 \u0628\u0627\u0631\u06AF\u0630\u0627\u0631\u06CC...</div></div>';
    fetch("/api/inv/detail" + q, { credentials: "same-origin" })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || r.status); return j; }); })
      .then(function (j) { cache[key] = j; if (sub.isConnected) td.innerHTML = render(j, url); })
      .catch(function (err) { if (sub.isConnected) td.innerHTML = '<div class="xd-box"><div class="xd-m">\u062E\u0637\u0627: ' + esc(err.message) + "</div></div>"; });
  }
  function watch(tb) {
    if (!tb || seenBody.has(tb)) return;
    seenBody.add(tb);
    new MutationObserver(function () {
      var rows = tb.querySelectorAll("tr[data-t]");
      for (var i = 0; i < rows.length; i++) {
        if (openSet[keyOf(rows[i])] && !rows[i].classList.contains("xopen")) openRow(rows[i]);
      }
    }).observe(tb, { childList: true });
  }

  document.addEventListener("click", function (e) {
    var tg = (e.composedPath && e.composedPath()[0]) || e.target;
    var tr = tg.closest && tg.closest("#tbody tr[data-t]");
    if (!tr) return;
    if (tg.closest("button,a,input,select,textarea")) return;
    if (String(window.getSelection && window.getSelection()).length) return;
    watch(tr.parentNode);
    if (tr.classList.contains("xopen")) { delete openSet[keyOf(tr)]; closeRow(tr); return; }
    openRow(tr);
  });
})();
