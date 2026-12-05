import test from "node:test";
import assert from "node:assert";
import * as T from "./supabase/functions/get-turn-credentials/logic.mjs";

const ID = "4d5c2a8e-1111-4222-8333-444455556666";
const now = Date.parse("2026-12-05T20:00:00Z");
const live = { caller_id: "a", callee_id: "b", status: "ringing", created_at: "2026-12-05T19:59:40Z" };

test("only the two people on a live call can mint TURN credentials", () => {
  assert.ok(T.canMintFor(live, "a", now));
  assert.ok(T.canMintFor(Object.assign({}, live, { status: "active" }), "b", now));
  assert.ok(!T.canMintFor(live, "outsider", now));
  assert.ok(!T.canMintFor(Object.assign({}, live, { status: "ended" }), "a", now));
  assert.ok(!T.canMintFor(Object.assign({}, live, { created_at: "2026-12-05T10:00:00Z" }), "a", now));
  assert.ok(!T.canMintFor(null, "a", now));
});

test("missing TURN secrets fall back to public STUN", () => {
  assert.ok(!T.hasTurnSecrets({}));
  assert.ok(!T.hasTurnSecrets({ turn_key_id: "x" }));
  assert.ok(T.hasTurnSecrets({ turn_key_id: "x", turn_key_secret: "y" }));
  const stun = T.stunFallback();
  const urls = [].concat(...stun.map((s) => [].concat(s.urls)));
  urls.forEach((u) => assert.match(u, /^stun:/));
});

test("Cloudflare ICE servers are cleaned before they reach the browser", () => {
  const good = T.iceFromCloudflare({
    iceServers: [
      { urls: ["stun:stun.cloudflare.com:3478", "javascript:alert(1)"] },
      { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "c" },
      { urls: "http://evil.example", username: "x", credential: "y" }
    ]
  });
  assert.deepStrictEqual(good[0].urls, "stun:stun.cloudflare.com:3478");
  assert.ok(good[1].urls.includes("turn:turn.cloudflare.com:3478?transport=udp"));
  assert.strictEqual(good[1].username, "u");
  assert.strictEqual(good.length, 2);
  assert.strictEqual(T.iceFromCloudflare({ iceServers: [] }), null);
  assert.ok(T.iceUrlFor("abc_KEY-1").includes("/abc_KEY-1/credentials/generate-ice-servers"));
  assert.strictEqual(T.iceUrlFor("../x"), "");
});

test("a call id has to be a uuid", () => {
  assert.ok(T.isUuid(ID));
  assert.ok(!T.isUuid("nope"));
});
