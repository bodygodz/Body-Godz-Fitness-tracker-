const test = require("node:test");
const assert = require("node:assert");
const P = require("./push-alerts.js");

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36";
const full = { hasNotification: true, hasPushManager: true, hasServiceWorker: true };

test("prefs default on and only false turns one off", () => {
  assert.deepStrictEqual(P.normalizePrefs(null), { email_enabled: true, push_enabled: true, calls_enabled: true });
  assert.deepStrictEqual(P.normalizePrefs({ email_enabled: false }), { email_enabled: false, push_enabled: true, calls_enabled: true });
  assert.deepStrictEqual(P.normalizePrefs({ push_enabled: "no" }), { email_enabled: true, push_enabled: true, calls_enabled: true });
  assert.deepStrictEqual(P.normalizePrefs({ calls_enabled: false }), { email_enabled: true, push_enabled: true, calls_enabled: false });
});

test("iPhone in Safari gets the Add to Home Screen tip", () => {
  assert.strictEqual(P.pushState(Object.assign({ ua: IPHONE, standalone: false }, full)), "ios-install");
  assert.strictEqual(P.pushState({ ua: IPHONE, standalone: false }), "ios-install");
  assert.match(P.stateMessage("ios-install"), /Add to Home Screen/);
});

test("iPad that says it is a Mac counts as iOS", () => {
  assert.ok(P.isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5));
  assert.ok(!P.isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0));
});

test("home screen iPhone and Android can enable", () => {
  assert.strictEqual(P.pushState(Object.assign({ ua: IPHONE, standalone: true, permission: "default" }, full)), "ready");
  assert.strictEqual(P.pushState(Object.assign({ ua: ANDROID, permission: "default" }, full)), "ready");
  assert.strictEqual(P.pushState(Object.assign({ ua: ANDROID, permission: "granted", subscribed: true }, full)), "on");
  assert.strictEqual(P.pushState(Object.assign({ ua: ANDROID, permission: "granted", subscribed: false }, full)), "ready");
  assert.strictEqual(P.pushState(Object.assign({ ua: ANDROID, permission: "denied" }, full)), "denied");
  assert.strictEqual(P.pushState({ ua: ANDROID }), "unsupported");
});

test("chat prompt shows once after the first message", () => {
  assert.ok(P.shouldPromptInChat({ signedIn: true, messageCount: 1, state: "ready" }));
  assert.ok(P.shouldPromptInChat({ signedIn: true, messageCount: 3, state: "ios-install" }));
  assert.ok(!P.shouldPromptInChat({ signedIn: true, messageCount: 0, state: "ready" }));
  assert.ok(!P.shouldPromptInChat({ signedIn: true, messageCount: 2, state: "ready", dismissed: true }));
  assert.ok(!P.shouldPromptInChat({ signedIn: true, messageCount: 2, state: "on" }));
  assert.ok(!P.shouldPromptInChat({ signedIn: false, messageCount: 2, state: "ready" }));
  assert.ok(!P.shouldPromptInChat({ signedIn: true, messageCount: 2, state: "denied" }));
});

test("VAPID public key decodes to an uncompressed P-256 point", () => {
  const bytes = P.urlBase64ToUint8Array(P.VAPID_PUBLIC_KEY);
  assert.strictEqual(bytes.length, 65);
  assert.strictEqual(bytes[0], 4);
});

test("subscription args need endpoint and both keys", () => {
  assert.strictEqual(P.subscriptionArgs({ endpoint: "https://x" }), null);
  assert.deepStrictEqual(P.subscriptionArgs({ endpoint: "https://x", keys: { p256dh: "a", auth: "b" } }, "UA"), { sub_endpoint: "https://x", sub_p256dh: "a", sub_auth: "b", sub_agent: "UA" });
});
