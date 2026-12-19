/* In-app update prompt: when a new version is deployed, show
   "New version available, tap to refresh" instead of sending a new link.
   Each deploy must bump version.json, CGF_VERSION in index.html,
   sw.js?v, and CGF_SHELL together. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AppUpdate = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VERSION = "17";
  var CHECK_MS = 6 * 60 * 1000;
  var STORAGE_KEY = "cgf-updated";
  var COPY = { message: "New version available, tap to refresh" };
  var CALL_IDS = ["rtcLayer", "callLayer", "callRing"];

  function isCallActive(doc) {
    if (!doc || !doc.getElementById) return false;
    for (var i = 0; i < CALL_IDS.length; i++) {
      var el = doc.getElementById(CALL_IDS[i]);
      if (el && !el.hidden) return true;
    }
    return false;
  }

  function alreadyReloaded(storage, version) {
    if (!storage || version == null || version === "") return false;
    try {
      return storage.getItem(STORAGE_KEY) === String(version);
    } catch (err) {
      return false;
    }
  }

  function refreshUrl(loc, version) {
    var path = (loc && loc.pathname) || "./";
    var hash = (loc && loc.hash) || "";
    var params = new URLSearchParams((loc && loc.search) || "");
    params.set("v", String(version));
    return path + "?" + params.toString() + hash;
  }

  // Returns "show", "defer" (update ready, but a video call is in progress), or "no".
  function shouldOfferUpdate(state) {
    state = state || {};
    var remote = state.remoteVersion ? String(state.remoteVersion) : "";
    var local = state.localVersion ? String(state.localVersion) : "";
    var reloadedFor = state.reloadedFor ? String(state.reloadedFor) : "";
    var hasUpdate = false;
    if (state.source === "sw") {
      hasUpdate = !!state.hasController;
    } else if (state.source === "version") {
      hasUpdate = !!(remote && local && remote !== local);
    } else {
      hasUpdate = !!state.hasController || !!(remote && local && remote !== local);
    }
    if (!hasUpdate) return "no";
    if (reloadedFor) {
      if (remote && reloadedFor === remote) return "no";
      if (!remote) return "no";
    }
    if (state.inCall) return "defer";
    return "show";
  }

  function start(options) {
    var opts = options || {};
    var version = opts.version || VERSION;
    var swUrl = opts.swUrl || ("sw.js?v=" + version);
    var versionPath = opts.versionUrl || "version.json";
    var nav = opts.navigator || (typeof navigator !== "undefined" ? navigator : null);
    var doc = opts.document || (typeof document !== "undefined" ? document : null);
    var win = opts.window || (typeof window !== "undefined" ? window : null);
    var storage = opts.sessionStorage;
    if (!storage && win) {
      try { storage = win.sessionStorage; } catch (err) { storage = null; }
    }
    var fetchFn = opts.fetch || (typeof fetch === "function" ? fetch : null);
    var checkMs = opts.checkMs || CHECK_MS;
    var setIntervalFn = opts.setInterval || (typeof setInterval === "function" ? setInterval : function () { return 0; });
    var clearIntervalFn = opts.clearInterval || (typeof clearInterval === "function" ? clearInterval : function () {});
    var pending = false;
    var pendingVersion = null;
    var registration = null;
    var firstInstall = null;
    var controlledAtStart = !!(nav && nav.serviceWorker && nav.serviceWorker.controller);
    var timer = 0;
    var observer = null;

    function inCall() {
      if (typeof opts.isInCall === "function") return !!opts.isInCall();
      return isCallActive(doc);
    }

    function reloadedFor() {
      if (!storage) return "";
      try { return storage.getItem(STORAGE_KEY) || ""; } catch (err) { return ""; }
    }

    function banner() {
      if (!doc) return null;
      var el = doc.getElementById("updateBar");
      if (el) return el;
      if (!doc.createElement) return null;
      el = doc.createElement("button");
      el.type = "button";
      el.id = "updateBar";
      el.className = "updatebar";
      el.textContent = COPY.message;
      el.hidden = true;
      (doc.body || doc.documentElement).appendChild(el);
      return el;
    }

    function reveal() {
      var el = banner();
      if (!el) return;
      el.hidden = false;
      el.textContent = COPY.message;
    }

    function conceal() {
      var el = doc && doc.getElementById("updateBar");
      if (el) el.hidden = true;
    }

    function offer(source, remoteV) {
      if (remoteV) pendingVersion = String(remoteV);
      var decision = shouldOfferUpdate({
        source: source,
        hasController: !!(nav && nav.serviceWorker && nav.serviceWorker.controller),
        localVersion: version,
        remoteVersion: pendingVersion,
        reloadedFor: reloadedFor(),
        inCall: inCall()
      });
      if (decision === "no") return decision;
      pending = true;
      if (decision === "show") reveal();
      else conceal();
      return decision;
    }

    function onTap() {
      if (inCall()) return;
      var v = pendingVersion || version;
      try { if (storage) storage.setItem(STORAGE_KEY, String(v)); } catch (err) {}
      if (!win || !win.location || typeof win.location.replace !== "function") return;
      win.location.replace(refreshUrl(win.location, v));
    }

    function bindBanner() {
      var el = banner();
      if (!el || el.getAttribute("data-cgf-update-bound")) return;
      el.addEventListener("click", onTap);
      el.setAttribute("data-cgf-update-bound", "1");
    }

    function checkVersion() {
      if (!fetchFn) return Promise.resolve();
      var url = versionPath + (versionPath.indexOf("?") >= 0 ? "&" : "?") + "t=" + Date.now();
      return Promise.resolve(fetchFn(url, { cache: "no-store" })).then(function (res) {
        if (!res || !res.ok) return null;
        return res.json();
      }).then(function (data) {
        if (data && data.v && String(data.v) !== String(version)) offer("version", String(data.v));
      }).catch(function () {});
    }

    function checkUpdates() {
      if (registration && typeof registration.update === "function") {
        try { Promise.resolve(registration.update()).catch(function () {}); } catch (err) {}
      }
      checkVersion();
      if (pending) offer(pendingVersion ? "version" : "sw", pendingVersion);
    }

    function onVisible() {
      if (doc && doc.visibilityState && doc.visibilityState !== "visible") return;
      checkUpdates();
    }

    if (nav && nav.serviceWorker && typeof nav.serviceWorker.register === "function") {
      Promise.resolve(nav.serviceWorker.register(swUrl)).then(function (reg) {
        registration = reg;
        if (!reg) return;
        // The first worker to install on a page that had none is not an
        // update, so it must not show the banner on a first visit.
        if (reg.active && !nav.serviceWorker.controller) firstInstall = reg.active;
        if (reg.waiting && nav.serviceWorker.controller) offer("sw", pendingVersion);
        if (typeof reg.addEventListener === "function") {
          reg.addEventListener("updatefound", function () {
            var worker = reg.installing;
            if (!worker || typeof worker.addEventListener !== "function") return;
            if (!controlledAtStart && !firstInstall) {
              firstInstall = worker;
              return;
            }
            if (worker === firstInstall) return;
            worker.addEventListener("statechange", function () {
              if ((worker.state === "installed" || worker.state === "activated") && nav.serviceWorker.controller) {
                offer("sw", pendingVersion);
              }
            });
          });
        }
      }).catch(function () {});
    }

    if (doc && doc.addEventListener) doc.addEventListener("visibilitychange", onVisible);
    if (win && win.addEventListener) win.addEventListener("focus", onVisible);
    timer = setIntervalFn(function () {
      if (!doc || !doc.visibilityState || doc.visibilityState === "visible") checkUpdates();
    }, checkMs);

    if (doc && typeof MutationObserver === "function") {
      observer = new MutationObserver(function () {
        if (pending) offer(pendingVersion ? "version" : "sw", pendingVersion);
      });
      for (var i = 0; i < CALL_IDS.length; i++) {
        var callEl = doc.getElementById(CALL_IDS[i]);
        if (callEl) observer.observe(callEl, { attributes: true, attributeFilter: ["hidden"] });
      }
    }

    bindBanner();
    checkVersion();

    return {
      checkVersion: checkVersion,
      checkUpdates: checkUpdates,
      offer: offer,
      onTap: onTap,
      stop: function () {
        if (timer) clearIntervalFn(timer);
        if (observer) observer.disconnect();
      }
    };
  }

  return {
    VERSION: VERSION,
    CHECK_MS: CHECK_MS,
    STORAGE_KEY: STORAGE_KEY,
    COPY: COPY,
    CALL_IDS: CALL_IDS,
    isCallActive: isCallActive,
    alreadyReloaded: alreadyReloaded,
    refreshUrl: refreshUrl,
    shouldOfferUpdate: shouldOfferUpdate,
    start: start
  };
});
