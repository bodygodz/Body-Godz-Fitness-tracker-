/* Header notification list. The database inserts the rows.
   This file only counts them and picks the screen a tap should open. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.NotifyFeed = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var COPY = {
    notReady: "Notifications are not ready on the server yet. The notifications setup still needs to be run in Supabase.",
    empty: "No notifications yet. Messages, videos, and assigned workouts show up here.",
    title: "Notifications"
  };

  function screenFor(kind) {
    if (kind === "message") return "coach";
    if (kind === "video") return "videos";
    if (kind === "workout") return "workout";
    if (kind === "meal") return "meals";
    return "today";
  }

  function unreadCount(rows) {
    return (rows || []).filter(function (row) { return row && !row.read_at; }).length;
  }

  function badgeText(count) {
    var n = Number(count) || 0;
    if (n <= 0) return "";
    return n > 9 ? "9+" : String(n);
  }

  return {
    copy: COPY,
    screenFor: screenFor,
    unreadCount: unreadCount,
    badgeText: badgeText
  };
});
