const { db } = require("./invoices-db");
console.log("invoices:", db.prepare("select count(*) n from invoices").get().n);
console.log("first_seen_at days:", db.prepare("select substr(first_seen_at,1,10) d, count(*) n from invoices group by d").all());
console.log("history events:", db.prepare("select count(*) n from invoice_history").get().n);
