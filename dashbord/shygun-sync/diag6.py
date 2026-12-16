import json, os, sqlite3, datetime as dt
from sync import nd, load_env, Shy, parse_jdate, INV_DB

env = load_env()
shy = Shy(env, "CY140403")

con = sqlite3.connect("file:" + os.path.abspath(INV_DB) + "?mode=ro", uri=True)
sop = con.execute("SELECT COUNT(*) FROM invoices WHERE kind='buy' AND raw_json LIKE '%SOP%'").fetchone()[0]
print("moodian raw_json containing SOP:", sop)
raw = con.execute("SELECT raw_json FROM invoices WHERE kind='buy' AND raw_json IS NOT NULL LIMIT 1").fetchone()
if raw:
    try:
        j = json.loads(raw[0])
        print("moodian raw keys:", list(j.keys())[:40] if isinstance(j, dict) else str(j)[:200])
    except ValueError:
        print("raw_json not json")
inv = con.execute("SELECT issue_date, party_id, party_name, base_amount, total, subject FROM invoices "
                  "WHERE kind='buy' AND total>1000000").fetchall()
con.close()

accs = shy.all_pages("/api/Account/Get", {})
by_id = {}
for r in accs:
    for k in ("TaxCode", "mellicode"):
        v = nd(r.get(k))
        if v:
            by_id.setdefault(v, set()).add(str(r.get("AccountNumber")))

shown = 0
for d, pid, pn, base, total, subj in inv:
    y, g = parse_jdate(d)
    if y != 1405 or not g or not (dt.date(2026, 4, 1) <= g <= dt.date(2026, 4, 20)):
        continue
    a = by_id.get(nd(pid))
    if not a:
        continue
    ac = sorted(a)[0]
    print("\nMOODIAN", g, "| name:", pn, "| base:", base, "| total:", total, "| subject:", subj)
    invs = shy.all_pages("/api/Invoice/Get", {"InvoiceType": {"In": ["3"]},
                                              "AccountNumber": {"From": ac, "To": ac}})
    print(" shaygan purchase invoices for account", ac, ":", len(invs))
    for r in invs[:6]:
        body = r.get("Body") or []
        s = sum(float(l.get("Amount") or 0) for l in body) if isinstance(body, list) else None
        print("   inv", r.get("InvNo"), str(r.get("InvDate"))[:10], "sum:", s,
              "| ref:", str(r.get("GeneralRef") or "")[:15], "| desc:", str(r.get("InvDescription") or "")[:50])
    rows = shy.all_pages("/api/StatementDetail/Get", {"AccountNumber": {"From": ac, "To": ac}})
    near = []
    for r in rows:
        try:
            v = float(r.get("AmountBes") or 0)
            dd = dt.date.fromisoformat(str(r.get("DocDate"))[:10])
        except ValueError:
            continue
        if v > 0 and -10 <= (dd - g).days <= 45:
            near.append((dd, r.get("DocReference"), v, str(r.get("DocRowDesc") or "")[:70]))
    for x in near[:6]:
        print("   doc", x[1], x[0], "credit:", x[2], "|", x[3])
    shown += 1
    if shown >= 8:
        break
