const { db } = require("./invoices-db");
for (const r of db.prepare("select name, sql from sqlite_master where type='table' and name not like 'sqlite_%'").all()) console.log(r.name, "=>", r.sql, "\n");
