(function () {
  "use strict";
  const OLD_KEY = "invoiceSeenV1"; // old browser-only storage, used once to carry the current state over
  const EVERY = 60 * 1000;
  const CHUNK = 500;
  let map = {};
  let seen = null;
  let pending = 0;

  const loadOld = () => { try { const v = JSON.parse(localStorage.getItem(OLD_KEY)); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch (e) { return null; } };
  const stamp = (o) => o.c || o.f || "";
  const tabBtn = () => document.querySelector('#nav button[data-tab="records"]');

  const api = async (url, body) => {
    const r = await fetch(url, body === undefined
      ? { credentials: "same-origin" }
      : { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(r.status + " " + r.statusText);
    return r.json();
  };

  // sends read marks to the server in small chunks; on failure the server state is reloaded
  async function saveItems(items) {
    pending++;
    try {
      for (let i = 0; i < items.length; i += CHUNK) await api("/api/inv-reads", { items: items.slice(i, i + CHUNK) });
    } catch (e) {
      setTimeout(poll, 1000);
    } finally {
      pending--;
    }
  }

  // returns null (already read), or { key, type: "new" | "changed", d: [[column, old, new], ...] }
  function status(kind, taxId) {
    const k = kind + "|" + taxId;
    const o = map[k];
    if (!o || !seen) return null;
    const s = seen[k];
    if (s === stamp(o)) return null;
    return { key: k, type: s === undefined ? "new" : "changed", d: o.d || [] };
  }

  function count() {
    const parts = Object.keys(map);
    let n = 0;
    for (const k of parts) {
      const i = k.indexOf("|");
      if (status(k.slice(0, i), k.slice(i + 1))) n++;
    }
    return n;
  }

  function render() {
    const n = count();
    const btn = tabBtn();
    if (btn) {
      let s = btn.querySelector(".ibadge");
      if (!s) {
        s = document.createElement("span");
        s.className = "ibadge";
        s.style.cssText = "background:#d92d20;color:#fff;border-radius:10px;padding:0 7px;margin-inline-start:6px;font-size:12px;font-weight:700;line-height:18px;display:none";
        btn.appendChild(s);
      }
      s.textContent = String(n);
      s.style.display = n ? "inline-block" : "none";
    }
  }

  function changed() {
    render();
    window.dispatchEvent(new CustomEvent("inv-changes-updated"));
  }

  function markRead(key) {
    if (!seen || !map[key]) return;
    seen[key] = stamp(map[key]);
    saveItems([{ key, stamp: seen[key] }]);
    changed();
  }

  function markAll() {
    if (!seen) return;
    const items = [];
    for (const k of Object.keys(map)) {
      seen[k] = stamp(map[k]);
      items.push({ key: k, stamp: seen[k] });
    }
    saveItems(items);
    changed();
  }

  async function poll() {
    try {
      const r = await fetch("/api/inv-changes/map", { credentials: "same-origin" });
      if (!r.ok) return;
      map = await r.json();
      const s = await api("/api/inv-reads");
      if (!s.init) {
        // First time for this role: carry over what this browser already had marked as read.
        // If it had nothing, everything that exists now counts as read.
        let base = loadOld();
        if (!base) { base = {}; for (const k of Object.keys(map)) base[k] = stamp(map[k]); }
        const items = Object.keys(base)
          .filter((k) => typeof base[k] === "string" && base[k])
          .map((k) => ({ key: k, stamp: base[k] }));
        for (let i = 0; i < items.length; i += CHUNK) await api("/api/inv-reads", { items: items.slice(i, i + CHUNK) });
        await api("/api/inv-reads/init", {});
        try { localStorage.removeItem(OLD_KEY); } catch (e) {}
        seen = base;
      } else if (pending === 0 || !seen) {
        seen = s.seen || {};
      }
      changed();
    } catch (e) {}
  }

  function keys() {
    return Object.keys(map).filter((k) => { const i = k.indexOf("|"); return !!status(k.slice(0, i), k.slice(i + 1)); });
  }

  window.InvChanges = { status, count, keys, markRead, markAll };

  setInterval(render, 2000);
  setInterval(poll, EVERY);
  setTimeout(poll, 1500);
  setTimeout(poll, 8000);
  window.addEventListener("run-finished", () => setTimeout(poll, 800));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
})();