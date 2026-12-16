import os, sqlite3, collections
from sync import nd, load_env, Shy, parse_jdate, INV_DB

env = load_env()
shy = Shy(env, "CY140403")
accs = shy.all_pages("/api/Account/Get", {})

def nn(s):
    s = nd(s).replace("\u064a", "\u06cc").replace("\u0643", "\u06a9")
    return "".join(s.split())

ids = set()
names = collections.defaultdict(set)
for r in accs:
    for k in ("TaxCode", "mellicode"):
        v = nd(r.get(k))
        if v:
            ids.add(v)
    names[nn(r.get("AccountName"))].add(str(r.get("AccountNumber")))

con = sqlite3.connect("file:" + os.path.abspath(INV_DB) + "?mode=ro", uri=True)
rows = con.execute("SELECT issue_date, party_id, party_name FROM invoices WHERE kind='buy'").fetchall()
con.close()

n = by_id = by_name = either = 0
for d, p, nm in rows:
    if parse_jdate(d)[0] != 1405:
        continue
    n += 1
    a = nd(p) in ids
    b = nn(nm) in names
    by_id += a
    by_name += b
    either += (a or b)
print("1405 invoices:", n, "| by id:", by_id, "| by exact name:", by_name, "| either:", either)

def probe(label, domain):
    try:
        recs = shy.page("/api/StatementDetail/Get", domain, 0)
        print(label, "-> rows:", len(recs))
        if recs:
            print("   keys:", list(recs[0].keys()))
            print("   first:", {k: recs[0].get(k) for k in ("DocDate", "DocReference", "AccountNumber", "AmountBes")})
    except Exception as e:
        print(label, "-> error:", str(e)[:150])

probe("no filter", {})
probe("DocDate range", {"DocDate": {"From": "2026-04-01", "To": "2026-04-03"}})
probe("Date range", {"Date": {"From": "2026-04-01", "To": "2026-04-03"}})
probe("account prefix range", {"AccountNumber": {"From": "310000000", "To": "310999999"}})
