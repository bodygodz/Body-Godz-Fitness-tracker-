/* Invite QR codes.
   Draws the join link with the vendored qrcode-generator (qrcode.js).
   No CDN at runtime. */
(function (root, factory) {
  var api = factory(function () {
    if (root && typeof root.qrcode === "function") return root.qrcode;
    if (typeof require === "function") {
      try { return require("./qrcode.js"); } catch (e) { return null; }
    }
    return null;
  });
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.InviteQr = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (getQr) {
  "use strict";

  var LIGHT = "#F4F1FA";
  var DARK = "#07070A";

  function matrix(text) {
    var qrcode = getQr();
    if (typeof qrcode !== "function") throw new Error("QR library missing");
    var qr = qrcode(0, "M");
    qr.addData(String(text || ""));
    qr.make();
    var n = qr.getModuleCount();
    var rows = new Array(n);
    var r;
    var c;
    var row;
    for (r = 0; r < n; r++) {
      row = "";
      for (c = 0; c < n; c++) row += qr.isDark(r, c) ? "1" : "0";
      rows[r] = row;
    }
    return { size: n, rows: rows };
  }

  function draw(canvas, text, opts) {
    var options = opts || {};
    var scale = options.scale || 6;
    var quiet = options.quiet == null ? 4 : options.quiet;
    var light = options.light || LIGHT;
    var dark = options.dark || DARK;
    var m = matrix(text);
    var size = (m.size + quiet * 2) * scale;
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = dark;
    var r;
    var c;
    for (r = 0; r < m.size; r++) {
      for (c = 0; c < m.size; c++) {
        if (m.rows[r].charAt(c) === "1") {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
    return m;
  }

  return {
    LIGHT: LIGHT,
    DARK: DARK,
    matrix: matrix,
    draw: draw
  };
});
