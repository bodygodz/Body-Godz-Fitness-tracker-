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

  function matrix(text, level) {
    var qrcode = getQr();
    if (typeof qrcode !== "function") throw new Error("QR library missing");
    var pick = level === "L" || level === "Q" || level === "H" ? level : "M";
    var qr = qrcode(0, pick);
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
    var m = matrix(text, options.level);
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

  // White disc, then a photo or initials, for a mark in the middle of a code.
  // Callers that cover modules use error correction H and must still scan.
  function drawCenterMark(canvas, opts) {
    var options = opts || {};
    var ctx = canvas.getContext("2d");
    if (!ctx) return null;
    var cx = canvas.width / 2;
    var cy = canvas.height / 2;
    var radius = Math.round(Math.min(canvas.width, canvas.height) * (options.ratio || 0.12));
    var pad = Math.max(8, Math.round(radius * 0.28));
    ctx.beginPath();
    ctx.arc(cx, cy, radius + pad, 0, Math.PI * 2);
    ctx.fillStyle = options.pad || "#FFFFFF";
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();
    var img = options.image;
    if (img && img.width) {
      var fit = Math.max((radius * 2) / img.width, (radius * 2) / img.height);
      var w = img.width * fit;
      var h = img.height * fit;
      ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
    } else {
      ctx.fillStyle = options.color || "#8A7BB0";
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
      ctx.fillStyle = options.text || "#FFFFFF";
      ctx.font = "700 " + Math.round(radius * 0.86) + "px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(options.initials || "").slice(0, 2), cx, cy + radius * 0.04);
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = options.color || "#8A7BB0";
    ctx.lineWidth = Math.max(3, Math.round(radius * 0.08));
    ctx.stroke();
    return { cx: cx, cy: cy, radius: radius };
  }

  return {
    LIGHT: LIGHT,
    DARK: DARK,
    matrix: matrix,
    draw: draw,
    drawCenterMark: drawCenterMark
  };
});
