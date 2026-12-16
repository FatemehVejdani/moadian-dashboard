const m = require("./invoices-db");
console.log("exports:", Object.keys(m));
const d = m.db;
console.log(d.prepare("select sql from sqlite_master where name = 'notices'").get());
console.log("count:", d.prepare("select count(*) n from notices").get().n);
console.log("id lengths:", d.prepare("select notice_id from notices limit 2").all().map((r) => String(r.notice_id).length));
