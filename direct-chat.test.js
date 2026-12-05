const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const DirectChat = require("./direct-chat.js");

const CLIENT = "e85d767e-fb45-40fa-bf87-19480a7e77f9";

test("a client with no trainer is told to connect first", function () {
  const state = DirectChat.chatState({ role: "client", linked: false });
  assert.equal(state.ok, false);
  assert.equal(state.code, "client-unlinked");
  assert.match(state.message, /Connect with your trainer first/);
});

test("two trainers cannot open a chat", function () {
  const state = DirectChat.chatState({ role: "trainer", linked: false, partnerRole: "trainer" });
  assert.equal(state.ok, false);
  assert.equal(state.code, "trainer-trainer");
  assert.match(state.message, /not other trainers/);
});

test("a trainer with no clients is told to add a client", function () {
  const state = DirectChat.chatState({ role: "trainer", linked: false });
  assert.equal(state.ok, false);
  assert.equal(state.code, "trainer-none");
  assert.match(state.message, /no client is connected/);
  assert.match(state.message, /not other trainers/);
});

test("a linked trainer and client can chat", function () {
  assert.equal(DirectChat.chatState({ role: "trainer", linked: true, partnerRole: "client" }).ok, true);
  assert.equal(DirectChat.chatState({ role: "client", linked: true, partnerRole: "trainer" }).ok, true);
});

test("messages are trimmed and empty text is refused", function () {
  assert.equal(DirectChat.cleanMessage("  hello   there ").body, "hello there");
  assert.equal(DirectChat.cleanMessage("   ").ok, false);
  assert.equal(DirectChat.cleanMessage("x".repeat(4000)).body.length, 2000);
});

test("video files keep the 50 MB and video type limits", function () {
  assert.equal(DirectChat.videoProblem({ size: 10, type: "video/mp4", name: "a.mp4" }), "");
  assert.equal(DirectChat.videoProblem({ size: 10, type: "video/quicktime", name: "a.mov" }), "");
  assert.match(DirectChat.videoProblem({ size: 51 * 1024 * 1024, type: "video/mp4", name: "a.mp4" }), /50 MB/);
  assert.match(DirectChat.videoProblem({ size: 10, type: "image/jpeg", name: "a.jpg" }), /video file/);
  assert.equal(DirectChat.videoProblem({ size: 10, type: "", name: "clip.mov" }), "");
  assert.equal(DirectChat.videoProblem({ size: 10, type: "application/octet-stream", name: "clip.mp4" }), "");
  assert.match(DirectChat.videoProblem({ size: 10, type: "application/octet-stream", name: "page.html" }), /video file/);
  assert.equal(DirectChat.uploadContentType({ type: "application/octet-stream", name: "clip.MOV" }), "video/quicktime");
  assert.equal(DirectChat.uploadContentType({ type: "", name: "clip.webm" }), "video/webm");
  assert.equal(DirectChat.uploadContentType({ type: "video/mp4", name: "clip.mp4" }), "video/mp4");
  assert.equal(
    DirectChat.storagePath("11111111-1111-1111-1111-111111111111", "abc", "clip.MOV"),
    "11111111-1111-1111-1111-111111111111/abc.mov"
  );
});

test("account pair ids point at the client, and assigned workouts merge by name", function () {
  assert.equal(DirectChat.clientIdFromPair("acct:" + CLIENT), CLIENT);
  assert.equal(DirectChat.clientIdFromPair("local-id"), "");
  const add = DirectChat.workoutsToAdd(
    [{ id: "1", name: "Push" }],
    [{ id: "2", name: "Push", exercises: [{ name: "Bench", target: "4x6", kind: "reps" }] }, { id: "3", name: "Pull" }]
  );
  assert.deepEqual(add.map(function (row) { return row.name; }), ["Pull"]);
  assert.deepEqual(Object.keys(DirectChat.mealDays({ "2026-12-05": [{ name: "Eggs", cal: "200", protein: "12" }], nope: [] })), ["2026-12-05"]);
});

test("the page loads the chat rules and explains an unlinked client", function () {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.equal(html.indexOf('src="direct-chat.js"') >= 0, true);
  assert.equal(html.indexOf("Connect with your trainer first") >= 0, true);
  assert.equal(html.indexOf("chatcompose") >= 0, true);
  assert.equal(html.indexOf("cgf_save_assignment") >= 0, true);
  assert.equal(html.indexOf("direct_messages") >= 0, true);
  assert.equal(html.indexOf("coach-videos") >= 0, true);
});
