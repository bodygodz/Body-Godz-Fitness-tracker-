// Pure logic for notify-new-message. No Deno or network here, so
// `node --test` can check it (see message-alerts.test.mjs at the repo root).

export const APP_URL = "https://curlygurlfitness.app/";
export const CHAT_URL = APP_URL + "#coach";
export const PURPLE = "#8A7BB0";
export const DEFAULT_FROM = "Curly Gurl Fitness <onboarding@resend.dev>";
export const EMAIL_WINDOW_SECONDS = 600;

export function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function oneLine(value, max) {
  const text = String(value == null ? "" : value)
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)).trimEnd() + "\u2026";
}

export function preview(body, max) {
  return oneLine(body, max || 300);
}

export function emailOk(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || ""));
}

export function sameSecret(got, want) {
  const a = String(got || "");
  const b = String(want || "");
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// conversation: { trainer_id, client_id }. Returns who should be alerted.
export function recipientFor(conversation, senderId) {
  if (!conversation || !senderId) return null;
  if (conversation.trainer_id === senderId) return { id: conversation.client_id, role: "client", senderRole: "trainer" };
  if (conversation.client_id === senderId) return { id: conversation.trainer_id, role: "trainer", senderRole: "client" };
  return null;
}

export function senderLabel(name, senderRole) {
  const clean = oneLine(name, 80);
  if (clean) return clean;
  return senderRole === "trainer" ? "Your trainer" : "Your client";
}

// Missing row = both on.
export function channelsFor(prefs) {
  const p = prefs || {};
  return {
    email: p.email_enabled !== false,
    push: p.push_enabled !== false
  };
}

// Push services accept a Topic of up to 32 URL-safe chars. A conversation
// uuid without dashes is exactly 32 hex chars, so one chat = one topic and
// a newer push replaces an older undelivered one.
export function pushTopic(conversationId) {
  const t = String(conversationId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
  return t || "cgfchat";
}

export function pushPayload(input) {
  const convo = String(input.conversationId || "");
  return {
    title: senderLabel(input.senderName, input.senderRole),
    body: preview(input.body, 140),
    tag: "cgf-chat-" + convo,
    url: CHAT_URL,
    conversationId: convo
  };
}

export function buildEmail(input) {
  const from = senderLabel(input.senderName, input.senderRole);
  const hello = oneLine(input.recipientName, 80);
  const text = preview(input.body, 300);
  const subject = "New message from " + from;
  const link = input.link || CHAT_URL;
  const html = [
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    "<title>" + escapeHtml(subject) + "</title></head>",
    '<body style="margin:0;padding:0;background:#f4f1f8;font-family:Helvetica,Arial,sans-serif;color:#2b2536">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1f8;padding:24px 12px"><tr><td align="center">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 10px rgba(60,40,90,.08)">',
    '<tr><td style="background:' + PURPLE + ';padding:22px 28px;color:#ffffff;font-size:22px;font-weight:700;letter-spacing:.3px">Curly Gurl Fitness</td></tr>',
    '<tr><td style="padding:28px">',
    '<p style="margin:0 0 6px;font-size:15px;color:#6b6478">' + (hello ? "Hi " + escapeHtml(hello) + "," : "Hi,") + "</p>",
    '<p style="margin:0 0 18px;font-size:18px;font-weight:700">' + escapeHtml(from) + " sent you a message</p>",
    '<div style="border-left:4px solid ' + PURPLE + ';background:#f7f4fb;border-radius:8px;padding:14px 16px;font-size:15px;line-height:1.5;white-space:pre-wrap">' + escapeHtml(text) + "</div>",
    '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px"><tr><td style="background:' + PURPLE + ';border-radius:999px">',
    '<a href="' + escapeHtml(link) + '" style="display:inline-block;padding:13px 26px;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px">Open the chat</a>',
    "</td></tr></table>",
    "</td></tr>",
    '<tr><td style="padding:16px 28px 24px;font-size:12px;color:#8d869a;border-top:1px solid #eee8f3">You get this because email alerts are on. Turn them off in the app under Notifications.</td></tr>',
    "</table></td></tr></table></body></html>"
  ].join("");
  const plain = (hello ? "Hi " + hello + ",\n\n" : "") + from + " sent you a message on Curly Gurl Fitness:\n\n" + text
    + "\n\nOpen the chat: " + link + "\n\nTurn email alerts off in the app under Notifications.";
  return { subject: subject, html: html, text: plain };
}

// Push service said the subscription is gone.
export function isGone(status) {
  return status === 404 || status === 410;
}

// Raw P-256 key pair from a WebCrypto JWK, as web-push wants it (base64url).
export function vapidFromJwk(jwk) {
  const b64 = (s) => String(s || "").replace(/=+$/, "");
  const toBytes = (s) => Uint8Array.from(atob(b64(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64(s).length + 3) % 4)), (c) => c.charCodeAt(0));
  const x = toBytes(jwk.x);
  const y = toBytes(jwk.y);
  const pub = new Uint8Array(65);
  pub[0] = 4;
  pub.set(x, 1);
  pub.set(y, 33);
  let bin = "";
  for (const b of pub) bin += String.fromCharCode(b);
  const publicKey = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { publicKey: publicKey, privateKey: b64(jwk.d) };
}

// ---- Video calls --------------------------------------------------------
// One call email per caller -> callee every 2 minutes (redials ring the
// phone again, but do not flood the inbox).
export const CALL_EMAIL_WINDOW_SECONDS = 120;

// Call alerts follow the same Email / Phone switches, plus the Video calls
// switch. Missing row or missing column = on.
export function callChannelsFor(prefs) {
  const p = prefs || {};
  const calls = p.calls_enabled !== false;
  return {
    email: calls && p.email_enabled !== false,
    push: calls && p.push_enabled !== false
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function callLink(callId) {
  const id = String(callId || "");
  return UUID_RE.test(id) ? APP_URL + "?call=" + id + "#coach" : CHAT_URL;
}

export function callPushPayload(input) {
  const convo = String(input.conversationId || "");
  const who = senderLabel(input.callerName, input.callerRole);
  return {
    title: "Incoming video call",
    body: who + " is video calling you. Tap to join.",
    tag: "cgf-call-" + convo,
    url: callLink(input.callId),
    conversationId: convo,
    callId: String(input.callId || ""),
    kind: "call",
    requireInteraction: true
  };
}

export function buildCallEmail(input) {
  const from = senderLabel(input.callerName, input.callerRole);
  const hello = oneLine(input.recipientName, 80);
  const link = callLink(input.callId);
  const subject = from + " is video calling you";
  const html = [
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    "<title>" + escapeHtml(subject) + "</title></head>",
    '<body style="margin:0;padding:0;background:#f4f1f8;font-family:Helvetica,Arial,sans-serif;color:#2b2536">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1f8;padding:24px 12px"><tr><td align="center">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 10px rgba(60,40,90,.08)">',
    '<tr><td style="background:' + PURPLE + ';padding:22px 28px;color:#ffffff;font-size:22px;font-weight:700;letter-spacing:.3px">Curly Gurl Fitness</td></tr>',
    '<tr><td style="padding:28px">',
    '<p style="margin:0 0 6px;font-size:15px;color:#6b6478">' + (hello ? "Hi " + escapeHtml(hello) + "," : "Hi,") + "</p>",
    '<p style="margin:0 0 12px;font-size:18px;font-weight:700">' + escapeHtml(from) + " is video calling you</p>",
    '<p style="margin:0 0 4px;font-size:15px;line-height:1.5">Open the app to join. If you missed it, call back from your chat.</p>',
    '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px"><tr><td style="background:' + PURPLE + ';border-radius:999px">',
    '<a href="' + escapeHtml(link) + '" style="display:inline-block;padding:13px 26px;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px">Join the call</a>',
    "</td></tr></table>",
    "</td></tr>",
    '<tr><td style="padding:16px 28px 24px;font-size:12px;color:#8d869a;border-top:1px solid #eee8f3">You get this because call alerts are on. Turn them off in the app under Notifications.</td></tr>',
    "</table></td></tr></table></body></html>"
  ].join("");
  const plain = (hello ? "Hi " + hello + ",\n\n" : "") + from + " is video calling you on Curly Gurl Fitness.\n\nJoin the call: " + link
    + "\n\nIf you missed it, call back from your chat. Turn call alerts off in the app under Notifications.";
  return { subject: subject, html: html, text: plain };
}


// Phone "ring": re-send the same call push every 5 seconds for 30 seconds,
// then a final missed-call alert. Email is never part of the repeats.
export const RING_INTERVAL_MS = 5000;
export const RING_FOR_MS = 30000;

// elapsed is time since the first (t=0) alert.
//   5,10,15,20,25 -> another ring push
//   30            -> mark missed + missed-call push
//   past 30       -> stop (should not be called)
export function nextRingAction(elapsedMs) {
  const t = Number(elapsedMs) || 0;
  if (t < RING_INTERVAL_MS) return "wait";
  if (t < RING_FOR_MS) return "push";
  return "miss";
}

export function missedPushPayload(input) {
  const convo = String(input.conversationId || "");
  const who = senderLabel(input.callerName, input.callerRole);
  return {
    title: "Missed video call",
    body: who + " tried to video call you.",
    tag: "cgf-call-" + convo,
    url: callLink(input.callId),
    conversationId: convo,
    callId: String(input.callId || ""),
    kind: "missed",
    requireInteraction: false
  };
}
