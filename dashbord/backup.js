const fs = require("fs"), path = require("path");
const Database = require("better-sqlite3");
const DATA = path.join(__dirname, "data");
const OUT = path.join(require("os").homedir(), "movadian", "backups");
const KEEP = 14;
const stamp = new Date().toISOString().slice(0, 10);
(async () => {
  for (const name of ["invoices", "runs"]) {
    const dest = path.join(OUT, `${name}-${stamp}.db`);
    const db = new Database(path.join(DATA, `${name}.db`), { readonly: true });
    await db.backup(dest);
    db.close();
    const ok = new Database(dest, { readonly: true });
    const res = ok.pragma("integrity_check", { simple: true });
    ok.close();
    console.log(`${name}: ${dest} integrity=${res}`);
  }
  for (const name of ["invoices", "runs"]) {
    const old = fs.readdirSync(OUT).filter((f) => f.startsWith(name + "-") && f.endsWith(".db")).sort().slice(0, -KEEP);
    old.forEach((f) => fs.unlinkSync(path.join(OUT, f)));
  }
})();
