(function () {
  if (typeof tabs === "undefined" || typeof h !== "function" || typeof api !== "function") return;

  const SELL = "#2e7d6b", BUY = "#3b6fb6";
  const TONE = { bad: "#c0392b", warn: "#d9822b", ok: "#2e7d6b" };
  const SC = { "تایید شده": "#2e7d6b", "تایید سیستمی": "#3a9a8c", "در انتظار واکنش": "#d9822b", "عدم نیاز به واکنش": "#8a94a6", "باطل شده": "#c0392b" };
  const CC = { exec: TONE.bad, demand: TONE.bad, hearing: TONE.bad, assess: TONE.warn, final: BUY, other: "#8a94a6" };
  const DOT = " \u00b7 ", DASH = " \u2014 ", PCT = "\u066a";

  const css = `
.acc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px;margin-top:12px}
.acc-box{border:1px solid var(--line,#d5d9e0);border-radius:12px;padding:12px 14px;min-width:0;overflow:hidden}
.acc-box h3{margin:0 0 10px;font-size:15px}
.acc-wide{grid-column:1/-1}
.acc-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.acc-top .sp{flex:1}
.acc-alerts{display:flex;flex-direction:column;gap:6px;margin-bottom:10px}
.acc-al{padding:8px 12px;border-radius:10px;font-size:13px;border:1px solid transparent}
.acc-al.bad{background:rgba(192,57,43,.12);border-color:rgba(192,57,43,.4)}
.acc-al.warn{background:rgba(217,130,43,.13);border-color:rgba(217,130,43,.4)}
.acc-al.ok{background:rgba(46,125,107,.12);border-color:rgba(46,125,107,.4)}
.acc-bl{display:flex;flex-direction:column;gap:7px}
.acc-row{display:grid;grid-template-columns:minmax(90px,34%) 1fr auto;gap:8px;align-items:center;font-size:13px}
.acc-row .lb{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.acc-tr{height:10px;border-radius:6px;background:rgba(128,128,128,.18);overflow:hidden}
.acc-tr i{display:block;height:100%;border-radius:6px}
.acc-row .tx{font-size:12px;white-space:nowrap;opacity:.85}
.acc-cols{display:flex;align-items:flex-end;gap:3px;height:170px;border-bottom:1px solid var(--line,#d5d9e0);padding-top:6px}
.acc-cg{flex:1;min-width:0;display:flex;align-items:flex-end;justify-content:center;gap:1px;height:100%}
.acc-cg i{flex:1;max-width:14px;border-radius:3px 3px 0 0}
.acc-lbls{display:flex;gap:3px;font-size:10px;opacity:.75;margin-top:3px;overflow:hidden}
.acc-lbls span{flex:1;min-width:0;text-align:center;white-space:nowrap;overflow:hidden}
.acc-leg{display:flex;gap:12px;font-size:12px;margin-bottom:6px;flex-wrap:wrap}
.acc-leg b{display:inline-block;width:10px;height:10px;border-radius:3px;margin-inline-end:4px;vertical-align:middle}
.acc-pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;border:1px solid transparent;white-space:nowrap}
.acc-pill.bad{background:rgba(192,57,43,.15);border-color:rgba(192,57,43,.45)}
.acc-pill.warn{background:rgba(217,130,43,.15);border-color:rgba(217,130,43,.45)}
.acc-pill.ok{background:rgba(46,125,107,.15);border-color:rgba(46,125,107,.45)}
.acc-tbl{width:100%;border-collapse:collapse;font-size:13px}
.acc-tbl th,.acc-tbl td{padding:6px 8px;border-bottom:1px solid var(--line,#d5d9e0);text-align:right}
.acc-sc{overflow-x:auto}
.acc-note{font-size:12px;opacity:.7;margin-top:8px}
.acc-sub{font-size:12px;opacity:.75;margin:10px 0 6px}
`;
  const styleEl = document.createElement("style");
  styleEl.textContent = css;
  document.head.appendChild(styleEl);

  const fa = s => String(s == null ? "" : s).replace(/\d/g, d => String.fromCharCode(0x06f0 + Number(d)));
  const compact = n => {
    n = Number(n || 0);
    const a = Math.abs(n);
    if (a >= 1e9) return nf(Math.round(n / 1e8) / 10) + " میلیارد";
    if (a >= 1e6) return nf(Math.round(n / 1e5) / 10) + " میلیون";
    return nf(n);
  };
  const exact = n => nf(Math.round(Number(n || 0))) + " ریال";
  const periodLabel = p => fa(String(p).slice(0, 4)) + " \u2013 دوره " + fa(Number(String(p).slice(4)));

  function kpi(label, main, sub, tone, title) {
    const c = card(label, [main, sub ? h("div", { style: "font-size:12px;opacity:.75;margin-top:2px" }, sub) : null]);
    if (title) c.title = title;
    if (tone) c.style.borderInlineStart = "4px solid " + TONE[tone];
    return c;
  }

  function barList(rows, empty) {
    if (!rows.length) return h("div", { class: "acc-note" }, empty || "داده‌ای موجود نیست");
    const max = Math.max(1, ...rows.map(r => r.value));
    return h("div", { class: "acc-bl" }, rows.map(r =>
      h("div", { class: "acc-row", title: r.title || "" },
        h("div", { class: "lb" }, r.label),
        h("div", { class: "acc-tr" }, h("i", { style: `width:${Math.max(2, Math.round(r.value * 100 / max))}%;background:${r.color || BUY}` })),
        h("div", { class: "tx" }, r.text))));
  }

  function colChart(groups, series, maxLabels) {
    if (!groups.length) return h("div", { class: "acc-note" }, "داده‌ای موجود نیست");
    const max = Math.max(1, ...groups.flatMap(g => g.vals));
    const step = Math.ceil(groups.length / (maxLabels || 12)) || 1;
    const H = 180, AX = 84;
    const tip = h("div", { style: "position:fixed;display:none;z-index:50;pointer-events:none;direction:rtl;text-align:right;background:#1f2937;color:#fff;padding:8px 12px;border-radius:8px;font-size:12px;line-height:1.9;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.35)" });
    const wrap = h("div", { style: "position:relative;direction:ltr" });
    const legend = h("div", { style: "display:flex;gap:16px;margin-bottom:8px;font-size:12px;direction:rtl" },
      series.map(s => h("span", { style: "display:inline-flex;align-items:center;gap:5px" },
        h("b", { style: `display:inline-block;width:10px;height:10px;border-radius:2px;background:${s.color}` }), s.name)));
    const axis = h("div", { style: `position:relative;width:${AX}px;height:${H}px;flex:none` },
      [0, 1, 2, 3, 4].map(k => h("div", { style: `position:absolute;right:8px;bottom:${k * 25}%;transform:translateY(50%);font-size:10px;opacity:.75;white-space:nowrap;direction:rtl` }, k ? compact(max * k / 4) : "0")));
    const grid = [0, 1, 2, 3, 4].map(k => h("div", { style: `position:absolute;left:0;right:0;bottom:${k * 25}%;border-top:1px dashed rgba(128,128,128,.35);pointer-events:none` }));
    const moveTip = e => {
      const w = tip.offsetWidth, hh = tip.offsetHeight;
      let left = e.clientX + 14, top = e.clientY + 14;
      if (left + w > window.innerWidth - 8) left = e.clientX - w - 14;
      if (top + hh > window.innerHeight - 8) top = e.clientY - hh - 14;
      tip.style.left = Math.max(8, left) + "px";
      tip.style.top = Math.max(8, top) + "px";
    };
    const cols = groups.map(g => {
      const bars = g.vals.map((v, i) => h("i", { style: `display:block;flex:1;max-width:14px;height:${v ? Math.max(1.5, v * 100 / max) : 0}%;background:${series[i].color};border-radius:2px 2px 0 0` }));
      const col = h("div", { style: "flex:1;min-width:0;height:100%;display:flex;align-items:flex-end;justify-content:center;gap:2px;cursor:pointer" }, bars);
      col.addEventListener("mouseenter", e => {
        const parts = (g.title || g.label).split("\n");
        tip.replaceChildren(
          h("div", { style: "font-weight:700;margin-bottom:2px" }, parts[0]),
          ...parts.slice(1).map((t, i) => h("div", { style: "display:flex;align-items:center;gap:6px" },
            h("b", { style: `display:inline-block;width:9px;height:9px;border-radius:2px;background:${series[i] ? series[i].color : "#999"}` }), t)));
        tip.style.display = "block";
        col.style.background = "rgba(128,128,128,.16)";
        moveTip(e);
      });
      col.addEventListener("mousemove", moveTip);
      col.addEventListener("mouseleave", () => { col.style.background = ""; tip.style.display = "none"; });      return col;
    });
    const plot = h("div", { style: `position:relative;flex:1;height:${H}px;border-bottom:1px solid rgba(128,128,128,.5);border-left:1px solid rgba(128,128,128,.5)` },
      grid, h("div", { style: "position:relative;display:flex;align-items:flex-end;width:100%;height:100%" }, cols));
    const lbls = h("div", { style: `display:flex;margin-top:4px;padding-left:${AX}px` },
      groups.map((g, i) => h("span", { style: "flex:1;min-width:0;text-align:center;font-size:10px;white-space:nowrap;overflow:visible" }, i % step === 0 ? g.label : "")));
    wrap.append(legend, h("div", { style: "display:flex;align-items:stretch" }, axis, plot), lbls, tip);
    return wrap;
  }
  const table = (head, rows) => h("div", { class: "acc-sc" }, h("table", { class: "acc-tbl" },
    h("thead", {}, h("tr", {}, head.map(t => h("th", {}, t)))),
    h("tbody", {}, rows.map(r => h("tr", {}, r.map(c => h("td", {}, c)))))));

  const pill = (text, tone) => h("span", { class: "acc-pill " + tone }, text);
  const daysPill = d => d == null ? "\u2014" : pill(nf(d) + " روز", d <= 7 ? "bad" : d <= 14 ? "warn" : "ok");
  const dateOnly = s => fa(String(s || "").split(" ")[0]);

  async function accOverview(box) {
    box.replaceChildren(h("div", { class: "acc-note" }, "در حال بارگذاری..."));
    const q = state.accPeriod ? "?period=" + encodeURIComponent(state.accPeriod) : "";
    const d = await api("/api/acc/overview" + q);
    state.accPeriod = d.period;

    const sell = d.totals.sell, buy = d.totals.buy;
    const net = sell.vat - buy.vat;
    const pb = d.pending.buy, ps = d.pending.sell, nt = d.notices;
    const urgentCats = nt.cats.filter(c => ["exec", "demand", "hearing"].includes(c.key) && c.fresh > 0);
    const hrs = d.sync.invoices ? (Date.now() - new Date(d.sync.invoices).getTime()) / 36e5 : null;

    // ---- هشدارها ----
    const alerts = [];
    if (pb.n) alerts.push([pb.minDays != null && pb.minDays <= 7 ? "bad" : "warn",
      `${nf(pb.n)} فاکتور خرید منتظر واکنش شماست (جمع ${compact(pb.total)} ریال مالیات ${compact(pb.vat)} ریال)` +
      (pb.minDays != null ? `${DASH}نزدیک‌ترین مهلت: ${nf(pb.minDays)} روز` : "")]);
    if (ps.n) alerts.push(["warn", `${nf(ps.n)} فاکتور فروش هنوز مورد تأیید یا رد خریدار قرار نگرفته (جمع ${compact(ps.total)} ریال)`]);
    if (urgentCats.length) alerts.push(["bad", "ابلاغیه‌ی جدید نیازمند پیگیری: " + urgentCats.map(c => `${c.label} (${nf(c.fresh)})`).join(" ")]);
    else if (nt.fresh) alerts.push(["warn", `${nf(nt.fresh)} ابلاغیه‌ی جدید در  روز اخیر`]);
    if (d.credit.buy.bal > 0) alerts.push(["warn", `مانده‌ی بدهی نسیه‌ی خرید: ${compact(d.credit.buy.bal)} ریال (${nf(d.credit.buy.n)} فاکتور)`]);
    if (d.credit.sell.bal > 0) alerts.push(["warn", `مانده‌ی طلب نسیه‌ی فروش: ${compact(d.credit.sell.bal)} ریال (${nf(d.credit.sell.n)} فاکتور)`]);
    for (const l of d.limit) alerts.push(["warn", `${nf(l.n)} فاکتور ${l.side === "buy" ? "خرید" : "فروش"} با وضعیت عبور از حد مجاز`]);
    if (hrs != null && hrs > 24) alerts.push(["warn", `آخرین به‌روزرسانی فاکتورها ${nf(Math.round(hrs))} ساعت پیش بوده است`]);
    if (!alerts.length) alerts.push(["ok", "مورد فوری برای پیگیری دیده نشد."]);

    // ---- کارتها ----
    const kpis = h("div", { class: "cards" },
      kpi("فروش معتبر دوره", compact(sell.total) + " ریال", `${nf(sell.n)} فاکتور${DOT}بدون مالیات ${compact(sell.base)}`, null, exact(sell.total)),
      kpi("خرید معتبر دوره", compact(buy.total) + " ریال", `${nf(buy.n)} فاکتور${DOT}بدون مالیات ${compact(buy.base)}`, null, exact(buy.total)),
      kpi(net >= 0 ? "مالیات ارزش افزوده‌ی قابل پرداخت (تقریبی)" : "اعتبار مالیاتی (تقریبی)", compact(Math.abs(net)) + " ریال",
        `مالیات فروش ${compact(sell.vat)} منهای مالیات خرید ${compact(buy.vat)}` + (buy.pend_vat ? `${DOT}مالیات خرید در انتظار واکنش: ${compact(buy.pend_vat)}` : ""), null, exact(net)),
      kpi("خریدهای منتظر واکنش شما", nf(pb.n) + " فاکتور", pb.n ? `${compact(pb.total)} ریال` + (pb.minDays != null ? `${DOT}کمترین مهلت ${nf(pb.minDays)} روز` : "") : "موردی نیست",
        pb.n ? (pb.minDays != null && pb.minDays <= 7 ? "bad" : "warn") : "ok"),
      kpi("فروش‌های منتظر واکنش خریدار", nf(ps.n) + " فاکتور", ps.n ? `${compact(ps.total)} ریال` : "موردی نیست", ps.n ? "warn" : "ok"),
      kpi("مانده‌ی بدهی نسیه (خرید)", compact(d.credit.buy.bal) + " ریال", `${nf(d.credit.buy.n)} فاکتور`, d.credit.buy.bal > 0 ? "warn" : null, exact(d.credit.buy.bal)),
      kpi("ابلاغیه‌ها", nf(nt.total), `${nf(nt.fresh)} مورد جدید در  روز اخیر`, urgentCats.length ? "bad" : (nt.fresh ? "warn" : null))
    );

    // ---- نمودار روزانه ----
    const days = {};
    for (const r of d.daily) {
      if (!days[r.d]) days[r.d] = { sell: 0, buy: 0 };
      days[r.d][r.side] = r.total;
    }
    const dayGroups = Object.keys(days).sort().map(k => ({
      label: fa(k.slice(4, 6) + "/" + k.slice(6)),
      vals: [days[k].sell, days[k].buy],
      title: `${fa(k.slice(0, 4) + "/" + k.slice(4, 6) + "/" + k.slice(6))}\nفروش: ${exact(days[k].sell)}\nخرید: ${exact(days[k].buy)}`,
    }));
    const boxDaily = h("div", { class: "acc-box acc-wide" },
      h("h3", {}, "روند روزانه‌ی فروش و خرید (جمع صورتحساب‌های معتبر)"),
      colChart(dayGroups, [{ name: "فروش", color: SELL }, { name: "خرید", color: BUY }], 12));

    // ---- جدول خریدهای منتظر واکنش ----
    const boxPend = h("div", { class: "acc-box acc-wide" },
      h("h3", {}, "فاکتورهای خرید منتظر واکنش شما (نزدیک‌ترین مهلت‌ها)"),
      d.pending.buyList.length
        ? table(["فروشنده", "تاریخ صدور", "جمع صورتحساب", "مالیات", "مهلت واکنش"],
            d.pending.buyList.map(r => [r.party_name || "\u2014", dateOnly(r.issue_date), compact(r.total), compact(r.vat), daysPill(r.days)]))
        : h("div", { class: "acc-note" }, "فاکتوری منتظر واکنش نیست."),
      pb.n > d.pending.buyList.length ? h("div", { class: "acc-note" }, `و ${nf(pb.n - d.pending.buyList.length)} مورد دیگر. فهرست کامل را در بخش صورتحساب‌ها با فیلتر وضعیت در انتظار واکنش ببینید.`) : null);

    // ---- وضعیت فاکتورها ----
    const stRows = side => d.statuses.filter(r => r.side === side).map(r => ({
      label: r.status, value: r.n, color: SC[r.status] || "#7c5cc4", text: `${nf(r.n)}${DOT}${compact(r.total)}`, title: exact(r.total) }));
    const boxStatus = h("div", { class: "acc-box" },
      h("h3", {}, "وضعیت صورتحساب‌ها در این دوره"),
      h("div", { class: "acc-sub" }, "خرید"), barList(stRows("buy"), "فاکتور خریدی نیست"),
      h("div", { class: "acc-sub" }, "فروش"), barList(stRows("sell"), "فاکتور فروشی نیست"));

    // ---- طرفحسابهای اصلی ----
    const pRows = (side, total, color) => d.parties[side].map(r => ({
      label: r.name || "\u2014", value: r.total, color,
      text: `${compact(r.total)}${DOT}${fa(Math.round(r.total * 100 / (total || 1)))}${PCT}`,
      title: `${nf(r.n)} فاکتور${DOT}${exact(r.total)}` }));
    const boxParties = h("div", { class: "acc-box" },
      h("h3", {}, "طرف‌حساب‌های اصلی"),
      h("div", { class: "acc-sub" }, "بیشترین خرید از"), barList(pRows("buy", buy.total, BUY)),
      h("div", { class: "acc-sub" }, "بیشترین فروش به"), barList(pRows("sell", sell.total, SELL)));

    // ---- روش تسویه ----
    const mRows = side => d.methods.filter(r => r.side === side).map(r => ({
      label: r.m, value: r.total, color: r.m === "نسیه" ? TONE.warn : (side === "buy" ? BUY : SELL),
      text: `${nf(r.n)}${DOT}${compact(r.total)}`, title: exact(r.total) }));
    const boxPay = h("div", { class: "acc-box" },
      h("h3", {}, "روش تسویه و مانده‌ی نسیه"),
      h("div", { class: "acc-sub" }, "خرید"), barList(mRows("buy")),
      h("div", { class: "acc-sub" }, "فروش"), barList(mRows("sell")),
      h("div", { class: "acc-note" }, `مانده‌ی بدهی نسیه‌ی خرید: ${compact(d.credit.buy.bal)} ریال${DOT}مانده‌ی طلب نسیه‌ی فروش: ${compact(d.credit.sell.bal)} ریال (همه‌ی دوره‌ها)`));

    // ---- ابلاغیهها ----
    const catRows = nt.cats.map(c => ({
      label: c.label, value: c.n, color: CC[c.key],
      text: nf(c.n) + (c.fresh ? `${DOT}${nf(c.fresh)} جدید` : ""), title: c.last ? "آخرین ابلاغ: " + fa(c.last) : "" }));
    const monthGroups = nt.months.map(m => ({ label: fa(m.ym), vals: [m.n], title: `${fa(m.ym)}: ${nf(m.n)} ابلاغیه` }));
    const boxNotices = h("div", { class: "acc-box" },
      h("h3", {}, "ابلاغیه‌ها"),
      barList(catRows, "ابلاغیه‌ای ثبت نشده"),
      h("div", { class: "acc-sub" }, "تعداد ابلاغیه به تفکیک ماه ابلاغ"),
      colChart(monthGroups, [{ name: "ابلاغیه", color: TONE.warn }], 4));
    const boxRecent = h("div", { class: "acc-box" },
      h("h3", {}, "آخرین ابلاغیه‌ها"),
      nt.recent.length
        ? table(["تاریخ ابلاغ", "نوع برگه", "وضعیت"],
            nt.recent.map(n => [dateOnly(n.date), [n.type, n.fresh ? [" ", pill("جدید", "warn")] : null], n.status]))
        : h("div", { class: "acc-note" }, "ابلاغیه‌ای ثبت نشده"));

    // ---- یادداشت پایانی ----
    const exTxt = d.excluded.map(r => `${r.side === "buy" ? "خرید" : "فروش"} ${r.v === "cancelled" ? "باطل‌شده" : "جایگزین‌شده با اصلاحی"}: ${nf(r.n)} فاکتور (${compact(r.total)} ریال)`).join(DOT);
    const foot = h("div", { class: "acc-note" },
      exTxt ? "در جمع‌ها و نمودارها لحاظ نشده: " + exTxt + ". " : "",
      d.exportN === 0 ? "فروش صادراتی در این دوره ثبت نشده است. " : "",
      "مبالغ به ریال هستند با نگه داشتن ماوس روی هر مبلغ عدد کامل دیده می‌شود.");

    // ---- سرصفحه ----
    const sel = h("select", { onchange: e => { state.accPeriod = e.target.value; show("overview"); } },
      d.periods.map(p => h("option", p === d.period ? { value: p, selected: true } : { value: p }, periodLabel(p))));
    const syncTxt = "به‌روزرسانی فاکتورها: " + (d.sync.invoices ? fmt(d.sync.invoices) : "\u2014") + DOT + "ابلاغیه‌ها: " + (d.sync.notices ? fmt(d.sync.notices) : "\u2014");

    box.replaceChildren(
      h("div", { class: "acc-top" },
        h("strong", {}, "خلاصه‌ی حسابداری"), d.periods.length ? sel : null,
        h("span", { class: "sp" }),
        h("span", { class: "acc-note", style: "margin:0" }, syncTxt),
        h("button", { class: "btn", onclick: () => show("overview") }, "به‌روزرسانی")),
      h("div", { class: "acc-alerts" }, alerts.map(a => h("div", { class: "acc-al " + a[0] }, a[1]))),
      kpis,
      h("div", { class: "acc-grid" }, boxPend, boxDaily, boxStatus, boxParties, boxPay, boxNotices),
      foot);
  }

  const orig = tabs.overview;
  tabs.overview = box => (state.role === "admin" ? orig(box) : accOverview(box));
  tabs.accounting = accOverview;
  if (window.LABELS && window.LABELS.tabs) window.LABELS.tabs.accounting = "خلاصه‌ی حسابداری";
})();
