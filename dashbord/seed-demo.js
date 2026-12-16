// Demo data generator: fake invoices, details, payments and notices. No real company data.
const crypto = require("crypto");
const { db, now } = require("./invoices-db");
require("./notices-db");

const KINDS = ["buy", "sell-internal", "sell-export"];
const PARTIES = ["شرکت نمونه ", "شرکت نمونه ", "بازرگانی نمونه", "صنایع نمونه", "تجارت آزمایشی", "کارخانه دمو"];
const PRODUCTS = ["کابل مسی نمونه", "فیبر نوری نمونه", "قطعه یدکی نمونه", "خدمات نصب نمونه"];
const rnd = (n) => Math.floor(Math.random() * n);
const pick = (a) => a[rnd(a.length)];
const digits = (n) => Array.from({ length: n }, () => rnd(10)).join("");
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex");
const t = now();

const insInv = db.prepare(`INSERT OR REPLACE INTO invoices (kind,tax_id,period_code,invoice_type,pattern,subject,role,status,
  issue_date,issue_key,inserted_at,inserted_key,party_id,party_eco,party_name,total,vat,base_amount,settlement_balance,
  raw_json,row_hash,first_seen_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const insDet = db.prepare(`INSERT OR REPLACE INTO invoice_details (kind,tax_id,site_id,serial,reference_number,seller_address,
  buyer_address,settlement_method,total_amount,total_vat,total_discount,unpaid_vat,raw_json,sha1,fetched_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const insItem = db.prepare(`INSERT OR REPLACE INTO invoice_items (kind,tax_id,line_no,product_id,description,unit,quantity,fee,
  before_discount,discount,after_discount,vat_rate,vat_amount,total_amount) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const insPay = db.prepare(`INSERT OR REPLACE INTO invoice_payments (kind,tax_id,line_no,payment_date,paid_amount,paid_vat,status,registrar)
  VALUES (?,?,?,?,?,?,?,?)`);
const insNot = db.prepare(`INSERT OR REPLACE INTO notices (notice_id,paper_type,national_id,related_tracking_no,issue_date,issue_key,
  notice_date,notice_key,show_status,paper_status,row_hash,first_seen_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const insNC = db.prepare(`INSERT OR REPLACE INTO notice_content (notice_id,view_path,html,text,sha1,flags,fetched_at) VALUES (?,?,?,?,?,?,?)`);

db.transaction(() => {
  for (let i = 0; i < 150; i++) {
    const kind = KINDS[i % 3], tax = "DEMO" + digits(18), m = 1 + rnd(12), d = 1 + rnd(28);
    const date = `1405/${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")}`;
    const key = 14050000 + m * 100 + d, period = "1405" + "0" + Math.ceil(m / 3);
    const items = 1 + rnd(3);
    let base = 0;
    const lines = [];
    for (let l = 1; l <= items; l++) {
      const q = 1 + rnd(50), fee = (1 + rnd(90)) * 100000, amt = Math.round(q * fee);
      base += amt; lines.push([l, q, fee, amt]);
    }
    const vat = Math.round(base * 0.1), total = base + vat, party = pick(PARTIES);
    const raw = JSON.stringify({ demo: true, tax });
    insInv.run(kind, tax, period, "نوع اول", "الگوی اول", "اصلی", "فروشنده", pick(["تایید شده", "در انتظار"]),
      date, key, t, key, digits(10), digits(12), party, total, vat, base, 0, raw, sha(raw), t, t);
    insDet.run(kind, tax, digits(8), "S" + digits(6), "R" + digits(6), "تهران آدرس نمونه", "شیراز آدرس نمونه",
      pick(["نقد", "نسیه"]), total, vat, 0, 0, raw, sha(raw), t);
    for (const [l, q, fee, amt] of lines) {
      insItem.run(kind, tax, l, "P" + digits(5), pick(PRODUCTS), "عدد", q, fee, amt, 0, amt, 10, Math.round(amt * 0.1), Math.round(amt * 1.1));
    }
    insPay.run(kind, tax, 1, key, total, vat, "پرداخت شده", "سیستم نمونه");
  }
  for (let i = 0; i < 24; i++) {
    const id = "9" + digits(9), row = JSON.stringify([id]);
    const nd = 14050100 + i * 7;
    insNot.run(id, pick(["اظهارنامه", "اخطاریه", "برگه تشخیص"]), digits(10), digits(8), "1405/01/01", 14050101,
      "1405/0" + (1 + (i % 9)) + "/" + String(1 + (i * 3) % 28).padStart(2, "0"), nd, "نمایش", "ابلاغ شده", sha(row), t, t);
    const txt = "متن نمونه اطلاعیه شماره " + id + " (داده ساختگی)";
    insNC.run(id, "/demo/" + id, "<p>" + txt + "</p>", txt, sha(txt), "", t);
  }
})();
console.log("Demo data inserted: 150 invoices, 24 notices.");

