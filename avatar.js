/* Profile photos.
   Decides initials, file checks, the square crop, and the storage path.
   The page uploads the file and paints the bubbles. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.Avatar = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var TARGET = 512;
  var MAX_BYTES = 8 * 1024 * 1024;
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var TYPES = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/heic": "heic",
    "image/heif": "heif"
  };
  var EXT = { jpg: 1, jpeg: 1, png: 1, webp: 1, gif: 1, heic: 1, heif: 1 };

  function initials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    var letters = [];
    var i;
    for (i = 0; i < parts.length; i++) {
      var ch = parts[i].charAt(0);
      if (/[A-Za-z0-9]/.test(ch)) letters.push(ch.toUpperCase());
    }
    if (!letters.length) return "";
    if (letters.length === 1) return letters[0];
    return letters[0] + letters[letters.length - 1];
  }

  function extOf(name) {
    var base = String(name || "").split(/[/\\]/).pop();
    var dot = base.lastIndexOf(".");
    if (dot < 0) return "";
    return base.slice(dot + 1).toLowerCase();
  }

  function fileProblem(file) {
    if (!file) return "Choose a photo";
    var size = Number(file.size);
    if (!size) return "Choose a photo";
    if (size > MAX_BYTES) return "That photo is over 8 MB";
    var type = String(file.type || "").toLowerCase();
    if (type === "image/svg+xml") return "Choose a JPEG, PNG, or WebP photo";
    if (type && !TYPES[type]) return "Choose a JPEG, PNG, or WebP photo";
    if (!type && !EXT[extOf(file.name)]) return "Choose a JPEG, PNG, or WebP photo";
    return "";
  }

  function squareCropBox(width, height) {
    var w = Math.max(0, Number(width) || 0);
    var h = Math.max(0, Number(height) || 0);
    var side = Math.min(w, h);
    return {
      sx: Math.max(0, Math.round((w - side) / 2)),
      sy: Math.max(0, Math.round((h - side) / 2)),
      side: side,
      edge: Math.max(1, Math.min(TARGET, side || TARGET))
    };
  }

  function outputType(blobType) {
    return String(blobType || "").toLowerCase() === "image/webp" ? "image/webp" : "image/jpeg";
  }

  function storageExt(mime) {
    return outputType(mime) === "image/webp" ? "webp" : "jpg";
  }

  function storagePath(userId, mime) {
    var id = String(userId || "").toLowerCase();
    if (!UUID_RE.test(id)) throw new Error("Sign in to save your photo.");
    return id + "/avatar." + storageExt(mime);
  }

  function ownsPath(userId, path) {
    var id = String(userId || "").toLowerCase();
    if (!UUID_RE.test(id)) return false;
    var name = String(path || "").replace(/^\/+/, "");
    return name === id + "/avatar.jpg" || name === id + "/avatar.webp";
  }

  function publicUrl(projectUrl, path) {
    var base = String(projectUrl || "").replace(/\/$/, "");
    var encoded = String(path || "").split("/").filter(Boolean).map(function (part) {
      return encodeURIComponent(part);
    }).join("/");
    return base + "/storage/v1/object/public/avatars/" + encoded;
  }

  function cacheBust(url, stamp) {
    var clean = String(url || "").replace(/([?&])v=[^&]*&?/g, function (all, sep, offset, text) {
      var rest = text.slice(offset + all.length);
      if (sep === "?" && rest && rest.charAt(0) !== "&") return "?";
      if (sep === "&" && rest) return "&";
      return "";
    }).replace(/[?&]$/, "");
    var v = stamp == null ? Date.now() : stamp;
    return clean + (clean.indexOf("?") >= 0 ? "&" : "?") + "v=" + encodeURIComponent(v);
  }

  function isPhoto(value) {
    if (typeof value !== "string" || !value) return false;
    if (value.indexOf("default-avatar.png") >= 0) return false;
    if (/^data:image\/(png|jpe?g|webp|gif);/i.test(value)) return true;
    return /^https?:\/\//i.test(value);
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch];
    });
  }

  function bubbleHtml(opts) {
    var options = opts || {};
    var size = Math.max(16, Math.min(160, Math.round(Number(options.size) || 36)));
    var name = options.name || "";
    var url = isPhoto(options.url) ? options.url : "";
    var label = initials(name);
    var style = "width:" + size + "px;height:" + size + "px";
    if (url) {
      return '<span class="pbubble" style="' + style + '"><img alt="" src="' + esc(url) + '"></span>';
    }
    return '<span class="pbubble pbubble-initials" style="' + style + '" aria-hidden="true">' + esc(label) + "</span>";
  }

  function encodeCanvas(canvas, done) {
    var jpeg = function () {
      canvas.toBlob(function (blob) { done(blob || null); }, "image/jpeg", 0.82);
    };
    try {
      canvas.toBlob(function (blob) {
        if (blob && blob.type === "image/webp" && blob.size) done(blob);
        else jpeg();
      }, "image/webp", 0.82);
    } catch (e) {
      jpeg();
    }
  }

  function prepare(file) {
    var problem = fileProblem(file);
    if (problem) return Promise.reject(new Error(problem));
    if (typeof document === "undefined") return Promise.reject(new Error("Could not read that photo"));
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () {
        var box = squareCropBox(img.naturalWidth || img.width, img.naturalHeight || img.height);
        var canvas = document.createElement("canvas");
        canvas.width = box.edge;
        canvas.height = box.edge;
        var ctx = canvas.getContext("2d");
        ctx.drawImage(img, box.sx, box.sy, box.side, box.side, 0, 0, box.edge, box.edge);
        URL.revokeObjectURL(url);
        encodeCanvas(canvas, function (blob) {
          if (!blob) reject(new Error("Could not read that photo"));
          else resolve({ blob: blob, type: outputType(blob.type) });
        });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("Could not read that photo. Try a JPEG or PNG."));
      };
      img.src = url;
    });
  }

  return {
    TARGET: TARGET,
    MAX_BYTES: MAX_BYTES,
    initials: initials,
    fileProblem: fileProblem,
    squareCropBox: squareCropBox,
    outputType: outputType,
    storageExt: storageExt,
    storagePath: storagePath,
    ownsPath: ownsPath,
    publicUrl: publicUrl,
    cacheBust: cacheBust,
    isPhoto: isPhoto,
    bubbleHtml: bubbleHtml,
    prepare: prepare
  };
});
