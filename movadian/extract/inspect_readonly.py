import glob, os, sqlite3
import pandas as pd
SKIP = ("venv", ".venv", "node_modules", "__pycache__", ".git")
for f in glob.glob("**/*.xls*", recursive=True) + glob.glob("**/*.csv", recursive=True):
    if any(s in f for s in SKIP): continue
    print("="*70); print(f)
    try:
        sheets = pd.read_excel(f, sheet_name=None) if not f.endswith(".csv") else {"csv": pd.read_csv(f)}
    except Exception as e:
        print("ERR", e); continue
    for name, df in sheets.items():
        print(f"-- sheet={name} rows={len(df)} cols={len(df.columns)}")
        for c in df.columns:
            n = df[c].nunique(dropna=True)
            extra = f" values={list(df[c].dropna().unique()[:12])}" if 0 < n <= 12 else ""
            print(f"   {c} | {df[c].dtype} | nulls={df[c].isna().sum()} | unique={n}{extra}")
for f in glob.glob("**/*.db", recursive=True) + glob.glob("**/*.sqlite*", recursive=True):
    if any(s in f for s in SKIP): continue
    print("="*70); print("DB:", f)
    con = sqlite3.connect(f"file:{f}?mode=ro", uri=True)
    for (t,) in con.execute("select name from sqlite_master where type='table'"):
        cnt = con.execute(f'select count(*) from "{t}"').fetchone()[0]
        cols = [r[1] for r in con.execute(f'pragma table_info("{t}")')]
        print(f"-- {t} rows={cnt} cols={cols}")
