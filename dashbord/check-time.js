const { db, now } = require("./invoices-db");
console.log("now():", now());
console.log(db.prepare("select first_seen_at, updated_at from notices order by first_seen_at desc limit 2").all());
