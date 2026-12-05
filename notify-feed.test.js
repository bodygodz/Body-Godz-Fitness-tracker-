const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const NotifyFeed = require("./notify-feed.js");

test("a tap opens the screen that matches the notice", function () {
  assert.equal(NotifyFeed.screenFor("message"), "coach");
  assert.equal(NotifyFeed.screenFor("video"), "videos");
  assert.equal(NotifyFeed.screenFor("workout"), "workout");
  assert.equal(NotifyFeed.screenFor("meal"), "meals");
  assert.equal(NotifyFeed.screenFor("other"), "today");
});

test("the badge counts unread rows and caps at 9+", function () {
  const rows = [{ read_at: null }, { read_at: "2026-12-05" }, { read_at: null }];
  assert.equal(NotifyFeed.unreadCount(rows), 2);
  assert.equal(NotifyFeed.badgeText(0), "");
  assert.equal(NotifyFeed.badgeText(2), "2");
  assert.equal(NotifyFeed.badgeText(12), "9+");
});

test("the header bell has a dropdown wired to the notifications table", function () {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.equal(html.indexOf('src="notify-feed.js"') >= 0, true);
  assert.equal(html.indexOf('id="noteDrop"') >= 0, true);
  assert.equal(html.indexOf("cgf_mark_notifications_read") >= 0, true);
  assert.equal(html.indexOf('table:"notifications"') >= 0, true);
  assert.match(html, /\.notedrop\{[^}]*background:var\(--surface\)/);
  assert.match(html, /\.notedrop\{[^}]*border:1px solid var\(--accent\)/);
});
