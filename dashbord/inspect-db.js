// inspect-db.js
const Database = require("better-sqlite3");
for (const f of ["runs.db", "invoices.db"]) {
  const db = new Database(`${__dirname}/data/${f}`, { readonly: true });
  console.log("=== " + f);
  for (const t of db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table'").all()) {
    console.log(t.sql + "\n");
  }
}