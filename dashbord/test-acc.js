const express = require("express");
const app = express();
app.use("/api/acc", require("./accounting-routes"));
const s = app.listen(0, "127.0.0.1", async () => {
  try {
    const r = await fetch("http://127.0.0.1:" + s.address().port + "/api/acc/overview");
    const j = await r.json();
    console.log("HTTP", r.status);
    console.log(JSON.stringify(j, null, 1).slice(0, 7000));
  } catch (e) { console.log("ERR", e.message); }
  s.close(); process.exit(0);
});