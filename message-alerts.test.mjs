// Checks the pure logic of supabase/functions/notify-new-message.
import test from "node:test";
import assert from "node:assert";
import * as L from "./supabase/functions/notify-new-message/logic.mjs";

test("email escapes HTML and caps the preview near 300 chars", () => {
  const body = "<script>alert(1)</script> & \"quotes\" " + "x".repeat(400);
  const mail = L.buildEmail({ senderName: "Kita <b>", senderRole: "trainer", recipientName: "Nic", body });
  assert.ok(!mail.html.includes("<script>"));
  assert.ok(mail.html.includes("&lt;script&gt;"));
  assert.ok(mail.html.includes("Kita &lt;b&gt;"));
  assert.ok(mail.html.includes(L.PURPLE));
  assert.ok(mail.html.includes('href="https://curlygurlfitness.app/#coach"'));
  assert.ok(mail.html.includes("Curly Gurl Fitness"));
  assert.strictEqual(mail.subject, "New message from Kita <b>");
  assert.ok(L.preview(body).length <= 300);
});

test("recipient is the other side of the conversation", () => {
  const c = { trainer_id: "t", client_id: "c" };
  assert.deepStrictEqual(L.recipientFor(c, "t"), { id: "c", role: "client", senderRole: "trainer" });
  assert.deepStrictEqual(L.recipientFor(c, "c"), { id: "t", role: "trainer", senderRole: "client" });
  assert.strictEqual(L.recipientFor(c, "someone-else"), null);
  assert.strictEqual(L.recipientFor(null, "t"), null);
});

test("missing name falls back to the role", () => {
  assert.strictEqual(L.senderLabel("", "trainer"), "Your trainer");
  assert.strictEqual(L.senderLabel(null, "client"), "Your client");
});

test("prefs default to on", () => {
  assert.deepStrictEqual(L.channelsFor(undefined), { email: true, push: true });
  assert.deepStrictEqual(L.channelsFor({ email_enabled: false, push_enabled: true }), { email: false, push: true });
  assert.deepStrictEqual(L.channelsFor({ push_enabled: false }), { email: true, push: false });
});

test("push collapses per conversation", () => {
  const id = "4d5c2a8e-1111-2222-3333-444455556666";
  const p = L.pushPayload({ senderName: "Kita", senderRole: "trainer", body: "hello  there", conversationId: id });
  assert.strictEqual(p.title, "Kita");
  assert.strictEqual(p.body, "hello there");
  assert.strictEqual(p.tag, "cgf-chat-" + id);
  assert.strictEqual(p.url, L.CHAT_URL);
  assert.strictEqual(L.pushTopic(id).length, 32);
  assert.match(L.pushTopic(id), /^[A-Za-z0-9_-]+$/);
});

test("404 and 410 mean the phone unsubscribed", () => {
  assert.ok(L.isGone(404) && L.isGone(410));
  assert.ok(!L.isGone(429) && !L.isGone(500) && !L.isGone(201));
});

test("hook secret check is exact", () => {
  assert.ok(L.sameSecret("abc", "abc"));
  assert.ok(!L.sameSecret("abd", "abc"));
  assert.ok(!L.sameSecret("", ""));
});

test("VAPID keys from a WebCrypto JWK", async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const k = L.vapidFromJwk(jwk);
  assert.strictEqual(Buffer.from(k.publicKey, "base64url").length, 65);
  assert.strictEqual(Buffer.from(k.privateKey, "base64url").length, 32);
});

test("call alerts follow Email / Phone and the Video calls switch", () => {
  assert.deepStrictEqual(L.callChannelsFor(undefined), { email: true, push: true });
  assert.deepStrictEqual(L.callChannelsFor({ calls_enabled: false }), { email: false, push: false });
  assert.deepStrictEqual(L.callChannelsFor({ email_enabled: false, calls_enabled: true }), { email: false, push: true });
  assert.deepStrictEqual(L.callChannelsFor({ push_enabled: false }), { email: true, push: false });
});

test("call push opens the call and stays on screen", () => {
  const id = "4d5c2a8e-1111-4222-8333-444455556666";
  const p = L.callPushPayload({ callerName: "Kita", callerRole: "trainer", callId: id, conversationId: "c1" });
  assert.strictEqual(p.title, "Incoming video call");
  assert.strictEqual(p.body, "Kita is video calling you. Tap to join.");
  assert.strictEqual(p.url, "https://curlygurlfitness.app/?call=" + id + "#coach");
  assert.strictEqual(p.kind, "call");
  assert.strictEqual(p.requireInteraction, true);
  assert.strictEqual(L.callLink("not-a-uuid"), L.CHAT_URL);
});

test("call email escapes names and links to the call", () => {
  const id = "4d5c2a8e-1111-4222-8333-444455556666";
  const mail = L.buildCallEmail({ callerName: "Kita <b>", callerRole: "trainer", recipientName: "Nic", callId: id });
  assert.strictEqual(mail.subject, "Kita <b> is video calling you");
  assert.ok(!mail.html.includes("Kita <b>"));
  assert.ok(mail.html.includes("Kita &lt;b&gt;"));
  assert.ok(mail.html.includes("?call=" + id + "#coach"));
  assert.ok(mail.html.includes(L.PURPLE));
  assert.ok(mail.text.includes("Join the call"));
});

test("the phone re-rings every 5 seconds for 30 seconds, then a missed-call alert", () => {
  assert.strictEqual(L.nextRingAction(0), "wait");
  assert.strictEqual(L.nextRingAction(4999), "wait");
  [5, 10, 15, 20, 25].forEach((s) => assert.strictEqual(L.nextRingAction(s * 1000), "push", String(s)));
  assert.strictEqual(L.nextRingAction(L.RING_FOR_MS), "miss");
  assert.strictEqual(L.nextRingAction(L.RING_FOR_MS + 1), "miss");
});

test("the missed-call push replaces the ringing one and is a one-shot", () => {
  const id = "4d5c2a8e-1111-4222-8333-444455556666";
  const p = L.missedPushPayload({ callerName: "Kita", callerRole: "trainer", callId: id, conversationId: "c1" });
  const ring = L.callPushPayload({ callerName: "Kita", callerRole: "trainer", callId: id, conversationId: "c1" });
  assert.strictEqual(p.title, "Missed video call");
  assert.strictEqual(p.body, "Kita tried to video call you.");
  assert.strictEqual(p.tag, ring.tag, "same tag, so it replaces the ringing alert");
  assert.strictEqual(p.kind, "missed");
  assert.strictEqual(p.requireInteraction, false);
});
