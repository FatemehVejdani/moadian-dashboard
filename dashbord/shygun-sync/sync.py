import argparse, datetime as dt, os, re, sqlite3
import requests

HERE = os.path.dirname(os.path.abspath(__file__))
INV_DB = os.path.join(HERE, "..", "data", "invoices.db")
OUT_DB = os.path.join(HERE, "docno.db")
YEAR_DB = {1404: "CY000309", 1405: "CY140403"}
PAGE = 20
MAX_DAYS = 60

DIG = {0x06F0 + i: str(i) for i in range(10)}
DIG.update({0x0660 + i: str(i) for i in range(10)})


def nd(s):
    return str(s if s is not None else "").translate(DIG).strip()


def j2g(jy, jm, jd):
    jy += 1595
    days = -355668 + 365 * jy + (jy // 33) * 8 + ((jy % 33) + 3) // 4 + jd
    days += (jm - 1) * 31 if jm < 7 else (jm - 7) * 30 + 186
    gy = 400 * (days // 146097)
    days %= 146097
    if days > 36524:
        days -= 1
        gy += 100 * (days // 36524)
        days %= 36524
        if days >= 365:
            days += 1
    gy += 4 * (days // 1461)
    days %= 1461
    if days > 365:
        gy += (days - 1) // 365
        days = (days - 1) % 365
    return dt.date(gy, 1, 1) + dt.timedelta(days=days)


assert j2g(1404, 1, 1) == dt.date(2025, 3, 21)


def parse_jdate(s):
    m = re.match(r"(\d{4})\D+(\d{1,2})\D+(\d{1,2})", nd(s))
    if not m:
        return None, None
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    return y, j2g(y, mo, d)


def load_env():
    env = {}
    with open(os.path.join(HERE, ".env")) as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip()
    return env


class Shy:
    def __init__(self, env, db):
        self.base = env["SHY_BASE"]
        self.key = env.get("SHY_API_KEY", "")
        self.config = {
            "AllowRowSecurity": False, "AuthUser": "admin",
            "AuthPassword": env[db + "_AUTH"], "DataBaseName": db,
            "DBPassword": env[db + "_DB"], "DBUserName": "sa",
            "Language": 1065, "Level": 1, "Server": "SHYGAN",
        }

    def page(self, endpoint, domain, start):
        headers = {"api-version": "1.0", "Content-Type": "application/json"}
        if self.key:
            headers["apiKey"] = self.key
        body = {"StartVersion": "0", "Domain": domain, "Config": self.config}
        r = requests.post(self.base + endpoint,
                          params={"RowStart": start, "RowCount": PAGE},
                          json=body, headers=headers, timeout=90)
        data = r.json()
        if isinstance(data, dict) and "ErrorMessage" in data:
            raise RuntimeError(endpoint + ": " + str(data["ErrorMessage"])[:200])
        if isinstance(data, list):
            return data
        for v in data.values():
            if isinstance(v, list) and v and isinstance(v[0], dict):
                return v
        return []

    def all_pages(self, endpoint, domain, cap=3000):
        out, start = [], 0
        for _ in range(cap):
            recs = self.page(endpoint, domain, start)
            out += recs
            if len(recs) < PAGE:
                break
            start += PAGE
        return out


def accounts_by_id(shy):
    m = {}
    for r in shy.all_pages("/api/Account/Get", {}):
        for k in ("TaxCode", "mellicode"):
            v = nd(r.get(k))
            if v:
                m.setdefault(v, set()).add(str(r.get("AccountNumber")))
    return m


def parse_doc_date(s):
    try:
        return dt.date.fromisoformat(str(s)[:10])
    except ValueError:
        return None


def ensure_table(o):
    o.execute("CREATE TABLE IF NOT EXISTS docno (kind TEXT, tax_id TEXT, doc_no TEXT, "
              "shy_db TEXT, status TEXT, updated_at TEXT, PRIMARY KEY(kind, tax_id))")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--year", type=int)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--write", action="store_true")
    a = ap.parse_args()
    env = load_env()

    con = sqlite3.connect("file:" + os.path.abspath(INV_DB) + "?mode=ro", uri=True)
    rows = con.execute("SELECT tax_id, issue_date, party_id, base_amount, total "
                       "FROM invoices WHERE kind='buy'").fetchall()
    con.close()

    done = set()
    if os.path.exists(OUT_DB):
        o = sqlite3.connect(OUT_DB)
        ensure_table(o)
        done = {r[0] for r in o.execute("SELECT tax_id FROM docno WHERE doc_no IS NOT NULL")}
        o.close()

    todo = []
    for tax_id, idate, pid, base, total in rows:
        if tax_id in done:
            continue
        y, g = parse_jdate(idate)
        if y not in YEAR_DB or (a.year and y != a.year):
            continue
        todo.append((g, tax_id, nd(pid), float(base or 0), float(total or 0), YEAR_DB[y]))
    todo.sort()
    if a.limit:
        todo = todo[:a.limit]
    print("to process:", len(todo))

    results = []
    stats = {"matched": 0, "no_account": 0, "no_row": 0}
    for dbname in sorted({t[5] for t in todo}):
        shy = Shy(env, dbname)
        print("scanning accounts in", dbname)
        ids = accounts_by_id(shy)
        print(" accounts with id:", len(ids))
        cache, used = {}, set()
        for g, tax_id, pid, base, total, db in [t for t in todo if t[5] == dbname]:
            accts = ids.get(pid)
            if not accts:
                stats["no_account"] += 1
                results.append((tax_id, None, db, "no_account"))
                continue
            targets = [x for x in (total, base) if x > 0]
            best = None
            for ac in accts:
                if ac not in cache:
                    cache[ac] = shy.all_pages(
                        "/api/StatementDetail/Get",
                        {"AccountNumber": {"From": ac, "To": ac}})
                for r in cache[ac]:
                    gid = r.get("GuId")
                    if gid in used:
                        continue
                    try:
                        cr = float(r.get("AmountBes") or 0)
                    except ValueError:
                        continue
                    if cr <= 0 or not any(abs(cr - t) < 1.5 for t in targets):
                        continue
                    d = parse_doc_date(r.get("DocDate"))
                    if not d or not g:
                        continue
                    diff = abs((d - g).days)
                    if diff <= MAX_DAYS and (best is None or diff < best[0]):
                        best = (diff, gid, r.get("DocReference"))
            if best:
                used.add(best[1])
                stats["matched"] += 1
                results.append((tax_id, str(best[2]), db, "amount"))
            else:
                stats["no_row"] += 1
                results.append((tax_id, None, db, "no_row"))
    print("stats:", stats)
    for r in results[:15]:
        print(" ", r)

    if a.write:
        o = sqlite3.connect(OUT_DB)
        ensure_table(o)
        now = dt.datetime.now().isoformat(timespec="seconds")
        o.executemany("INSERT OR REPLACE INTO docno VALUES ('buy',?,?,?,?,?)",
                      [(t, d, db, s, now) for t, d, db, s in results])
        o.commit()
        o.close()
        print("written:", len(results))
    else:
        print("dry run, nothing written")


if __name__ == "__main__":
    main()
