import sqlite3, collections
import sync
from sync import nd, load_env, Shy, parse_jdate, INV_DB, os

env = load_env()
shy = Shy(env, "CY140403")
accs = shy.all_pages("/api/Account/Get", {})
print("accounts total:", len(accs))

ids = {}
for r in accs:
    for k in ("TaxCode", "mellicode"):
        v = nd(r.get(k))
        if v:
            ids.setdefault(v, []).append(str(r.get("AccountNumber")))
print("accounts with id:", len(ids))
print("account number prefixes:", collections.Counter(str(r.get("AccountNumber"))[:3] for r in accs).most_common(8))
print("id length dist:", collections.Counter(len(v) for v in ids))

norm = lambda s: s.lstrip("0")
ids_n = {norm(k): v for k, v in ids.items()}

con = sqlite3.connect("file:" + os.path.abspath(INV_DB) + "?mode=ro", uri=True)
rows = con.execute("SELECT tax_id, issue_date, party_id FROM invoices WHERE kind='buy'").fetchall()
con.close()

for year in (1404, 1405):
    pids = [nd(p) for t, d, p in rows if parse_jdate(d)[0] == year]
    uniq = set(pids)
    exact = sum(1 for p in uniq if p in ids)
    loose = sum(1 for p in uniq if norm(p) in ids_n)
    print(year, "invoices:", len(pids), "unique parties:", len(uniq),
          "found exact:", exact, "found ignoring leading zeros:", loose)
    print("  party id length dist:", collections.Counter(len(p) for p in uniq))

sample = sorted({nd(p) for t, d, p in rows if parse_jdate(d)[0] == 1405})[:5]
print("sample moodian ids (last 3):", [("len%d" % len(p), p[-3:]) for p in sample])
sa = list(ids)[:5]
print("sample shaygan ids (last 3):", [("len%d" % len(p), p[-3:]) for p in sa])
