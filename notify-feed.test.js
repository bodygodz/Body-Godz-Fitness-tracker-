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
  assert.equal(html.indexOf('src="notify-feed.js') >= 0, true);
  assert.equal(html.indexOf('id="noteDrop"') >= 0, true);
  assert.equal(html.indexOf("cgf_mark_notifications_read") >= 0, true);
  assert.equal(html.indexOf('table:"notifications"') >= 0, true);
  assert.match(html, /\.notedrop\{[^}]*background:var\(--surface\)/);
  assert.match(html, /\.notedrop\{[^}]*border:1px solid var\(--accent\)/);
});

test("the hamburger menus have a Notifications item with a shared badge", function () {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.equal(html.indexOf('id="menuBell"') >= 0, true);
  assert.equal(html.indexOf("menuBellBadge") >= 0, true);
  assert.equal((html.match(/class="navitem menu-bell-item"/g) || []).length >= 2, true);
  assert.match(html, /id="trainerMenu"[\s\S]*menu-bell-item[\s\S]*Notifications/);
  assert.match(html, /id="menuAccount"[\s\S]*menu-bell-item[\s\S]*Notifications|menu-bell-item[\s\S]*Notifications[\s\S]*id="menuAccount"/);
});

test("prefs default to all five types on and can hide a type", function () {
  const prefs = NotifyFeed.defaultPrefs();
  NotifyFeed.TYPE_ORDER.forEach(function (id) {
    assert.equal(prefs[id], true);
  });
  const off = NotifyFeed.normalizePrefs({ stale_chat: false, mystery: false });
  assert.equal(off.stale_chat, false);
  assert.equal(off.checkin_due, true);
  assert.equal(off.mystery, undefined);
  const items = [
    { type: "stale_chat", unread: true },
    { type: "checkin_due", unread: true }
  ];
  const kept = NotifyFeed.filterItems(items, off);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].type, "checkin_due");
  assert.equal(NotifyFeed.combinedUnread([{ read_at: null }], kept), 2);
  assert.equal(NotifyFeed.combinedUnread([{ read_at: null }], NotifyFeed.filterItems(items, off)), 2);
  assert.equal(NotifyFeed.actionUnreadCount(NotifyFeed.filterItems(items, { stale_chat: false, checkin_due: false })), 0);
});

test("the five trainer types use existing screens and sensible thresholds", function () {
  const now = Date.parse("2026-12-05T18:00:00-08:00");
  const clients = [
    {
      pairId: "p-add",
      name: "Avery",
      createdAt: now - 3 * NotifyFeed.STALE_CHAT_MS,
      lastTalkAt: now - 1000,
      mealUpdatedAt: now - 1000,
      workoutUpdatedAt: now - 1000,
      lastCheckinAt: 0,
      hasCheckinHistory: false
    },
    {
      pairId: "p-chat",
      name: "Blair",
      createdAt: now - 20 * 24 * 60 * 60 * 1000,
      lastTalkAt: now - NotifyFeed.STALE_CHAT_MS - 1000,
      mealUpdatedAt: now - 1000,
      workoutUpdatedAt: now - 1000,
      lastCheckinAt: now,
      hasCheckinHistory: true
    },
    {
      pairId: "p-meals",
      name: "Casey",
      createdAt: now - 40 * 24 * 60 * 60 * 1000,
      lastTalkAt: now - 1000,
      mealUpdatedAt: now - NotifyFeed.STALE_PLAN_MS - 1000,
      workoutUpdatedAt: now - 1000,
      lastCheckinAt: now,
      hasCheckinHistory: true
    },
    {
      pairId: "p-wo",
      name: "Drew",
      createdAt: now - 40 * 24 * 60 * 60 * 1000,
      lastTalkAt: now - 1000,
      mealUpdatedAt: now - 1000,
      workoutUpdatedAt: now - NotifyFeed.STALE_PLAN_MS - 1000,
      lastCheckinAt: now,
      hasCheckinHistory: true
    },
    {
      pairId: "p-due",
      name: "Eden",
      createdAt: now - 40 * 24 * 60 * 60 * 1000,
      lastTalkAt: now - 1000,
      mealUpdatedAt: now - 1000,
      workoutUpdatedAt: now - 1000,
      lastCheckinAt: now - 8 * 24 * 60 * 60 * 1000,
      hasCheckinHistory: true
    }
  ];
  const items = NotifyFeed.buildItems(clients, now, NotifyFeed.defaultPrefs());
  const byType = {};
  items.forEach(function (item) { byType[item.type] = item; });
  assert.equal(byType.checkin_add.pairId, "p-add");
  assert.equal(byType.checkin_add.name, "Avery");
  assert.equal(byType.stale_chat.pairId, "p-chat");
  assert.equal(byType.stale_meals.pairId, "p-meals");
  assert.equal(byType.stale_workout.pairId, "p-wo");
  assert.equal(byType.checkin_due.pairId, "p-due");
  assert.match(byType.checkin_due.reason, /overdue|due/i);
  assert.equal(NotifyFeed.openPlan(byType.checkin_add).tab, "checkin");
  assert.equal(NotifyFeed.openPlan(byType.stale_chat).tab, "coach");
  assert.equal(NotifyFeed.openPlan(byType.stale_meals).tab, "meals");
  assert.equal(NotifyFeed.openPlan(byType.stale_workout).tab, "workout");
  assert.equal(NotifyFeed.openPlan(byType.stale_workout).woView, "build");
  assert.equal(NotifyFeed.openPlan(byType.checkin_due).tab, "checkin");
  assert.equal(NotifyFeed.relativeTime(now - 3 * 24 * 60 * 60 * 1000, now), "3 days ago");
});

test("turning a type off drops it from the list and the combined unread count", function () {
  const now = Date.parse("2026-12-05T18:00:00-08:00");
  const clients = [{
    pairId: "p1",
    name: "Fin",
    lastTalkAt: now - NotifyFeed.STALE_CHAT_MS - 1000,
    mealUpdatedAt: now - NotifyFeed.STALE_PLAN_MS - 1000,
    workoutUpdatedAt: now,
    lastCheckinAt: now,
    hasCheckinHistory: true
  }];
  const all = NotifyFeed.buildItems(clients, now, NotifyFeed.defaultPrefs()).map(function (item) {
    return Object.assign({}, item, { unread: true });
  });
  assert.equal(all.some(function (item) { return item.type === "stale_chat"; }), true);
  const hidden = NotifyFeed.buildItems(clients, now, { stale_chat: false }).map(function (item) {
    return Object.assign({}, item, { unread: true });
  });
  assert.equal(hidden.some(function (item) { return item.type === "stale_chat"; }), false);
  assert.ok(NotifyFeed.combinedUnread([], all) > NotifyFeed.combinedUnread([], hidden));
});

test("the header bell stays visible for trainers and opens the notifications tab", function () {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "trainerize.css"), "utf8");
  assert.equal(/body\.app-on\.trainer-bar #noteBell\s*,\s*body\.app-on\.trainer-bar #tabPlus\s*\{[^}]*display:\s*none/.test(css), false);
  assert.match(css, /body\.app-on\.trainer-bar #noteBell\{[^}]*display:\s*inline-grid\s*!important/);
  const start = html.indexOf('if($("noteBell")) $("noteBell").onclick');
  assert.ok(start >= 0);
  const chunk = html.slice(start, start + 500);
  assert.match(chunk, /go\("notifications"\)/);
  assert.equal(chunk.indexOf("drop.hidden") >= 0, false);
  assert.equal(html.indexOf('id="noteBell"') >= 0, true);
  assert.equal(html.indexOf('id="noteBadge"') >= 0, true);
});
