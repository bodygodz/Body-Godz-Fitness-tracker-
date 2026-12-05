/* Message alerts: email + phone (Web Push) when your trainer or client
   messages you. The server (edge function notify-new-message) does the
   sending. This file holds the rules the page uses: can this device get
   phone alerts, what to tell iPhone users, and the default preferences. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.PushAlerts = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Public half of the VAPID pair. The private half stays in Supabase Vault.
  var VAPID_PUBLIC_KEY = "BFDd4f2rcAAz1RX096H93N5L46n0J4ZbVWH3R11GTZdN9z3Kos_JrtRhRQj9-M3oqyFDgSon2dFhkBU_d6RoihM";

  var COPY = {
    groupTitle: "Message alerts",
    email: "Email alerts",
    phone: "Phone alerts",
    enable: "Enable phone notifications",
    enabled: "Phone notifications are on for this device.",
    chatPrompt: "Get a phone alert when your trainer or client messages you.",
    notNow: "Not now",
    iosTip: "On iPhone, add the app to your Home Screen first: tap Share, then Add to Home Screen. Open it from there and turn on phone notifications.",
    denied: "Notifications are blocked for this app. Turn them on in your phone's Settings, then try again.",
    unsupported: "This browser can't show phone notifications. Email alerts still work.",
    failed: "Couldn't turn on phone notifications. Try again."
  };

  function defaultPrefs() {
    return { email_enabled: true, push_enabled: true, calls_enabled: true };
  }

  function normalizePrefs(raw) {
    var p = raw && typeof raw === "object" ? raw : {};
    return { email_enabled: p.email_enabled !== false, push_enabled: p.push_enabled !== false, calls_enabled: p.calls_enabled !== false };
  }

  function isIos(ua, maxTouchPoints) {
    var s = String(ua || "");
    if (/iPhone|iPad|iPod/i.test(s)) return true;
    // iPadOS 13+ reports itself as a Mac with touch.
    return /Macintosh/i.test(s) && Number(maxTouchPoints) > 1;
  }

  // env: { ua, maxTouchPoints, standalone, hasNotification, hasPushManager, hasServiceWorker, permission, subscribed }
  function pushState(env) {
    var e = env || {};
    var ios = isIos(e.ua, e.maxTouchPoints);
    if (ios && !e.standalone) return "ios-install";
    if (!e.hasServiceWorker || !e.hasPushManager || !e.hasNotification) return "unsupported";
    if (e.permission === "denied") return "denied";
    if (e.permission === "granted" && e.subscribed) return "on";
    return "ready";
  }

  function stateMessage(state) {
    if (state === "ios-install") return COPY.iosTip;
    if (state === "denied") return COPY.denied;
    if (state === "unsupported") return COPY.unsupported;
    if (state === "on") return COPY.enabled;
    return "";
  }

  // Show the chat prompt once, after the first message is sent or received,
  // unless phone alerts are already on or the person said "Not now".
  function shouldPromptInChat(input) {
    var i = input || {};
    if (!i.signedIn) return false;
    if (!(Number(i.messageCount) > 0)) return false;
    if (i.dismissed) return false;
    return i.state === "ready" || i.state === "ios-install";
  }

  function urlBase64ToUint8Array(base64String) {
    var s = String(base64String || "");
    var padding = "====".slice((s.length % 4) || 4);
    var b64 = (s + (padding === "====" ? "" : padding)).replace(/-/g, "+").replace(/_/g, "/");
    var raw = typeof atob === "function" ? atob(b64) : Buffer.from(b64, "base64").toString("binary");
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  // PushSubscription.toJSON() -> args for rpc cgf_save_push_subscription.
  function subscriptionArgs(json, ua) {
    var j = json || {};
    var keys = j.keys || {};
    if (!j.endpoint || !keys.p256dh || !keys.auth) return null;
    return { sub_endpoint: String(j.endpoint), sub_p256dh: String(keys.p256dh), sub_auth: String(keys.auth), sub_agent: String(ua || "").slice(0, 300) };
  }

  return {
    VAPID_PUBLIC_KEY: VAPID_PUBLIC_KEY,
    copy: COPY,
    defaultPrefs: defaultPrefs,
    normalizePrefs: normalizePrefs,
    isIos: isIos,
    pushState: pushState,
    stateMessage: stateMessage,
    shouldPromptInChat: shouldPromptInChat,
    urlBase64ToUint8Array: urlBase64ToUint8Array,
    subscriptionArgs: subscriptionArgs
  };
});
