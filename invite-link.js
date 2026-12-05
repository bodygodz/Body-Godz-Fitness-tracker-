/* Invite links and invite codes.
   Pure helpers for the trainer Share/Copy message and the client ?join=CODE link.
   This file does not read meals, workouts, or the starter week. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.InviteLink = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  var CODE_LENGTH = 8;
  var PENDING_MS = 14 * 24 * 60 * 60 * 1000;
  var APP_HOME = "https://curlygurlfitness.app/";
  var LINK_VERSION = "5";

  function normalizeInviteCode(raw) {
    return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  function inviteCodeFromSearch(search) {
    var q = new URLSearchParams(String(search || "").replace(/^\?/, ""));
    var raw = q.get("join");
    if (raw == null) return "";
    var code = normalizeInviteCode(raw);
    return code.length >= 4 ? code : "";
  }

  function appRootUrl(pageUrl) {
    var url = new URL(pageUrl || APP_HOME, APP_HOME);
    url.hash = "";
    url.search = "";
    if (/\.html?$/i.test(url.pathname)) url.pathname = url.pathname.replace(/[^/]+$/, "");
    if (!url.pathname.endsWith("/")) url.pathname += "/";
    return url.toString();
  }

  function inviteJoinUrl(code, pageUrl) {
    var clean = normalizeInviteCode(code);
    var url = new URL(appRootUrl(pageUrl));
    if (clean) url.searchParams.set("join", clean);
    url.searchParams.set("v", LINK_VERSION);
    return url.toString();
  }

  function inviteShareText() {
    return "Join your trainer on Curly Gurl Fitness";
  }

  function inviteShareMessage(code, pageUrl) {
    return inviteShareText() + "\n" + inviteJoinUrl(code, pageUrl);
  }

  function sharePayload(code, pageUrl) {
    // One link, inside text only. Share targets append a separate `url`
    // field onto the message, which produced a second link.
    return {
      title: "Curly Gurl Fitness",
      text: inviteShareMessage(code, pageUrl)
    };
  }

  // iOS reads `&body=`. Android, Windows Phone Link, and macOS Messages
  // read the query after `?`. `?&body=` is the form that keeps the
  // prefilled text on all of them. The leading + on the number stays literal.
  var SMS_BODY_JOIN = "?&body=";

  function usDigits(raw) {
    return String(raw || "").replace(/\D/g, "");
  }

  function nationalUsDigits(raw) {
    var d = usDigits(raw);
    if (d.charAt(0) === "1") d = d.slice(1);
    return d.length > 10 ? d.slice(0, 10) : d;
  }

  function formatUsPhone(raw) {
    var all = usDigits(raw);
    var d = nationalUsDigits(raw);
    if (!d) return all.charAt(0) === "1" ? "+1 " : "";
    if (d.length < 4) return "(" + d;
    if (d.length < 7) return "(" + d.slice(0, 3) + ") " + d.slice(3);
    return "(" + d.slice(0, 3) + ") " + d.slice(3, 6) + "-" + d.slice(6);
  }

  function usPhoneError(raw) {
    var d = usDigits(raw);
    if (!d) return "Enter a US phone number.";
    if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
    if (d.length !== 10) return "Enter a 10-digit US phone number.";
    var area = d.slice(0, 3);
    var exchange = d.slice(3, 6);
    if (area.charAt(0) < "2" || exchange.charAt(0) < "2") return "Enter a valid US phone number.";
    if (area.charAt(1) === "1" && area.charAt(2) === "1") return "Enter a valid US phone number.";
    if (exchange.charAt(1) === "1" && exchange.charAt(2) === "1") return "Enter a valid US phone number.";
    return "";
  }

  function usPhoneE164(raw) {
    if (usPhoneError(raw)) return "";
    return "+1" + nationalUsDigits(raw);
  }

  function smsInviteHref(phone, code, pageUrl) {
    var e164 = usPhoneE164(phone);
    if (!e164) return "";
    return "sms:" + e164 + SMS_BODY_JOIN + encodeURIComponent(inviteShareMessage(code, pageUrl));
  }

  function randomBytes(n) {
    var out = new Uint8Array(n);
    var cryptoObj = typeof crypto !== "undefined" && crypto.getRandomValues ? crypto : null;
    if (cryptoObj) cryptoObj.getRandomValues(out);
    else {
      var i;
      for (i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
    }
    return out;
  }

  function makeInviteCode(bytes) {
    var raw = bytes && bytes.length >= CODE_LENGTH ? bytes : randomBytes(CODE_LENGTH);
    var out = "";
    var i;
    for (i = 0; i < CODE_LENGTH; i++) out += ALPHABET[raw[i] % ALPHABET.length];
    return out;
  }

  function freshInviteCode(used) {
    var blocked = {};
    var list = [];
    if (used && typeof used.forEach === "function") used.forEach(function (code) { list.push(code); });
    else if (Array.isArray(used)) list = used;
    else if (used && typeof used === "object") list = Object.keys(used);
    var n;
    for (n = 0; n < list.length; n++) blocked[normalizeInviteCode(list[n])] = 1;
    var i;
    var code = "";
    for (i = 0; i < 24; i++) {
      code = makeInviteCode();
      if (!blocked[code]) return code;
    }
    return code;
  }

  function isDuplicateError(err) {
    if (!err) return false;
    if (String(err.code) === "23505") return true;
    return /duplicate|unique/i.test(String(err.message || ""));
  }

  function isMissingRpc(err) {
    if (!err) return false;
    if (err.code === "missing" || err.code === "PGRST202") return true;
    return /could not find the function|schema cache|PGRST202/i.test(String(err.message || ""));
  }

  function joinDecision(input) {
    var role = input && input.role;
    var callerId = String(input && input.callerId || "");
    var trainerId = String(input && input.trainerId || "");
    var trainerRole = input && input.trainerRole || "";
    var linkedTrainerId = String(input && input.linkedTrainerId || "");
    var claimedBy = String(input && input.claimedBy || "");
    var code = normalizeInviteCode(input && input.code);
    if (role === "trainer") {
      return { ok: false, code: "trainer", message: "This invite is for a client account." };
    }
    if (role && role !== "client") {
      return { ok: false, code: "not-client", message: "This invite is for a client account." };
    }
    if (code.length < 4) {
      return { ok: false, code: "invalid", message: "That invite link is not valid. Ask your trainer for a new one." };
    }
    if (trainerId && callerId && trainerId === callerId) {
      return { ok: false, code: "self", message: "You cannot use your own invite." };
    }
    if (trainerRole && trainerRole !== "trainer") {
      return { ok: false, code: "invalid", message: "That invite link is not valid. Ask your trainer for a new one." };
    }
    if (linkedTrainerId && trainerId && linkedTrainerId !== trainerId) {
      return { ok: false, code: "already", message: "You are already connected to a trainer." };
    }
    if (claimedBy && callerId && claimedBy !== callerId) {
      return { ok: false, code: "used", message: "That invite was already used. Ask your trainer for a new link." };
    }
    return { ok: true, code: "ok", message: "" };
  }

  function pendingFor(stored, email, now) {
    if (!stored || typeof stored !== "object") return "";
    var code = normalizeInviteCode(stored.code);
    if (code.length < 4) return "";
    var at = Number(stored.at);
    var clock = Number(now) || Date.now();
    if (at && clock - at > PENDING_MS) return "";
    var bound = String(stored.email || "").trim().toLowerCase();
    var want = String(email || "").trim().toLowerCase();
    if (bound && want && bound !== want) return "";
    return code;
  }

  return {
    ALPHABET: ALPHABET,
    CODE_LENGTH: CODE_LENGTH,
    PENDING_MS: PENDING_MS,
    APP_HOME: APP_HOME,
    LINK_VERSION: LINK_VERSION,
    normalizeInviteCode: normalizeInviteCode,
    inviteCodeFromSearch: inviteCodeFromSearch,
    appRootUrl: appRootUrl,
    inviteJoinUrl: inviteJoinUrl,
    inviteShareText: inviteShareText,
    inviteShareMessage: inviteShareMessage,
    sharePayload: sharePayload,
    SMS_BODY_JOIN: SMS_BODY_JOIN,
    formatUsPhone: formatUsPhone,
    usPhoneError: usPhoneError,
    usPhoneE164: usPhoneE164,
    smsInviteHref: smsInviteHref,
    makeInviteCode: makeInviteCode,
    freshInviteCode: freshInviteCode,
    isDuplicateError: isDuplicateError,
    isMissingRpc: isMissingRpc,
    joinDecision: joinDecision,
    pendingFor: pendingFor
  };
});
