import os, re, sqlite3
from sync import nd, load_env, Shy, INV_DB

env = load_env()
shy = Shy(env, "CY140403")
con = sqlite3.connect("file:" + os.path.abspath(INV_DB) + "?mode=ro", uri=True)
ids = {r[0].upper() for r in con.execute("SELECT tax_id FROM invoices")}
con.close()
rows = shy.all_pages("/api/StatementDetail/Get", {"Date": {"From": "2026-04-01", "To": "2026-04-30"}})
print("rows:", len(rows))
tok = re.compile(r"[A-Za-z0-9]{22}")
found, cand = set(), 0
for r in rows:
    t = nd(r.get("DocRowDesc")) + " " + nd(r.get("DocDescription"))
    for m in tok.findall(t):
        cand += 1
        if m.upper() in ids:
            found.add(m.upper())
print("22-char tokens:", cand, "| matching moodian tax ids:", len(found))
