import os, sqlite3, collections, datetime as dt
from sync import nd, load_env, Shy, parse_jdate, INV_DB

PH = "\u0641\u0627\u06a9\u062a\u0648\u0631 \u062e\u0631\u06cc\u062f"
env = load_env()
shy = Shy(env, "CY140403")
accs = shy.all_pages("/api/Account/Get", {})

def nn(s):
    s = nd(s).replace("\u064a", "\u06cc").replace("\u0643", "\u06a9")
    return "".join(s.split())

by_id, by_name = {}, {}
for r in accs:
    for k in ("TaxCode", "mellicode"):
        v = nd(r.get(k))
        if v:
            by_id.setdefault(v, set()).add(str(r.get("AccountNumber")))
    by_name.setdefault(nn(r.get("AccountName")), set()).add(str(r.get("AccountNumber")))

con = sqlite3.connect("file:" + os.path.abspath(INV_DB) + "?mode=ro", uri=True)
inv = con.execute("SELECT issue_date, party_id, party_name, base_amount, total FROM invoices WHERE kind='buy'").fetchall()
con.close()

mine = []
for d, pid, pn, base, total in inv:
    y, g = parse_jdate(d)
    if g and dt.date(2026, 4, 1) <= g <= dt.date(2026, 4, 15):
        a = by_id.get(nd(pid)) or by_name.get(nn(pn))
        if a:
            mine.append((g, float(base or 0), float(total or 0), sorted(a)))
mine = mine[:40]
print("moodian invoices with account (Apr 1-15):", len(mine))

cache = {}
st = collections.Counter()
for g, base, total, accts in mine:
    cr = []
    for ac in accts:
        if ac not in cache:
            cache[ac] = shy.all_pages("/api/StatementDetail/Get", {"AccountNumber": {"From": ac, "To": ac}})
        for r in cache[ac]:
            try:
                v = float(r.get("AmountBes") or 0)
            except ValueError:
                continue
            try:
                d = dt.date.fromisoformat(str(r.get("DocDate"))[:10])
            except ValueError:
                continue
            ph = PH in (nd(r.get("DocRowDesc")) + " " + nd(r.get("DocDescription")))
            if v > 0 and -10 <= (d - g).days <= 45:
                cr.append((abs((d - g).days), round(v / total, 4) if total else 0, (d - g).days, ph, v))
    cr.sort()
    st["any_credit_in_window"] += bool(cr)
    st["exact_total"] += any(abs(c[4] - total) < 1.5 for c in cr)
    st["exact_base"] += any(abs(c[4] - base) < 1.5 for c in cr)
    st["ratio_0.9_1.2"] += any(0.9 <= c[1] <= 1.2 for c in cr)
    print(" ", [(c[1], c[2], "PH" if c[3] else "-") for c in cr[:3]])
print("summary:", dict(st))

for ep in ("/api/Invoice/GetTaxApiStatus",):
    try:
        recs = shy.page(ep, {}, 0)
        print(ep, "rows:", len(recs))
        if recs:
            print("  keys:", list(recs[0].keys()))
    except Exception as e:
        print(ep, "error:", str(e)[:200])
