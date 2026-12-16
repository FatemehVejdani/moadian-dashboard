import os, sqlite3, collections, datetime as dt
from sync import nd, load_env, Shy, parse_jdate, INV_DB

PH = "\u0641\u0627\u06a9\u062a\u0648\u0631 \u062e\u0631\u06cc\u062f"
env = load_env()
shy = Shy(env, "CY140403")
lo, hi = dt.date(2026, 4, 1), dt.date(2026, 4, 30)
rows = shy.all_pages("/api/StatementDetail/Get",
                     {"Date": {"From": lo.isoformat(), "To": hi.isoformat()}})
print("rows:", len(rows))
if not rows:
    raise SystemExit
ds = sorted(str(r.get("DocDate"))[:10] for r in rows)
print("DocDate min/max:", ds[0], ds[-1])

def txt(r):
    return nd(r.get("DocRowDesc")) + " " + nd(r.get("DocDescription"))

credit = []
for r in rows:
    try:
        cr = float(r.get("AmountBes") or 0)
    except ValueError:
        continue
    if cr > 0:
        credit.append((cr, str(r.get("DocDate"))[:10], str(r.get("DocReference")), PH in txt(r), str(r.get("AccountNumber"))))
print("credit rows:", len(credit), "| with purchase text:", sum(1 for c in credit if c[3]))

con = sqlite3.connect("file:" + os.path.abspath(INV_DB) + "?mode=ro", uri=True)
inv = con.execute("SELECT issue_date, base_amount, total FROM invoices WHERE kind='buy'").fetchall()
con.close()
w0, w1 = dt.date(2026, 4, 5), dt.date(2026, 4, 11)
mine = []
for d, base, total in inv:
    y, g = parse_jdate(d)
    if g and w0 <= g <= w1:
        mine.append((g, float(base or 0), float(total or 0)))
print("moodian invoices in window:", len(mine))

for label, only_ph in (("purchase-text rows only", True), ("all credit rows", False)):
    cnt = collections.Counter()
    for g, base, total in mine:
        cands = [c for c in credit
                 if (c[3] or not only_ph)
                 and any(t > 0 and abs(c[0] - t) < 1.5 for t in (total, base))
                 and -5 <= (dt.date.fromisoformat(c[1]) - g).days <= 25]
        cnt[min(len(cands), 2)] += 1
    print(label, "-> no match:", cnt[0], "| unique:", cnt[1], "| ambiguous:", cnt[2])
