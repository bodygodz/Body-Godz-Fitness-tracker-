// notify-new-message: email + phone push when a trainer or client sends a
// chat message, or starts a video call (public.video_calls insert, via the
// public.cgf_video_call_alert_hook trigger). Called by the public.cgf_message_alert_hook trigger on
// public.direct_messages (pg_net). Deployed with verify_jwt = false; the
// trigger proves itself with the x-cgf-hook header (a Vault secret).
//
// Secrets come from Supabase Vault through the service-role-only RPC
// public.cgf_message_alert_config(): resend_api_key, resend_from_email
// (optional), message_alert_hook_secret, vapid_public_key, vapid_private_key.
// If the VAPID pair is missing it is generated here once and stored with
// public.cgf_store_vapid_keys(); the private key never leaves Supabase.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected by Supabase.
//
// Always answers 200 to the trigger so pg_net does not hammer us on a
// provider failure. A failure never affects the message itself.

import webpush from "npm:web-push@3.6.7";
import {
  buildCallEmail,
  buildEmail,
  CALL_EMAIL_WINDOW_SECONDS,
  callChannelsFor,
  callPushPayload,
  channelsFor,
  missedPushPayload,
  nextRingAction,
  RING_FOR_MS,
  RING_INTERVAL_MS,
  DEFAULT_FROM,
  EMAIL_WINDOW_SECONDS,
  emailOk,
  isGone,
  oneLine,
  pushPayload,
  pushTopic,
  recipientFor,
  sameSecret,
  vapidFromJwk,
} from "./logic.mjs";

// Test mode may only email these inboxes (the assistant's own inbox).
const TEST_EMAILS = ["xkr9ft8j@mail.grokbot.com"];
const SUBJECT = "mailto:xkr9ft8j@mail.grokbot.com";

type Json = Record<string, unknown>;

function json(status: number, body: Json) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const base = String(Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
const serviceKey = String(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();

function svcHeaders(extra?: Record<string, string>) {
  return Object.assign({
    apikey: serviceKey,
    Authorization: "Bearer " + serviceKey,
    "Content-Type": "application/json",
    Accept: "application/json",
  }, extra || {});
}

async function rest(path: string, init?: RequestInit) {
  const res = await fetch(base + "/rest/v1/" + path, Object.assign({ headers: svcHeaders() }, init || {}));
  if (!res.ok) throw new Error("rest " + path.split("?")[0] + " " + res.status);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function rpc(name: string, args: Json) {
  return rest("rpc/" + name, { method: "POST", body: JSON.stringify(args) });
}

let cachedConfig: Json | null = null;
async function config(): Promise<Json> {
  if (cachedConfig) return cachedConfig;
  let cfg = (await rpc("cgf_message_alert_config", {})) as Json || {};
  if (!cfg.vapid_private_key || !cfg.vapid_public_key) {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = await crypto.subtle.exportKey("jwk", (pair as CryptoKeyPair).privateKey);
    const keys = vapidFromJwk(jwk);
    await rpc("cgf_store_vapid_keys", { p_public: keys.publicKey, p_private: keys.privateKey });
    cfg = (await rpc("cgf_message_alert_config", {})) as Json || {};
  }
  cachedConfig = cfg;
  return cfg;
}

async function sendEmail(cfg: Json, to: string, mail: { subject: string; html: string; text: string }) {
  const key = String(cfg.resend_api_key || "").trim();
  if (!key) return { sent: false, reason: "missing-resend-key" };
  const from = oneLine(cfg.resend_from_email, 320) || DEFAULT_FROM;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject: mail.subject, html: mail.html, text: mail.text }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    let detail = "";
    try { detail = oneLine((await res.json() as Json).message, 200); } catch (_e) { detail = ""; }
    console.error("message email failed", res.status, detail);
    return { sent: false, reason: "provider", status: res.status, detail };
  }
  return { sent: true };
}

type Sub = { id?: string; endpoint: string; keys: { p256dh: string; auth: string } };

async function sendPushes(cfg: Json, subs: Sub[], payload: Json, topic: string) {
  webpush.setVapidDetails(SUBJECT, String(cfg.vapid_public_key), String(cfg.vapid_private_key));
  const results: Json[] = [];
  for (const sub of subs) {
    try {
      const res = await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: sub.keys },
        JSON.stringify(payload),
        { TTL: 86400, topic, urgency: "high", timeout: 8000 },
      );
      results.push({ ok: true, status: res.statusCode });
    } catch (err) {
      const status = Number((err as { statusCode?: number }).statusCode) || 0;
      if (isGone(status) && sub.id) {
        try { await rest("push_subscriptions?id=eq." + sub.id, { method: "DELETE" }); } catch (_e) { /* ignore */ }
      }
      results.push({ ok: false, status, removed: isGone(status) && !!sub.id });
    }
  }
  return results;
}

async function handleMessage(record: Json) {
  const senderId = String(record.sender_id || "");
  const convoId = String(record.conversation_id || "");
  const body = String(record.body || "");
  if (!senderId || !convoId || !body.trim()) return { skipped: "bad-record" };

  const convos = await rest("conversations?select=trainer_id,client_id&id=eq." + convoId) as Json[];
  const who = recipientFor(convos && convos[0], senderId);
  if (!who || !who.id) return { skipped: "no-recipient" };

  const people = await rest("profiles?select=id,name,email&id=in.(" + senderId + "," + who.id + ")") as Json[];
  const sender = (people || []).find((p) => p.id === senderId) || {};
  const recipient = (people || []).find((p) => p.id === who.id) || {};
  const prefRows = await rest("message_alert_prefs?select=email_enabled,push_enabled&user_id=eq." + who.id) as Json[];
  const want = channelsFor(prefRows && prefRows[0]);
  const cfg = await config();
  const out: Json = { email: "off", push: "off" };

  if (want.email) {
    const to = String(recipient.email || "");
    if (!emailOk(to)) out.email = "no-address";
    else if (!(await rpc("cgf_claim_message_email", { p_sender: senderId, p_recipient: who.id, p_window_seconds: EMAIL_WINDOW_SECONDS }))) {
      out.email = "throttled";
    } else {
      const mail = buildEmail({ senderName: sender.name, senderRole: who.senderRole, recipientName: recipient.name, body });
      const sent = await sendEmail(cfg, to, mail);
      if (!sent.sent) {
        try { await rpc("cgf_release_message_email", { p_sender: senderId, p_recipient: who.id }); } catch (_e) { /* ignore */ }
      }
      out.email = sent.sent ? "sent" : sent;
    }
  }

  if (want.push) {
    const subs = await rest("push_subscriptions?select=id,endpoint,keys&user_id=eq." + who.id) as Sub[];
    if (!subs || !subs.length) out.push = "no-devices";
    else {
      const payload = pushPayload({ senderName: sender.name, senderRole: who.senderRole, body, conversationId: convoId });
      out.push = await sendPushes(cfg, subs, payload, pushTopic(convoId));
    }
  }
  return out;
}

async function handleCall(record: Json) {
  const callId = String(record.id || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(callId)) return { skipped: "bad-call" };
  // Re-read the row with the service role: trust the database, not the body.
  const calls = await rest("video_calls?select=id,conversation_id,caller_id,callee_id,status,created_at&id=eq." + callId) as Json[];
  const call = calls && calls[0];
  if (!call) return { skipped: "no-call" };
  if (call.status !== "ringing") return { skipped: "not-ringing" };
  const callerId = String(call.caller_id);
  const calleeId = String(call.callee_id);
  const convoId = String(call.conversation_id);
  const convos = await rest("conversations?select=trainer_id,client_id&id=eq." + convoId) as Json[];
  const who = recipientFor(convos && convos[0], callerId);
  if (!who || who.id !== calleeId) return { skipped: "not-a-pair" };

  const people = await rest("profiles?select=id,name,email&id=in.(" + callerId + "," + calleeId + ")") as Json[];
  const caller = (people || []).find((p) => p.id === callerId) || {};
  const callee = (people || []).find((p) => p.id === calleeId) || {};
  let prefRows: Json[] = [];
  try {
    prefRows = await rest("message_alert_prefs?select=email_enabled,push_enabled,calls_enabled&user_id=eq." + calleeId) as Json[];
  } catch (_e) {
    prefRows = await rest("message_alert_prefs?select=email_enabled,push_enabled&user_id=eq." + calleeId) as Json[];
  }
  const want = callChannelsFor(prefRows && prefRows[0]);
  const cfg = await config();
  const out: Json = { email: "off", push: "off" };

  if (want.push) {
    const subs = await rest("push_subscriptions?select=id,endpoint,keys&user_id=eq." + calleeId) as Sub[];
    if (!subs || !subs.length) out.push = "no-devices";
    else {
      const payload = callPushPayload({ callerName: caller.name, callerRole: who.senderRole, callId, conversationId: convoId });
      out.push = await sendPushes(cfg, subs, payload, pushTopic(convoId));
    }
  }

  if (want.email) {
    const to = String(callee.email || "");
    const since = new Date(Date.now() - CALL_EMAIL_WINDOW_SECONDS * 1000).toISOString();
    const recent = await rest("video_calls?select=id&caller_id=eq." + callerId + "&callee_id=eq." + calleeId
      + "&id=neq." + callId + "&created_at=gt." + encodeURIComponent(since) + "&limit=1") as Json[];
    if (!emailOk(to)) out.email = "no-address";
    else if (recent && recent.length) out.email = "throttled";
    else {
      const mail = buildCallEmail({ callerName: caller.name, callerRole: who.senderRole, recipientName: callee.name, callId });
      const sent = await sendEmail(cfg, to, mail);
      out.email = sent.sent ? "sent" : sent;
    }
  }

  // One ring loop per call. A retried hook does not start a second one.
  const claimed = await rpc("cgf_claim_call_ring", { p_call: callId });
  if (claimed) {
    out.ring = {
      callId, calleeId, convoId,
      callerName: caller.name, callerRole: who.senderRole,
      push: want.push,
    };
  } else {
    out.ring = "already";
  }
  return out;
}

async function callStillRinging(callId: string) {
  const calls = await rest("video_calls?select=id,status&id=eq." + callId) as Json[];
  const call = calls && calls[0];
  return !!(call && call.status === "ringing");
}

async function runRingLoop(job: Json, cfg: Json) {
  const callId = String(job.callId || "");
  const calleeId = String(job.calleeId || "");
  const convoId = String(job.convoId || "");
  if (!callId || !calleeId) return { skipped: "bad-ring" };
  const tick = { pushes: 0, missed: false, stopped: "" as string };
  let subs: Sub[] = [];
  if (job.push) {
    try { subs = await rest("push_subscriptions?select=id,endpoint,keys&user_id=eq." + calleeId) as Sub[]; }
    catch (_e) { subs = []; }
  }
  const ringPayload = callPushPayload({ callerName: job.callerName, callerRole: job.callerRole, callId, conversationId: convoId });
  for (let elapsed = RING_INTERVAL_MS; elapsed <= RING_FOR_MS; elapsed += RING_INTERVAL_MS) {
    await new Promise((resolve) => setTimeout(resolve, RING_INTERVAL_MS));
    if (!(await callStillRinging(callId))) {
      tick.stopped = "ended";
      return tick;
    }
    const action = nextRingAction(elapsed);
    if (action === "push") {
      if (subs && subs.length) {
        await sendPushes(cfg, subs, ringPayload, pushTopic(convoId));
        tick.pushes += 1;
      }
    } else if (action === "miss") {
      let status = "";
      try { status = String(await rpc("cgf_expire_ringing_call", { p_call: callId }) || ""); }
      catch (_e) { status = ""; }
      if (status === "missed" && subs && subs.length) {
        const payload = missedPushPayload({ callerName: job.callerName, callerRole: job.callerRole, callId, conversationId: convoId });
        await sendPushes(cfg, subs, payload, pushTopic(convoId));
        tick.missed = true;
      } else if (status && status !== "missed") {
        tick.stopped = status;
      }
    }
  }
  return tick;
}

function waitUntil(promise: Promise<unknown>) {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (rt && typeof rt.waitUntil === "function") rt.waitUntil(promise);
  else void promise;
}

// Secret-gated test hook: email only to TEST_EMAILS, push only to a
// supplied subscription (nothing is saved).
async function handleTest(p: Json) {
  const cfg = await config();
  const out: Json = { vapid_public_key: cfg.vapid_public_key || null };
  const to = String(p.to_email || "");
  if (to) {
    if (TEST_EMAILS.indexOf(to.toLowerCase()) < 0) out.email = "not-allowed";
    else out.email = await sendEmail(cfg, to, buildEmail({ senderName: p.sender_name, senderRole: "trainer", recipientName: p.recipient_name, body: String(p.body || "") }));
  }
  if (p.subscription && typeof p.subscription === "object") {
    const payload = pushPayload({ senderName: p.sender_name, senderRole: "trainer", body: String(p.body || ""), conversationId: "test" });
    out.push = await sendPushes(cfg, [p.subscription as Sub], payload, pushTopic("test"));
  }
  if (p.call_email_to) {
    const callTo = String(p.call_email_to || "");
    if (TEST_EMAILS.indexOf(callTo.toLowerCase()) < 0) out.call_email = "not-allowed";
    else out.call_email = await sendEmail(cfg, callTo, buildCallEmail({ callerName: p.sender_name, callerRole: "trainer", recipientName: p.recipient_name, callId: "00000000-0000-4000-8000-000000000000" }));
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "POST only" });
  let cfg: Json;
  try { cfg = await config(); } catch (_e) { return json(500, { error: "config" }); }
  if (!sameSecret(req.headers.get("x-cgf-hook"), String(cfg.hook_secret || ""))) return json(401, { error: "Unauthorized" });
  let payload: Json = {};
  try { payload = await req.json(); } catch (_e) { payload = {}; }
  try {
    if (payload.type === "TEST") return json(200, { ok: true, test: await handleTest(payload) });
    if (payload.type && payload.type !== "INSERT") return json(200, { skipped: "not-insert" });
    if (payload.table === "video_calls") {
      const rec = (payload.record && typeof payload.record === "object" ? payload.record : {}) as Json;
      const call = await handleCall(rec) as Json;
      if (call && call.ring && typeof call.ring === "object") {
        waitUntil(runRingLoop(call.ring as Json, cfg).catch((err) => {
          console.error("ring loop failed", String((err as Error).message || err));
        }));
      }
      return json(200, { ok: true, call });
    }
    if (payload.table && payload.table !== "direct_messages") return json(200, { skipped: "other-table" });
    const record = (payload.record && typeof payload.record === "object" ? payload.record : payload) as Json;
    return json(200, { ok: true, result: await handleMessage(record) });
  } catch (err) {
    console.error("notify-new-message failed", String((err as Error).message || err));
    return json(200, { ok: false, error: "internal" });
  }
});
