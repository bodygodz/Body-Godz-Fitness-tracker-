// Rules for trainer-client video calls (video-call.js).
const test = require("node:test");
const assert = require("node:assert");
const V = require("./video-call.js");
const fs = require("node:fs");

const ID = "4d5c2a8e-1111-4222-8333-444455556666";

test("only the trainer and client of a conversation can call each other", () => {
  const pair = { trainerId: "t", clientAccountId: "c", conversationId: "convo" };
  assert.deepStrictEqual(V.peerFor(pair, "t"), { id: "c", myRole: "trainer", peerRole: "client" });
  assert.deepStrictEqual(V.peerFor(pair, "c"), { id: "t", myRole: "client", peerRole: "trainer" });
  assert.strictEqual(V.peerFor(pair, "someone-else"), null);
  assert.strictEqual(V.peerFor({ trainerId: "t", clientAccountId: "c" }, "t"), null);
  assert.strictEqual(V.peerFor(null, "t"), null);
});

test("status changes mirror cgf_set_call_status", () => {
  const ring = { caller_id: "a", callee_id: "b", status: "ringing" };
  assert.ok(V.canSetStatus("b", ring, "active"));
  assert.ok(V.canSetStatus("b", ring, "declined"));
  assert.ok(!V.canSetStatus("a", ring, "active"), "caller cannot answer for the callee");
  assert.ok(!V.canSetStatus("a", ring, "declined"));
  assert.ok(V.canSetStatus("a", ring, "cancelled"));
  assert.ok(!V.canSetStatus("b", ring, "cancelled"));
  assert.ok(V.canSetStatus("a", ring, "missed"));
  assert.ok(!V.canSetStatus("x", ring, "ended"), "outsiders change nothing");
  const live = { caller_id: "a", callee_id: "b", status: "active" };
  assert.ok(V.canSetStatus("a", live, "ended"));
  assert.ok(V.canSetStatus("b", live, "ended"));
  assert.ok(!V.canSetStatus("b", live, "ringing"));
  ["declined", "cancelled", "missed", "ended"].forEach((s) => {
    assert.ok(!V.canSetStatus("a", { caller_id: "a", callee_id: "b", status: s }, "active"), s + " is final");
  });
});

test("a call rings only for the callee and only for 30 seconds", () => {
  const now = Date.parse("2026-12-05T20:00:00Z");
  const call = { caller_id: "a", callee_id: "b", status: "ringing", created_at: "2026-12-05T19:59:40Z" };
  assert.ok(V.isLiveRing(call, "b", now));
  assert.ok(!V.isLiveRing(call, "a", now), "the caller does not ring");
  assert.ok(!V.isLiveRing(Object.assign({}, call, { status: "active" }), "b", now));
  assert.ok(!V.isLiveRing(Object.assign({}, call, { created_at: "2026-12-05T19:59:20Z" }), "b", now), "older than 30s");
  assert.ok(!V.isLiveRing(Object.assign({}, call, { created_at: "2026-12-05T19:59:00Z" }), "b", now));
  assert.ok(!V.isLiveRing(Object.assign({}, call, { created_at: "nope" }), "b", now));
});

test("private signaling topic is call:<uuid>, nothing else", () => {
  assert.strictEqual(V.topicFor(ID), "call:" + ID);
  assert.strictEqual(V.topicFor(ID.toUpperCase()), "call:" + ID);
  assert.strictEqual(V.topicFor("x' or 1=1"), "");
  assert.strictEqual(V.topicFor(""), "");
});

test("call links from push and email open the right call", () => {
  assert.strictEqual(V.callIdFromUrl("https://curlygurlfitness.app/?call=" + ID + "#coach"), ID);
  assert.strictEqual(V.callIdFromUrl("https://curlygurlfitness.app/#coach?call=" + ID), ID);
  assert.strictEqual(V.callIdFromUrl("./?call=" + ID + "#coach"), ID);
  assert.strictEqual(V.callIdFromUrl("https://curlygurlfitness.app/?call=<script>#coach"), "");
  assert.strictEqual(V.callIdFromUrl("https://curlygurlfitness.app/#coach"), "");
});

test("signaling messages are cleaned before the engine sees them", () => {
  assert.deepStrictEqual(V.cleanSignal({ type: "ready", from: "a", extra: 1 }), { type: "ready", from: "a" });
  assert.strictEqual(V.cleanSignal({ type: "offer", sdp: "" }), null);
  assert.strictEqual(V.cleanSignal({ type: "offer", sdp: "x".repeat(20001) }), null);
  assert.strictEqual(V.cleanSignal({ type: "eval", code: "1" }), null);
  assert.strictEqual(V.cleanSignal(null), null);
  const ice = V.cleanSignal({ type: "ice", candidate: { candidate: "candidate:1 1 udp 1 1.2.3.4 5 typ host", sdpMid: 0, sdpMLineIndex: "0", evil: true } });
  assert.deepStrictEqual(ice.candidate, { candidate: "candidate:1 1 udp 1 1.2.3.4 5 typ host", sdpMid: "0", sdpMLineIndex: 0 });
});

test("friendly copy for endings, errors and durations", () => {
  assert.strictEqual(V.endCopy("declined", false), "Call declined");
  assert.strictEqual(V.endCopy("missed", true), "No answer");
  assert.strictEqual(V.endCopy("ended", true), "Call ended");
  assert.strictEqual(V.fmtDuration(65000), "1:05");
  assert.strictEqual(V.fmtDuration(3723000), "1:02:03");
  assert.strictEqual(V.mediaErrorMessage({ name: "NotAllowedError" }), V.copy.noMedia);
  assert.strictEqual(V.mediaErrorMessage({ name: "NotReadableError" }), V.copy.inUse);
  assert.deepStrictEqual(V.support({ secure: false, hasMedia: true, hasRtc: true }).ok, false);
  assert.deepStrictEqual(V.support({ secure: true, hasMedia: true, hasRtc: true }).ok, true);
  assert.strictEqual(V.mediaConstraints("environment").video.facingMode, "environment");
});

test("STUN only, no account needed", () => {
  const urls = [].concat(...V.ICE_SERVERS.map((s) => [].concat(s.urls)));
  assert.ok(urls.length >= 2);
  urls.forEach((u) => assert.match(u, /^stun:/));
  V.ICE_SERVERS.forEach((s) => assert.ok(!s.credential));
});

test("engine: caller offers on ready, callee answers, ICE waits for the remote description", async () => {
  const log = [];
  class FakePC {
    constructor() { this.signalingState = "stable"; this.localDescription = null; this.remoteDescription = null; this.added = []; this.connectionState = "new"; }
    addTrack() {}
    async createOffer() { return { type: "offer", sdp: "OFFER" }; }
    async createAnswer() { return { type: "answer", sdp: "ANSWER" }; }
    async setLocalDescription(d) { this.localDescription = d; this.signalingState = d.type === "offer" ? "have-local-offer" : "stable"; }
    async setRemoteDescription(d) { this.remoteDescription = d; this.signalingState = d.type === "offer" ? "have-remote-offer" : "stable"; }
    async addIceCandidate(c) { this.added.push(c); }
    getSenders() { return []; }
    close() { log.push("closed"); }
  }
  const sentA = [], sentB = [];
  const a = new V.Engine({ role: "caller", send: (m) => sentA.push(m), RTCPeerConnection: FakePC });
  const b = new V.Engine({ role: "callee", send: (m) => sentB.push(m), RTCPeerConnection: FakePC });
  const cand = { candidate: "candidate:1 1 udp 1 1.2.3.4 5 typ host", sdpMid: "0", sdpMLineIndex: 0 };
  await b.handle({ type: "ice", candidate: cand });
  assert.strictEqual(b.pc.added.length, 0, "held until the offer arrives");
  await a.handle({ type: "ready" });
  assert.deepStrictEqual(sentA[0], { type: "offer", sdp: "OFFER" });
  await a.handle({ type: "ready" });
  assert.deepStrictEqual(sentA[1], { type: "offer", sdp: "OFFER" }, "a repeated ready re-sends the same offer");
  await b.handle(sentA[0]);
  assert.strictEqual(b.pc.added.length, 1, "held candidate applied");
  assert.deepStrictEqual(sentB[0], { type: "answer", sdp: "ANSWER" });
  await a.handle(sentB[0]);
  assert.strictEqual(a.pc.remoteDescription.sdp, "ANSWER");
  await a.handle({ type: "offer", sdp: "OTHER" });
  assert.strictEqual(a.pc.remoteDescription.sdp, "ANSWER", "the caller ignores offers");
  a.close(); b.close();
  assert.deepStrictEqual(log, ["closed", "closed"]);
  await a.handle({ type: "ready" });
  assert.strictEqual(sentA.length, 2, "a closed engine stays quiet");
});

test("page wiring: button in chat, banner, call screen, service worker v13", () => {
  const html = fs.readFileSync(__dirname + "/index.html", "utf8");
  assert.ok(html.includes('id="chatCall"'));
  assert.ok(html.includes('id="callRing"') && html.includes('id="callRingYes"') && html.includes('id="callRingNo"'));
  assert.ok(html.includes('id="rtcLayer"') && html.includes('id="rtcEnd"'));
  assert.ok(html.includes('id="callRingTone"') && html.includes("sounds/call-ring.wav"));
  assert.ok(html.includes("get-turn-credentials") && html.includes("loadIceServers"));
  assert.ok(html.includes('<script src="video-call.js?v=1"></script>'));
  assert.ok(html.includes("config:{private:true"), "signaling uses a private Realtime channel");
  assert.ok(!html.includes('sw.js?v=11"'));
  assert.ok(!html.includes('sw.js?v=12"'));
  assert.ok(html.includes('sw.js?v=13"'));
  const sw = fs.readFileSync(__dirname + "/sw.js", "utf8");
  assert.ok(sw.includes('"cgf-shell-v13"'));
  assert.ok(sw.includes("requireInteraction"));
});
