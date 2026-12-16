const fs = require("fs");
const f = fs.readdirSync("raw").filter(x => x.startsWith("notices-")).sort().pop();
const j = JSON.parse(fs.readFileSync("raw/" + f, "utf8"));
console.log("file:", f, "| top type:", Array.isArray(j) ? "array len " + j.length : "object keys " + Object.keys(j).join(","));
const arr = Array.isArray(j) ? j : (Object.values(j).find(Array.isArray) || []);
console.log("items:", arr.length);
const keys = {};
for (const it of arr) for (const [k, v] of Object.entries(it)) {
  (keys[k] ||= { type: typeof v, vals: new Set(), nulls: 0 });
  if (v == null) keys[k].nulls++; else keys[k].vals.add(String(v).slice(0, 40));
}
for (const [k, o] of Object.entries(keys)) {
  const n = o.vals.size;
  console.log(k, "|", o.type, "| nulls=" + o.nulls, "| unique=" + n, n <= 8 ? "| " + [...o.vals].join(" ; ") : "");
}
