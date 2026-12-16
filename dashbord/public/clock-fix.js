// Server clock runs behind. Shift DB timestamps (ISO strings ending in Z) forward.
// Set SKEW_MIN to 0 once NTP is fixed on the server.
(function () {
  var SKEW_MIN = 32;
  if (!SKEW_MIN) return;
  var Native = Date;
  var ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
  function Shifted(a, b, c, d, e, f, g) {
    var n = arguments.length;
    var dt;
    if (n === 0) dt = new Native();
    else if (n === 1) {
      if (typeof a === "string" && ISO.test(a)) dt = new Native(new Native(a).getTime() + SKEW_MIN * 60000);
      else dt = new Native(a);
    } else dt = new Native(a, b, c === undefined ? 1 : c, d || 0, e || 0, f || 0, g || 0);
    return dt;
  }
  Shifted.prototype = Native.prototype;
  Shifted.now = Native.now;
  Shifted.parse = Native.parse;
  Shifted.UTC = Native.UTC;
  window.Date = Shifted;
})();
